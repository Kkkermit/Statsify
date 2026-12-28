/**
 * Desktop app: a copy of the kept `ss.*` localStorage keys (settings, sign-in, folders...) in a
 * file the Rust shell writes (`src-tauri/src/app_state.rs`). The WebView writes localStorage to
 * disk a while after each change, and Windows ends the app abruptly on shutdown or an update, so
 * it can lose its latest writes or all of its storage. Start-up puts back what was lost.
 *
 * The file's generation counts up with every write and is noted in localStorage (`ss.kept`) once a
 * save has landed. It decides which side is right:
 * - localStorage behind the file, or empty, lost writes: the file's values are put back.
 * - level with it but different, localStorage was changed by an older Statsify that doesn't know
 *   the file: localStorage is copied to the file.
 * A removed key is saved as `null`, so a lost sign-out can't sign anyone back in. Nothing is saved
 * until the file has been read, so an emptied WebView never overwrites it. `reconcile` says what
 * happens to changes made while the file was slow to answer.
 */
import { IS_DESKTOP } from "./env";
import { invokeDesktop } from "./platform";
import { sleep } from "./sleep";
import { asRecord } from "./validate";
import { getLocal, localBehind, removeLocal, setLocal } from "./webStorage";

/** Where localStorage notes the file's generation as of the last save that reached it. */
export const MARKER_KEY = "ss.kept";

/** Cheap to lose: every other `ss.*` key is kept. */
const NOT_KEPT = new Set(["ss.art", "ss.accentVars", "ss.auth.pending", MARKER_KEY]);

/** Keys saved at most this often (ms): the playing song's position changes with every poll. */
const SAVE_EVERY: Record<string, number> = { "ss.resume": 30_000 };

const SAVE_RETRY_MS = 5_000;

/** Doubles after each failed read, up to a minute. */
const LOAD_RETRY_MS = 2_000;

/** Start-up shows the app without the file after this long. */
const LOAD_TIMEOUT_MS = 3_000;

/** After this long a save counts as failed (a hung disk or share). */
const SAVE_TIMEOUT_MS = 15_000;

/** The largest value the shell takes, in UTF-8 bytes (`MAX_VALUE` in app_state.rs). */
const MAX_VALUE_BYTES = 1024 * 1024;

/**
 * A read with no answer after this long is asked again beside it: one lost answer must not keep
 * the file from being read, and so saved to, for the rest of the session.
 */
const READ_AGAIN_MS = 10_000;

/** Reads that may be unanswered at once. */
const MAX_READS = 2;

/** What the shell accepts (`valid_key` in app_state.rs): any other key would fail the whole save. */
const KEY_SHAPE = /^ss\.[A-Za-z0-9._-]{1,61}$/;

export function isKept(key: string): boolean {
	return KEY_SHAPE.test(key) && !NOT_KEPT.has(key);
}

/** Too big for the shell, which would refuse the whole save: such a value stays in localStorage only. */
function tooBig(value: string | null): boolean {
	if (value === null || value.length * 3 <= MAX_VALUE_BYTES) return false;
	return new TextEncoder().encode(value).length > MAX_VALUE_BYTES;
}

/** Only moves forward; the wall clock can be set back (a time sync at boot). */
const clock = () => performance.now();

interface Saved {
	generation: number;
	entries: Map<string, string | null>;
}

/** Changes not yet saved; null for a removed key. */
const pending = new Map<string, string | null>();
/** When each `SAVE_EVERY` key was last sent, on `clock`. */
const sentAt = new Map<string, number>();
let timer: ReturnType<typeof setTimeout> | null = null;
let timerAt = 0;
let saving: Promise<void> | null = null;
let failedAt = 0;
/** The file has been read and storage put in step with it, so saving may begin. */
let ready = false;
let loading: Promise<string[]> | null = null;
/** The app went on screen before the file answered. */
let startedWithout = false;
let lateListener: ((keys: string[]) => void) | null = null;
/** What the last restore put back into localStorage. */
const restored = new Map<string, string | null>();
const readWaiters = new Set<() => void>();
/** What each key changed before the file was read held before that change. */
const bases = new Map<string, string | null>();
/** Restored keys merged with a change made meanwhile: still to be saved. */
const merged = new Set<string>();
/** What each persisted store saves before anything is changed. */
const defaults = new Map<string, () => string>();

