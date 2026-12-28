/** `cache.ts`, fetched the first time it's used. If it can't be, lists load from Spotify as they would without it. */
import { once } from "../routes";
import type * as Cache from "./cache";

/** The cache's IndexedDB database, named here so that looking for it needs none of the cache's code. */
export const LIBRARY_DB = "ss.library";

/** One promise for every caller, so calls reach the cache in the order they were made. */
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

/** Signed out or in the demo there's usually nothing to clear, and `clearLibraryCache` would fetch the cache's code. */
export async function clearLibraryCacheIfAny(): Promise<void> {
	let databases: IDBDatabaseInfo[] | undefined;
	try {
		databases = await globalThis.indexedDB?.databases?.();
	} catch {
		// They can't be listed (an older browser, storage blocked): cleared as if there were one.
	}
	if (databases && !databases.some((d) => d.name === LIBRARY_DB)) return;
	return clearLibraryCache();
}
