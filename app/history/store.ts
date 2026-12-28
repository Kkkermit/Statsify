/**
 * The active listening-history dataset for the signed-in account (or the demo).
 *
 * Concurrency rules (imports, syncs and deletes can overlap with sign-out/account switches):
 * - `load()` returns the in-flight load, so callers never mistake "still loading" for "empty".
 * - Every write goes through `mutate()`, which runs writes one at a time, applies them to the
 *   dataset as it is when the write starts, and refuses to commit if the session changed. If
 *   another tab saved the history meanwhile, the write starts again from what that tab saved.
 * - `reset()` (session change) bumps an epoch and stops a running import.
 */
import { create } from "zustand";
import type { FoundData } from "../accountData/types";
import { errorMessage, isChunkError } from "../lib/errors";
import { emptyDataset, isValidDataset, type Dataset } from "./dataset";
import { deleteDataset, HistoryChangedError, loadDataset, onHistoryChangedElsewhere, saveDataset } from "./storage";
import type { FileResult } from "./parse";
import type { ImportMessage, ImportRequest } from "./import.worker";

type Status = "idle" | "loading" | "ready";

interface HistoryStore {
	owner: string | null;
	dataset: Dataset | null;
	status: Status;
	/** When the load in progress started (`Date.now()`), for "taking longer than usual". */
	loadingSince: number | null;
	/**
	 * Set when history storage couldn't be read at all (e.g. the database file is locked).
	 * Writes are refused until a retry succeeds, so real history is never overwritten.
	 */
	storageError: string | null;
	load: (owner: string) => Promise<void>;
	/** Try loading again after a storage error. */
	retry: () => Promise<void>;
	clear: () => Promise<void>;
	reset: () => void;
}

let epoch = 0;
let loading: { owner: string; epoch: number; promise: Promise<void> } | null = null;
let writes: Promise<unknown> = Promise.resolve();
/** The import in progress, until its plays are being saved: aborting it stops it, with the reason to tell. */
let activeImport: AbortController | null = null;

/** What an import says when it was cancelled. */
export const IMPORT_CANCELLED = "Import cancelled.";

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
	load: (owner) => {
		const state = get();
		if (state.owner === owner && state.status === "ready") return Promise.resolve();
		if (loading && loading.owner === owner && loading.epoch === epoch) return loading.promise;
		const myEpoch = epoch;
		set({ owner, status: "loading", dataset: null, storageError: null, loadingSince: Date.now() });
		const promise = (async () => {
			let ds: Dataset | null = null;
			try {
				const stored = await loadDataset(owner);
				// A damaged one counts as none: the next save takes its place.
				if (stored && isValidDataset(stored) && stored.owner === owner) ds = stored;
				if (!ds && owner === "demo") {
					// Fetched only now: with no connection by then it fails, as storage that can't be read does.
					const { generateDemoDataset } = await import("./demo");
					ds = generateDemoDataset();
					await saveDataset(ds).catch(() => undefined);
				}
			} catch (err) {
				if (epoch === myEpoch && get().owner === owner) {
					const reason = isChunkError(err) ? errorMessage(err).detail : err instanceof Error ? err.message : String(err);
					set({ dataset: null, status: "ready", loadingSince: null, storageError: reason });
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
		await enqueue(async () => {
			await deleteDataset(owner);
			if (get().owner === owner) set({ dataset: null, status: "ready" });
		});
	},
	reset: () => {
		epoch++;
		loading = null;
		stopActiveImport("Import cancelled because you signed out.");
		set({ owner: null, dataset: null, status: "idle", storageError: null, loadingSince: null });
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

/**
 * Apply a change to `owner`'s dataset. `fn` receives the latest dataset and returns the new
 * one (or null for "no change"). Throws StaleSessionError if the session changed since
 * `session` (capture it before any slow work), or if another account is active.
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
				// Another tab saved this history meanwhile: show that, and make the change on top of it.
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

// Another tab saved or erased the history on screen here (an import, usually): show what it holds now,
// in turn with this tab's own writes. A save made meanwhile from the old one is refused and made again.
onHistoryChangedElsewhere((owner) => {
	void enqueue(async () => {
		const session = epoch;
		const current = () => {
			const s = useHistory.getState();
			return epoch === session && s.owner === owner && s.status === "ready" && !s.storageError;
		};
		// Still opening: what it reads may be from just before that save.
		await loading?.promise;
		if (!current()) return;
		const stored = await loadDataset(owner).catch(() => undefined);
		if (stored === undefined || !current()) return;
		if (!stored) useHistory.setState({ dataset: null });
		else if (isValidDataset(stored) && stored.owner === owner) useHistory.setState({ dataset: stored });
	});
});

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
		worker.onmessage = (event: MessageEvent<ImportMessage>) => {
			const msg = event.data;
			if (msg.type === "progress") onProgress(msg);
			else if (msg.type === "error") {
				finish();
				reject(new Error(msg.message));
			} else {
				finish();
				resolve({ dataset: msg.dataset, results: msg.results, found: msg.found });
			}
		};
		worker.onerror = (event) => {
			finish();
			reject(new Error(event.message || "The import stopped unexpectedly."));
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
 * Run an import in a Web Worker and persist the merged dataset. `onSaving` says when every file has
 * been read: from then on the plays are being saved, and there is nothing left to cancel (unless
 * `onProgress` says they are being read again).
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
		// Again on a second reading (another tab saved the history meanwhile), which can be cancelled too.
		activeImport = job;
		const out = await runWorker(files, base, onProgress, job.signal);
		results = out.results;
		found = out.found;
		if (activeImport === job) activeImport = null;
		onSaving?.();
		return out.dataset;
	});
	// Stopped while it still waits its turn (the history opening, a sync being saved): say so now, not then.
	const stopped = new Promise<never>((_, reject) => job.signal.addEventListener("abort", () => reject(job.signal.reason as Error)));
	const dataset = await Promise.race([saved, stopped]);
	return { dataset: dataset ?? useHistory.getState().dataset ?? emptyDataset(owner), results, found };
}

/** Stop a running import (the dataset is left unchanged). */
export function cancelImport(): void {
	stopActiveImport(IMPORT_CANCELLED);
}