function dueAt(key: string): number {
	const every = SAVE_EVERY[key];
	const sent = sentAt.get(key);
	return Math.max(every && sent !== undefined ? sent + every : 0, failedAt ? failedAt + SAVE_RETRY_MS : 0);
}

function schedule(): void {
	if (!ready || saving || pending.size === 0) return;
	const now = clock();
	const next = Math.max(now, Math.min(...[...pending.keys()].map(dueAt)));
	// A change due sooner than the one the timer waits for goes out in its own time.
	if (timer) {
		if (timerAt <= next) return;
		clearTimeout(timer);
	}
	timerAt = next;
	timer = setTimeout(() => {
		timer = null;
		void save(false);
	}, next - now);
}

function readMarker(): number {
	const n = Number(read(MARKER_KEY));
	return Number.isSafeInteger(n) && n > 0 ? n : 0;
}

function writeMarker(generation: number): void {
	try {
		// A value localStorage refused (full) lives only in memory, so storage is behind the file.
		if (localBehind()) localStorage.removeItem(MARKER_KEY);
		else localStorage.setItem(MARKER_KEY, String(generation));
	} catch {
		/* storage unavailable: the next start trusts the file */
	}
}

/** Send the pending changes that are due, or `all` of them, one save at a time. */
function save(all: boolean): Promise<void> {
	if (!ready) return loading ? loading.then(() => save(all)) : Promise.resolve();
	if (saving) return saving.then(() => (all ? save(true) : undefined));
	const now = clock();
	const changes: Record<string, string | null> = {};
	for (const [key, value] of pending) {
		if (all || dueAt(key) <= now) changes[key] = value;
	}
	const keys = Object.keys(changes);
	if (keys.length === 0) {
		schedule();
		return Promise.resolve();
	}
	for (const key of keys) {
		pending.delete(key);
		if (SAVE_EVERY[key]) sentAt.set(key, now);
	}
	saving = withTimeout(invokeDesktop<unknown>("state_save", { changes }), SAVE_TIMEOUT_MS).then(
		(generation) => {
			failedAt = 0;
			if (typeof generation === "number" && Number.isSafeInteger(generation) && generation > 0) writeMarker(generation);
		},
		() => {
			// A newer change to the same key wins over the one that failed.
			for (const key of keys) if (!pending.has(key)) pending.set(key, changes[key]);
			failedAt = clock();
		},
	);
	return saving.finally(() => {
		saving = null;
		schedule();
	});
}

/** Save a change to a localStorage key to the file. Call it before writing: `bases` needs the old value. */
export function keep(key: string, value: string | null): void {
	if (!IS_DESKTOP || !isKept(key)) return;
	if (tooBig(value)) {
		console.warn(`${key} is too large to keep a copy of; it stays in the app's storage only.`);
		return;
	}
	if (!ready && !bases.has(key)) bases.set(key, getLocal(key));
	pending.set(key, value);
	schedule();
}

/** Register what a persisted store saves before anything is changed, as its `{ state, version }` JSON. */
export function keepDefault(key: string, value: () => string): void {
	defaults.set(key, value);
}

/** Save every pending change now. */
export function flushKept(): Promise<void> {
	if (timer) {
		clearTimeout(timer);
		timer = null;
	}
	return save(true);
}

function storageKeys(): string[] {
	try {
		return Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter(
			(k): k is string => k !== null,
		);
	} catch {
		return [];
	}
}

function read(key: string): string | null {
	try {
		return localStorage.getItem(key);
	} catch {
		return null;
	}
}

/** The file's answer; null counts as a failed read. */
function parseSaved(raw: unknown): Saved | null {
	const { generation, entries } = asRecord(raw) ?? {};
	if (typeof generation !== "number" || !Number.isSafeInteger(generation) || generation < 0) return null;
	const saved = asRecord(entries);
	if (!saved) return null;
	const map = new Map<string, string | null>();
	for (const [key, value] of Object.entries(saved)) {
		if (isKept(key) && (typeof value === "string" || value === null)) map.set(key, value);
	}
	return { generation, entries: map };
}

