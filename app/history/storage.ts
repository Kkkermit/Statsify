/**
 * Where listening history is kept: IndexedDB, one record per account, in the browser and for the demo;
 * the SQLite database (`sqlite.ts`) on the desktop.
 */
import { openDB, type IDBPDatabase } from "idb";
import { IS_DESKTOP } from "../lib/env";
import { storageError } from "../lib/storage";
import { isValidDataset, sanitizePodcasts, type Dataset } from "./dataset";
import type * as Sqlite from "./sqlite";
import type { StorageInfo } from "./sqlite";

const DB_NAME = "spotify-stats";
const STORE = "datasets";

let dbPromise: Promise<IDBPDatabase> | null = null;

function db(): Promise<IDBPDatabase> {
	dbPromise ??= openDB(DB_NAME, 1, {
		upgrade(database) {
			if (!database.objectStoreNames.contains(STORE)) database.createObjectStore(STORE, { keyPath: "owner" });
		},
	}).catch((err: unknown) => {
		dbPromise = null;
		throw err;
	});
	return dbPromise;
}

async function idbLoad(owner: string): Promise<Dataset | null> {
	const ds = ((await (await db()).get(STORE, owner)) as Dataset | undefined) ?? null;
	if (ds && "podcasts" in ds) {
		const podcasts = sanitizePodcasts(ds.podcasts);
		if (podcasts) ds.podcasts = podcasts;
		else delete ds.podcasts;
	}
	return ds;
}

async function idbDelete(owner: string): Promise<void> {
	await (await db()).delete(STORE, owner);
}

const usesDatabase = (owner: string) => IS_DESKTOP && owner !== "demo";

let sqliteCode: Promise<typeof Sqlite> | null = null;
/** Loaded on first use, so the browser build and the demo never fetch it. */
function sqlite(): Promise<typeof Sqlite> {
	return (sqliteCode ??= import("./sqlite").catch((err: unknown) => {
		sqliteCode = null;
		throw err;
	}));
}

/** Null when there is none. Throws when storage can't be read: taken for empty, it would be overwritten. */
export async function loadDataset(owner: string): Promise<Dataset | null> {
	// The demo's can be generated again.
	if (owner === "demo") return idbLoad(owner).catch(() => null);
	if (!usesDatabase(owner)) return idbLoad(owner);
	const database = await sqlite();
	const stored = await database.sqliteLoad(owner);
	if (stored) return stored;
	// Desktop versions before the database kept history in IndexedDB.
	const legacy = await idbLoad(owner).catch(() => null);
	if (legacy && isValidDataset(legacy) && legacy.owner === owner) {
		await database.sqliteSave(legacy, null);
		await idbDelete(owner).catch(() => undefined);
		return legacy;
	}
	return null;
}

/** Storage no longer holds the history a save was computed from: another tab changed it, or on the desktop the file. */
export class HistoryChangedError extends Error {
	constructor() {
		super("Listening history was changed in another tab.");
		this.name = "HistoryChangedError";
	}
}

/** Tells the app's other browser tabs whose history changed. */
const tabs = !IS_DESKTOP && typeof BroadcastChannel === "function" ? new BroadcastChannel("ss.history") : null;

export function onHistoryChangedElsewhere(changed: (owner: string) => void): void {
	tabs?.addEventListener("message", (event: MessageEvent<unknown>) => {
		if (typeof event.data === "string") changed(event.data);
	});
}

/** Whether `stored` is still the history `prev` was read from. A damaged record may be overwritten. */
function unchangedSince(stored: unknown, prev: Dataset | null): boolean {
	if (stored === undefined || stored === null) return prev === null;
	if (!isValidDataset(stored)) return true;
	return Boolean(prev && stored.updatedAt === prev.updatedAt && stored.ts.length === prev.ts.length);
}

/**
 * Saves `next`, computed from `prev` (null when storage held nothing). Throws HistoryChangedError if
 * storage no longer holds `prev`: a tab opened before an import would otherwise undo it at its next sync.
 */
export async function saveDataset(next: Dataset, prev: Dataset | null = null): Promise<void> {
	if (usesDatabase(next.owner)) {
		const database = await sqlite();
		try {
			await database.sqliteSave(next, prev);
		} catch (err) {
			throw err === database.HISTORY_CHANGED ? new HistoryChangedError() : err;
		}
		return;
	}
	const tx = (await db()).transaction(STORE, "readwrite");
	if (!unchangedSince(await tx.store.get(next.owner), prev)) throw new HistoryChangedError();
	try {
		await Promise.all([tx.store.put(next), tx.done]);
	} catch (err) {
		throw storageError(err);
	}
	tabs?.postMessage(next.owner);
}

export async function deleteDataset(owner: string): Promise<void> {
	if (usesDatabase(owner)) {
		await (await sqlite()).sqliteDelete(owner);
		await idbDelete(owner).catch(() => undefined);
	} else {
		await idbDelete(owner);
		tabs?.postMessage(owner);
	}
}

/** Null in the browser. */
export async function storageInfo(): Promise<StorageInfo | null> {
	if (!IS_DESKTOP) return null;
	return sqlite().then((database) => database.sqliteInfo()).catch(() => null);
}

/** Rough size in storage. */
export function datasetBytes(ds: Dataset): number {
	const strings =
		ds.tracks.reduce((n, t) => n + t.n.length + (t.u?.length ?? 0) + (t.i?.length ?? 0) + 12, 0) +
		ds.artists.reduce((n, s) => n + s.length, 0) +
		ds.albums.reduce((n, s) => n + s.length, 0);
	return ds.ts.byteLength + ds.ms.byteLength + ds.track.byteLength + ds.flags.byteLength + ds.platform.byteLength + ds.country.byteLength + strings * 2;
}
