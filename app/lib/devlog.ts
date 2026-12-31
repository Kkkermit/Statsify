/**
 * The developer log: errors, console output, network requests, desktop commands, navigation and
 * app events, for troubleshooting (right-click → Developer log). It lives in memory only, is
 * capped in size and never sent anywhere; Export saves it to a file the user chooses to share.
 * `devlogCapture.ts` records what the app doesn't log itself.
 */
import { create } from "zustand";
import { compactData, jsonLength, redactHead, redactUrl } from "./redact";

export type LogKind = "error" | "warn" | "info" | "debug" | "api" | "ipc" | "event" | "nav";

export interface LogEntry {
	id: number;
	/** Epoch ms. For a call logged with `logCall`, when it went out. */
	t: number;
	kind: LogKind;
	/** Where it came from: "console", "spotify", "lrclib", "player", "history"... */
	source: string;
	message: string;
	data?: unknown;
	/** How often it happened in a row, if more than once, and when it last did. */
	count?: number;
	last?: number;
	/** Network and desktop calls. */
	method?: string;
	url?: string;
	/** `WAITING` until it's answered. */
	status?: number | string;
	/** The longest it took, if it was logged more than once. */
	ms?: number;
	ok?: boolean;
}

type NewEntry = Omit<LogEntry, "id" | "t" | "count" | "last">;

/** The status of a call with no answer yet, and of one nobody waits for any more. */
export const WAITING = "waiting";
export const CANCELLED = "cancelled";

const MAX_ENTRIES = 1500;
/** Up to this many problems outlast everything else in the log: they are looked for long after they happened. */
const MAX_PROBLEMS = 300;
/** Rough cap on the log's size in memory (serialized characters). */
const MAX_CHARS = 6_000_000;
const MAX_MESSAGE_CHARS = 2_000;
/** The open panel hears of new entries at most this often. */
const TELL_EVERY_MS = 200;

let nextId = 1;
let entries: LogEntry[] = [];
const sizes = new Map<number, number>();
let chars = 0;
let problems = 0;
let dropped = 0;
let version = 0;
let epoch = 0;
const listeners = new Set<() => void>();
let telling: ReturnType<typeof setTimeout> | undefined;
let toldAt = 0;

function changed(): void {
	version++;
	// Nobody listens while the panel is closed.
	if (telling !== undefined || listeners.size === 0) return;
	telling = setTimeout(
		() => {
			telling = undefined;
			toldAt = performance.now();
			listeners.forEach((listener) => listener());
		},
		Math.max(0, toldAt + TELL_EVERY_MS - performance.now()),
	);
}

/** Errors, warnings and calls that failed. */
export const isProblem = (e: LogEntry): boolean => e.kind === "error" || e.kind === "warn" || (e.ok === false && e.status !== CANCELLED);

/** Adds an entry to the totals, or takes it out of them. */
function tally(e: LogEntry, sign: 1 | -1): void {
	if (isProblem(e)) problems += sign;
	if (sign > 0) {
		const size = jsonLength(e);
		sizes.set(e.id, Number.isFinite(size) ? size : 1_000);
	}
	chars += sign * (sizes.get(e.id) ?? 0);
	if (sign < 0) sizes.delete(e.id);
}

/** The same thing again, right after it. */
const repeats = (a: LogEntry | undefined, b: LogEntry): a is LogEntry =>
	a !== undefined && a.message === b.message && a.kind === b.kind && a.source === b.source && a.status === b.status && b.status !== WAITING;

/** Puts `e` at `index`, or counts it there if the entry before it says the same. */
function place(index: number, e: LogEntry): void {
	const before = entries[index - 1];
	if (repeats(before, e)) {
		tally(before, -1);
		const ms = before.ms === undefined ? e.ms : Math.max(before.ms, e.ms ?? 0);
		entries[index - 1] = { ...before, count: (before.count ?? 1) + 1, last: e.t, ms, data: e.data };
		tally(entries[index - 1], 1);
		entries.splice(index, 1);
	} else {
		entries[index] = e;
		tally(e, 1);
	}
	while (entries.length > MAX_ENTRIES || chars > MAX_CHARS) {
		const routine = problems <= MAX_PROBLEMS ? entries.findIndex((x) => !isProblem(x)) : 0;
		const [old] = entries.splice(Math.max(routine, 0), 1);
		tally(old, -1);
		dropped++;
	}
	changed();
}

/** Text and data are masked and shortened here, so callers can pass anything. */
const clean = (entry: NewEntry, id: number, t: number): LogEntry => ({
	...entry,
	id,
	t,
	source: redactHead(entry.source, 100),
	message: redactHead(entry.message, MAX_MESSAGE_CHARS),
	url: entry.url ? redactUrl(entry.url) : undefined,
	data: entry.data === undefined ? undefined : compactData(entry.data),
});

/** Add an entry. Never throws, whatever it's given: logging must not break the app. */
export function log(entry: NewEntry): number {
	try {
		const e = clean(entry, nextId++, Date.now());
		place(entries.length, e);
		return e.id;
	} catch {
		return 0;
	}
}

/**
 * Logs a call as it goes out, so that one that is never answered shows too. The function returned
 * says how it ended; it does nothing once the log has been cleared, as it is when the session the
 * call belongs to ends.
 */
export function logCall(entry: NewEntry): (end: Partial<NewEntry>) => void {
	const started = performance.now();
	const id = log({ ...entry, status: WAITING });
	return (end) => {
		const index = entries.findLastIndex((e) => e.id === id);
		if (index < 0) return;
		const before = entries[index];
		try {
			const e = clean({ ms: Math.round(performance.now() - started), ...entry, ...end }, id, before.t);
			tally(before, -1);
			place(index, e);
		} catch {
			// As above.
		}
	};
}

export const devlog = {
	error: (source: string, message: string, data?: unknown) => log({ kind: "error", source, message, data }),
	warn: (source: string, message: string, data?: unknown) => log({ kind: "warn", source, message, data }),
	info: (source: string, message: string, data?: unknown) => log({ kind: "info", source, message, data }),
	event: (source: string, message: string, data?: unknown) => log({ kind: "event", source, message, data }),
	nav: (path: string) => log({ kind: "nav", source: "router", message: redactUrl(path) }),
};

/** Empties the log, but for the entries `keep` picks. */
export function clearDevlog(keep?: (entry: LogEntry) => boolean): void {
	const kept = keep ? entries.filter(keep) : [];
	entries = kept;
	sizes.clear();
	chars = problems = dropped = 0;
	for (const e of kept) tally(e, 1);
	epoch++;
	changed();
}

export function getDevlog(): readonly LogEntry[] {
	return entries;
}

/** How many entries have made way for newer ones. */
export const devlogDropped = () => dropped;

/** Changes when the log is cleared. A copy from before may hold the data of an account that has signed out. */
export const devlogEpoch = () => epoch;

export function subscribeDevlog(listener: () => void): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

export function devlogVersion(): number {
	return version;
}

export type DevlogTab = "all" | "errors" | "network" | "desktop" | "events" | "console" | "system";

interface DevlogUI {
	open: boolean;
	tab: DevlogTab;
	show: (tab?: DevlogTab) => void;
	hide: () => void;
	setTab: (tab: DevlogTab) => void;
}

export const useDevlogUI = create<DevlogUI>()((set) => ({
	open: false,
	tab: "all",
	show: (tab) => set((s) => ({ open: true, tab: tab ?? s.tab })),
	hide: () => set({ open: false }),
	setTab: (tab) => set({ tab }),
}));

export const openDevlog = (tab?: DevlogTab) => useDevlogUI.getState().show(tab);
