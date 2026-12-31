/**
 * The listening history of the signed-in account (or the demo). Imports, syncs and deletes can overlap
 * each other, a sign-out and other tabs, so every write goes through `mutate()`.
 */
import { create } from "zustand";
import type { FoundData } from "../accountData/types";
import { devlog } from "../lib/devlog";
import { errorMessage, isChunkError } from "../lib/errors";
import { CODE_UNAVAILABLE } from "../lib/onDemand";
import { emptyDataset, isValidDataset, type Dataset } from "./dataset";
import { deleteDataset, HistoryChangedError, loadDataset, onHistoryChangedElsewhere, saveDataset, UnreadableHistoryError } from "./storage";
import type { FileResult } from "./parse";
import type { ImportMessage, ImportRequest } from "./import.worker";

type Status = "idle" | "loading" | "ready";

interface HistoryStore {
	owner: string | null;
	dataset: Dataset | null;
	status: Status;
	/** When the load in progress started. */
	loadingSince: number | null;
	/** Why storage couldn't be read. Writes are refused meanwhile, so real history is never overwritten. */
	storageError: string | null;
	/** With `storageError`: storage works, but this version can't read what it holds. Deleting that starts again. */
	unreadable: boolean;
	/** Returns the load in flight, if there is one. */
	load: (owner: string) => Promise<void>;
	retry: () => Promise<void>;
	/** Deletes the history, and stops the import that would add to it. */
	clear: () => Promise<void>;
	reset: () => void;
}

let epoch = 0;
let loading: { owner: string; epoch: number; promise: Promise<void> } | null = null;
let writes: Promise<unknown> = Promise.resolve();
let erasures = 0;
/** Aborts the import in progress, with the reason to show. Null once its plays are being saved. */
let activeImport: AbortController | null = null;

export const IMPORT_CANCELLED = "Import cancelled.";
export const HISTORY_DELETED = "The import stopped because the history was deleted.";

export class StaleSessionError extends Error {
	constructor() {
		super("The session changed before this finished.");
		this.name = "StaleSessionError";
	}
}

export const useHistory = create<HistoryStore>()((set, get) => ({
	owner: null,
	dataset: null,
	status: "idle",
	loadingSince: null,
	storageError: null,
	unreadable: false,
	load: (owner) => {
		const state = get();
		if (state.owner === owner && state.status === "ready") return Promise.resolve();
		if (loading && loading.owner === owner && loading.epoch === epoch) return loading.promise;
		const myEpoch = epoch;
		set({ owner, status: "loading", dataset: null, storageError: null, unreadable: false, loadingSince: Date.now() });
		const promise = (async () => {
			let ds: Dataset | null = null;
			try {
				const stored = await loadDataset(owner);
				if (stored && isValidDataset(stored) && stored.owner === owner) ds = stored;
				if (!ds && owner === "demo") {
					const { generateDemoDataset } = await import("./demo");
					ds = generateDemoDataset();
					await saveDataset(ds).catch(() => undefined);
				}
			} catch (err) {
				if (epoch === myEpoch && get().owner === owner) {
					const reason = isChunkError(err) ? errorMessage(err).detail : err instanceof Error ? err.message : String(err);
					set({ dataset: null, status: "ready", loadingSince: null, storageError: reason, unreadable: err instanceof UnreadableHistoryError });
				}
				return;
			}
			if (epoch === myEpoch && get().owner === owner) set({ dataset: ds, status: "ready", loadingSince: null });
		})().finally(() => {
			if (loading?.promise === promise) loading = null;
		});
		loading = { owner, epoch: myEpoch, promise };
		return promise;
	},
	retry: () => {
		const owner = get().owner;
		if (!owner) return Promise.resolve();
		set({ status: "idle" });
		return get().load(owner);
	},
	clear: async () => {
		const owner = get().owner;
		if (!owner) return;
		stopActiveImport(HISTORY_DELETED);
		await enqueue(async () => {
			// Otherwise it would put back what it read before the erase.
			if (loading?.owner === owner) await loading.promise;
			await deleteDataset(owner);
			erasures++;
			if (get().owner === owner) set({ dataset: null, status: "ready", storageError: null, unreadable: false });
		});
	},
	reset: () => {
		epoch++;
		loading = null;
		stopActiveImport("Import cancelled because you signed out.");
		set({ owner: null, dataset: null, status: "idle", storageError: null, unreadable: false, loadingSince: null });
	},
}));

