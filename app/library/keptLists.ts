/**
 * The playlists kept on this device (`cache.ts`), loaded the first time they're used: no page needs
 * them to start. Best-effort like the cache itself: if its code can't be fetched (a stale page
 * after an update, offline), lists load from Spotify as they would without it.
 */
import type * as Cache from "./cache";

const load = () => import("./cache");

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
