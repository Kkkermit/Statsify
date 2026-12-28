/**
 * Where the kept parts of an account's export live: one record per account, in IndexedDB in the
 * browser and in the listening-history database on the desktop.
 */
import { openDB, type IDBPDatabase } from "idb";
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

export async function loadAccountData(owner: string): Promise<unknown> {
	return (await db()).get(STORE, owner);
}

/** Change what is kept for `owner` in one step, so two tabs never overwrite each other. `null` erases it. */
export async function updateAccountData(
	owner: string,
	change: (stored: unknown) => AccountData | null,
): Promise<AccountData | null> {
	const tx = (await db()).transaction(STORE, "readwrite");
	const next = change(await tx.store.get(owner));
	if (next) await tx.store.put(next);
	else await tx.store.delete(owner);
	await tx.done;
	return next;
}
