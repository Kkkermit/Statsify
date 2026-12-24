/**
 * The playlists kept on this device (`cache.ts`), loaded the first time they're used: no page needs
 * them to start. Best-effort like the cache itself: if its code can't be fetched (a stale page
 * after an update, offline), lists load from Spotify as they would without it.
 */
import { once } from "../routes";
import type * as Cache from "./cache";

/** The cache's IndexedDB database, named here so that seeing whether it exists needs none of the cache's code. */
export const LIBRARY_DB = "ss.library";

/**
 * One promise for every caller, so calls reach the cache in the order they were made: a write
 * queued before a read (a song added, then the playlist read again) stays ahead of it.
 */
const load = once(() => import("./cache"));

export const readList: typeof Cache.readList = (account, list) =>
	load().then(
		(cache) => cache.readList(account, list),
		() => undefined,
	);

const ignoring =
	<A extends unknown[]>(run: (cache: typeof Cache, ...args: A) => Promise<void>) =>
	(...args: A): Promise<void> =>
		load().then(
			(cache) => run(cache, ...args),
			() => undefined,
		);

export const saveList: typeof Cache.saveList = ignoring((cache, account, list, entry) =>
	cache.saveList(account, list, entry),
);
export const updateList: typeof Cache.updateList = ignoring((cache, account, list, change) =>
	cache.updateList(account, list, change),
);
export const forgetList = ignoring((cache, account: string, list: Cache.ListId) => cache.forgetList(account, list));
export const keepOnlyAccount = ignoring((cache, account: string) => cache.keepOnlyAccount(account));
export const clearLibraryCache = ignoring((cache) => cache.clearLibraryCache());

/**
 * `clearLibraryCache` where there's anything to clear. Signed out or in the demo there usually
 * isn't, and it would load the cache's code at start-up to make a database and empty it.
 */
export async function clearLibraryCacheIfAny(): Promise<void> {
	let databases: IDBDatabaseInfo[] | undefined;
	try {
		databases = await globalThis.indexedDB?.databases?.();
	} catch {
		// Can't list them (an older browser, storage blocked): clear, as when there's one.
	}
	if (databases && !databases.some((d) => d.name === LIBRARY_DB)) return;
	return clearLibraryCache();
}