interface StoreValue {
	state: Record<string, unknown>;
	version: number;
}

/** A persisted store's saved value (`{ state, version }`), or null. */
function parseStore(raw: string | null | undefined): StoreValue | null {
	if (!raw) return null;
	try {
		const value = asRecord(JSON.parse(raw));
		return value && typeof value.version === "number" && asRecord(value.state) ? (value as unknown as StoreValue) : null;
	} catch {
		return null;
	}
}

function defaultOf(key: string): string | null {
	try {
		return defaults.get(key)?.() ?? null;
	} catch {
		return null;
	}
}

/**
 * The file's value of a persisted store (`theirs`) with the fields `mine` changed from `base` laid
 * over it. `base` is what storage held under the change, or the store's defaults. Undefined unless
 * all three are the store's values at the same version.
 */
function mergeStore(key: string, base: string | null, mine: string | null, theirs: string | null): string | undefined {
	const b = parseStore(base ?? defaultOf(key));
	const m = parseStore(mine);
	const t = parseStore(theirs);
	if (!b || !m || !t || b.version !== m.version || m.version !== t.version) return undefined;
	const state = new Map(Object.entries(t.state));
	for (const [field, value] of Object.entries(m.state)) {
		if (JSON.stringify(value) !== JSON.stringify(b.state[field])) state.set(field, value);
	}
	return JSON.stringify({ ...t, state: Object.fromEntries(state) });
}

/**
 * Put storage and the file in step (see the top of this file). Returns the keys put back.
 *
 * Where the file is ahead, a change made since start-up on a value the WebView had lost gives way
 * to it: a sign-out after a refresh refused for a spent token, or settings saved over an empty
 * screen, must not replace what the file kept. A persisted store keeps the fields such a change
 * touched. A change made on the value the file holds (the user signing out meanwhile) stands.
 */
function reconcile(saved: Saved): string[] {
	const changed: string[] = [];
	let complete = true;
	const local = new Map(
		storageKeys()
			.filter(isKept)
			.map((key) => [key, read(key)] as const),
	);
	// What storage held before this run changed it.
	const before = new Map(local);
	for (const [key, base] of bases) {
		if (base === null) before.delete(key);
		else before.set(key, base);
	}
	// A WebView holding none of the kept keys lost them, whatever its note says: it never erases
	// the file.
	const emptied = before.size === 0 && [...saved.entries.values()].some((value) => value !== null);
	restored.clear();
	merged.clear();
	if (saved.generation > readMarker() || emptied) {
		for (const [key, file] of saved.entries) {
			let value = file;
			if (pending.has(key)) {
				if ((before.get(key) ?? null) === file) continue;
				const mine = mergeStore(key, before.get(key) ?? null, pending.get(key) ?? null, file);
				pending.delete(key);
				if (mine !== undefined) {
					value = mine;
					pending.set(key, mine);
					merged.add(key);
				}
			}
			if ((local.get(key) ?? null) === value) continue;
			// Refused by localStorage (full), the value is still what the app reads this session.
			// `complete` keeps the next start from taking this storage as level with the file, which
			// would erase the key there.
			if (value === null) removeLocal(key);
			else if (!setLocal(key, value)) complete = false;
			changed.push(key);
			restored.set(key, value);
		}
		// Keys the file doesn't know yet.
		for (const [key, value] of local) if (!saved.entries.has(key) && !pending.has(key)) pending.set(key, value);
	} else {
		for (const [key, value] of local) {
			if (!pending.has(key) && saved.entries.get(key) !== value) pending.set(key, value);
		}
		for (const [key, value] of saved.entries) {
			if (value !== null && !local.has(key) && !pending.has(key)) pending.set(key, null);
		}
	}
	for (const [key, value] of pending) if (tooBig(value)) pending.delete(key);
	if (complete && pending.size === 0) writeMarker(saved.generation);
	bases.clear();
	return changed;
}