function enqueue<T>(task: () => Promise<T>): Promise<T> {
	const run = writes.then(task, task);
	writes = run.catch(() => undefined);
	return run;
}

/** Resolves once every write asked for so far has been stored, or refused. */
export const historySettled = (): Promise<void> => writes.then(() => undefined);

/** Identifies the current session; pass to `mutate` from work that started earlier. */
export function historySession(): number {
	return epoch;
}

/** How often the history was erased here: plays fetched before an erase must not be saved after it. */
export function historyErasures(): number {
	return erasures;
}

/**
 * Changes `owner`'s history: `fn` gets the latest one and returns the new one, or null for no change.
 * Writes run one at a time, and `fn` runs again if another tab saved meanwhile. Throws
 * StaleSessionError once the session is no longer `session` (`historySession()` before any slow work).
 */
export function mutate(
	owner: string,
	fn: (base: Dataset) => Promise<Dataset | null> | Dataset | null,
	session: number = epoch,
): Promise<Dataset | null> {
	const myEpoch = session;
	return enqueue(async () => {
		if (epoch !== myEpoch) throw new StaleSessionError();
		const active = useHistory.getState().owner;
		if (active !== null && active !== owner) throw new StaleSessionError();
		await useHistory.getState().load(owner);
		const state = useHistory.getState();
		if (epoch !== myEpoch || state.owner !== owner || state.status !== "ready") throw new StaleSessionError();
		if (state.storageError) throw new Error(`Listening history can't be saved right now: ${state.storageError}`);
		let base = state.dataset;
		for (let attempt = 1; ; attempt++) {
			const next = await fn(base ?? emptyDataset(owner));
			if (epoch !== myEpoch || useHistory.getState().owner !== owner) throw new StaleSessionError();
			if (!next) return null;
			try {
				// `base` is exactly what storage holds, so only the difference is written.
				await saveDataset(next, base);
			} catch (err) {
				if (!(err instanceof HistoryChangedError) || attempt >= 3) throw err;
				const stored = await loadDataset(owner);
				base = stored && isValidDataset(stored) && stored.owner === owner ? stored : null;
				if (epoch !== myEpoch || useHistory.getState().owner !== owner) throw new StaleSessionError();
				useHistory.setState({ dataset: base });
				continue;
			}
			if (epoch === myEpoch && useHistory.getState().owner === owner) useHistory.setState({ dataset: next, status: "ready" });
			return next;
		}
	});
}

/** Shows what storage holds now, in turn with this tab's own writes, for a change made outside this session. */
export function reread(owner: string): Promise<void> {
	return enqueue(async () => {
		const session = epoch;
		const current = () => {
			const s = useHistory.getState();
			return epoch === session && s.owner === owner && s.status === "ready";
		};
		// What a load in flight reads may be from just before that change.
		await loading?.promise;
		if (!current()) return;
		const stored = await loadDataset(owner).catch(() => undefined);
		if (stored === undefined || !current()) return;
		// Read, whatever kept it from being read before.
		const readable = { storageError: null, unreadable: false };
		if (!stored) useHistory.setState({ dataset: null, ...readable });
		else if (isValidDataset(stored) && stored.owner === owner) useHistory.setState({ dataset: stored, ...readable });
	});
}

onHistoryChangedElsewhere((owner) => void reread(owner));

export interface ImportProgress {
	file: string;
	index: number;
	count: number;
	plays: number;
}

interface WorkerAnswer {
	dataset: Dataset | null;
	results: FileResult[];
	found: FoundData | null;
}

