/**
 * Where the kept parts of an account's export live: IndexedDB in the browser and for the demo, the
 * listening-history database (`src-tauri/src/account_data.rs`) on the desktop.
 */
import { openDB, type IDBPDatabase } from "idb";
import { IS_DESKTOP } from "../lib/env";
import { invokeDesktop } from "../lib/platform";
import { storageError } from "../lib/storage";
import type { AccountData } from "./types";

const DB_NAME = "ss.account-data";
const STORE = "accounts";

let dbPromise: Promise<IDBPDatabase> | null = null;

function db(): Promise<IDBPDatabase> {
	dbPromise ??= openDB(DB_NAME, 1, {
		upgrade: (database) => void database.createObjectStore(STORE, { keyPath: "owner" }),
	}).catch((err: unknown) => {
		dbPromise = null;
		throw err;
	});
	return dbPromise;
}

const usesDatabase = (owner: string) => IS_DESKTOP && owner !== "demo";

/** Tells the app's other browser tabs whose data changed. */
const tabs = !IS_DESKTOP && typeof BroadcastChannel === "function" ? new BroadcastChannel(DB_NAME) : null;

export function onAccountDataChangedElsewhere(changed: (owner: string) => void): void {
	tabs?.addEventListener("message", (event: MessageEvent<unknown>) => {
		if (typeof event.data === "string") changed(event.data);
	});
}

/** The shell rejects with a sentence: this makes it an error. */
const shell = (cmd: string, args: Record<string, unknown>) =>
	invokeDesktop<unknown>(cmd, args).catch((err: unknown) => {
		throw err instanceof Error ? err : new Error(String(err));
	});

/** What is stored for `owner`, unchecked. */
export async function loadAccountData(owner: string): Promise<unknown> {
	if (!usesDatabase(owner)) return (await db()).get(STORE, owner);
	const json = await shell("account_data_load", { owner });
	try {
		return typeof json === "string" ? JSON.parse(json) : undefined;
	} catch {
		// Damaged: counts as none, and the next save takes its place.
		return undefined;
	}
}

type Change = (stored: unknown) => AccountData | null;

async function updateDatabase(owner: string, change: Change): Promise<AccountData | null> {
	const next = change(await loadAccountData(owner));
	if (next) await shell("account_data_save", { owner, json: JSON.stringify(next) });
	else await shell("account_data_delete", { owner });
	return next;
}

/** The last change to the desktop's database: the next one waits for it. */
let changing: Promise<unknown> = Promise.resolve();

/** Changes what is kept for `owner` in one step, so two changes never overwrite each other. `null` erases it. */
export async function updateAccountData(owner: string, change: Change): Promise<AccountData | null> {
	if (usesDatabase(owner)) {
		const run = changing.then(() => updateDatabase(owner, change));
		changing = run.catch(() => undefined);
		return run;
	}
	const tx = (await db()).transaction(STORE, "readwrite");
	const next = change(await tx.store.get(owner));
	try {
		await Promise.all([next ? tx.store.put(next) : tx.store.delete(owner), tx.done]);
	} catch (err) {
		throw storageError(err);
	}
	tabs?.postMessage(owner);
	return next;
}