/**
 * Write what the last restore put back again, dropping changes made to those keys since: a new
 * session after a late restore makes some stores clear themselves, and the restored account's
 * values must survive that.
 */
export function putBackRestored(): void {
	for (const [key, value] of restored) {
		// A merge still has to reach the file.
		if (merged.has(key)) pending.set(key, value);
		else pending.delete(key);
		if (value === null) removeLocal(key);
		else setLocal(key, value);
	}
}

/** Whether the file has been read (always, outside the desktop app). */
export function keptRead(): boolean {
	return !IS_DESKTOP || ready;
}

/** Resolves once the file has been read, or after `maxMs` without it. */
export function whenKeptRead(maxMs: number): Promise<void> {
	if (keptRead()) return Promise.resolve();
	return new Promise((resolve) => {
		const done = () => {
			clearTimeout(id);
			readWaiters.delete(done);
			resolve();
		};
		const id = setTimeout(done, maxMs);
		readWaiters.add(done);
	});
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
	return new Promise((resolve, reject) => {
		const id = setTimeout(() => reject(new Error("timed out")), ms);
		promise.then(
			(value) => {
				clearTimeout(id);
				resolve(value);
			},
			(err: unknown) => {
				clearTimeout(id);
				reject(err instanceof Error ? err : new Error(String(err)));
			},
		);
	});
}

/** Read the file until it answers: it may be locked for a while. */
async function readFile(): Promise<Saved> {
	let unanswered = 0;
	let found: (saved: Saved) => void = () => undefined;
	const answered = new Promise<Saved>((resolve) => (found = resolve));
	const ask = () => {
		unanswered += 1;
		return invokeDesktop<unknown>("state_load")
			.then(parseSaved, () => null)
			.then((saved) => {
				unanswered -= 1;
				if (saved) found(saved);
				return saved !== null;
			});
	};
	const anyAnswer = answered.then(() => true);
	for (let wait = LOAD_RETRY_MS; ; wait = Math.min(wait * 2, 60_000)) {
		const read = unanswered < MAX_READS ? ask() : anyAnswer;
		const outcome = await Promise.race([anyAnswer, read, sleep(READ_AGAIN_MS).then(() => undefined)]);
		if (outcome === true) return answered;
		// false: not readable yet. undefined: no answer yet, so ask again at once.
		if (outcome === false) await Promise.race([sleep(wait), answered]);
	}
}

async function loadAndReconcile(): Promise<string[]> {
	const changed = reconcile(await readFile());
	ready = true;
	for (const done of [...readWaiters]) done();
	schedule();
	return changed;
}

/**
 * Before anything reads storage: put it in step with the file. Resolves with the keys changed in
 * localStorage. If the file hasn't answered within `timeoutMs` it resolves with none, and
 * `onLateRestore` hears of them later. Never throws.
 */
export async function restoreKeptState(timeoutMs = LOAD_TIMEOUT_MS): Promise<string[]> {
	if (!IS_DESKTOP) return [];
	loading ??= loadAndReconcile().then((keys) => {
		if (startedWithout && keys.length > 0) lateListener?.(keys);
		return keys;
	});
	const keys = await Promise.race([loading, sleep(timeoutMs)]);
	if (keys) return keys;
	startedWithout = true;
	return [];
}

export function onLateRestore(listener: (keys: string[]) => void): void {
	lateListener = listener;
}

if (IS_DESKTOP && typeof window !== "undefined") {
	// Hiding to the tray or closing: the app may be ended without another chance.
	window.addEventListener("pagehide", () => void flushKept());
	document.addEventListener("visibilitychange", () => {
		if (document.visibilityState === "hidden") void flushKept();
	});
}

/** Forgets everything pending; the next restore reads the file again. */
export function resetKeptForTests(): void {
	if (timer) clearTimeout(timer);
	timer = null;
	timerAt = 0;
	saving = null;
	failedAt = 0;
	ready = false;
	loading = null;
	startedWithout = false;
	lateListener = null;
	pending.clear();
	sentAt.clear();
	restored.clear();
	readWaiters.clear();
	bases.clear();
	merged.clear();
}