/** Why nothing was imported. `message` can name the user's file, so the developer log gets `logAs`. */
export class ImportError extends Error {
	constructor(message: string, readonly logAs = message) {
		super(message);
	}
}

function runWorker(files: File[], base: Dataset, onProgress: (p: ImportProgress) => void, signal: AbortSignal): Promise<WorkerAnswer> {
	return new Promise((resolve, reject) => {
		const worker = new Worker(new URL("./import.worker.ts", import.meta.url), { type: "module" });
		const finish = () => {
			worker.terminate();
			signal.removeEventListener("abort", stop);
		};
		const stop = () => {
			finish();
			reject(signal.reason as Error);
		};
		signal.addEventListener("abort", stop);
		let started = false;
		worker.onmessage = (event: MessageEvent<ImportMessage>) => {
			const msg = event.data;
			started = true;
			if (msg.type === "progress") onProgress(msg);
			else if (msg.type === "error") {
				finish();
				reject(new ImportError(msg.message, msg.logAs));
			} else {
				finish();
				resolve({ dataset: msg.dataset, results: msg.results, found: msg.found });
			}
		};
		worker.onerror = (event) => {
			finish();
			reject(new Error(event.message || (started ? "The import stopped unexpectedly." : CODE_UNAVAILABLE)));
		};
		const request: ImportRequest = { files, base };
		worker.postMessage(request);
	});
}

function stopActiveImport(message: string) {
	activeImport?.abort(new Error(message));
	activeImport = null;
}

/**
 * Imports files in a Web Worker and saves the merged history. From `onSaving` on there is nothing left
 * to cancel, unless `onProgress` says the files are being read again.
 */
export async function importFiles(
	files: File[],
	owner: string,
	onProgress: (p: ImportProgress) => void,
	onSaving?: () => void,
): Promise<{ dataset: Dataset; results: FileResult[]; found: FoundData | null }> {
	let results: FileResult[] = [];
	let found: FoundData | null = null;
	const job = new AbortController();
	activeImport = job;
	const saved = mutate(owner, async (base) => {
		job.signal.throwIfAborted();
		// A second reading (see `mutate`) can be cancelled too.
		activeImport = job;
		const out = await runWorker(files, base, onProgress, job.signal);
		results = out.results;
		found = out.found;
		if (activeImport === job) activeImport = null;
		onSaving?.();
		return out.dataset;
	});
	// Cancelled while it waits its turn, it says so at once.
	const stopped = new Promise<never>((_, reject) => job.signal.addEventListener("abort", () => reject(job.signal.reason as Error)));
	devlog.event("import", `Reading ${files.length === 1 ? "a file" : `${files.length} files`}`, { sizes: files.map((f) => f.size) });
	const dataset = await Promise.race([saved, stopped]).catch((err: unknown) => {
		if (job.signal.aborted) devlog.event("import", "The import was cancelled");
		else if (err instanceof ImportError) devlog.error("import", err.logAs);
		else devlog.error("import", `The import failed: ${errorMessage(err).title}`, err);
		throw err;
	});
	logResults(results);
	return { dataset: dataset ?? useHistory.getState().dataset ?? emptyDataset(owner), results, found };
}

/** Counts only: file names are the user's own, and what the files hold is private. */
function logResults(results: FileResult[]): void {
	const total = (field: "added" | "duplicates" | "podcasts" | "ignored") => results.reduce((sum, r) => sum + r[field], 0);
	const failures = results.filter((r) => r.error);
	const message = `Import done: ${total("added")} new plays, ${total("duplicates")} already saved`;
	const data = { files: results.length, kinds: [...new Set(results.map((r) => r.kind))], podcasts: total("podcasts"), ignored: total("ignored"), errors: failures.map((r) => r.error) };
	if (failures.length) devlog.warn("import", `${message}, ${failures.length} of ${results.length} files not read`, data);
	else devlog.event("import", message, data);
}

export function cancelImport(): void {
	stopActiveImport(IMPORT_CANCELLED);
}
