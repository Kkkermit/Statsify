/**
 * Playlists, Liked Songs, top lists, saved albums and so on as last downloaded, kept in IndexedDB so they
 * open at once while the loaders in `spotify/queries.ts` ask Spotify for them again. Only one account's at
 * a time. Best-effort: without storage, or with a malformed list (which is dropped), lists load from Spotify.
 */
import { openDB, type IDBPDatabase } from "idb";
import { database } from "../lib/database";
import { devlog } from "../lib/devlog";
import { isStorageFull } from "../lib/storage";
import type { Album, AlbumRef, Artist, Playlist, PlaylistItem, SavedAlbum, TimeRange, Track } from "../spotify/types";
import { LIBRARY_DB } from "./keptLists";
import {
	isCount,
	isPlaylist,
	isText,
	Malformed,
	optional,
	packAlbum,
	packAlbums,
	packArtist,
	packArtists,
	packPlaylists,
	packSavedAlbums,
	packSongs,
	packTracks,
	playlistFields,
	unpackAlbum,
	unpackAlbums,
	unpackArtist,
	unpackArtists,
	unpackPlaylists,
	unpackSavedAlbums,
	unpackSongs,
	unpackTracks,
} from "./packedLists";

/** The lists' rows, a record for each: large, so read only to open the list. */
const LISTS = "lists";
/** Each list's size and when it was last opened: small, read whole to keep within the limits. */
const INDEX = "index";

export const LIMITS = {
	/** Playlists, Liked Songs and the list of playlists. */
	lists: 25,
	/** Everything else, which is small: apart, so that a tour of albums doesn't push out the playlists. */
	answers: 60,
	/** In characters of stored JSON: about as many bytes for Latin text. */
	size: 20_000_000,
};

/** What each kind holds, by the part of its id before the colon. */
interface Kinds {
	playlists: Playlist[];
	liked: PlaylistItem[];
	playlist: PlaylistItem[];
	"top-tracks": Track[];
	"top-artists": Artist[];
	"saved-albums": SavedAlbum[];
	followed: Artist[];
	artist: Artist;
	"artist-albums": AlbumRef[];
	album: Album;
}

/** `name` is for the developer log. */
const FORMATS: { [K in keyof Kinds]: { name: string; pack: (items: Kinds[K]) => string; unpack: (rows: string) => Kinds[K] } } = {
	playlists: { name: "your playlists", pack: packPlaylists, unpack: unpackPlaylists },
	liked: { name: "Liked Songs", pack: packSongs, unpack: unpackSongs },
	playlist: { name: "a playlist", pack: packSongs, unpack: unpackSongs },
	"top-tracks": { name: "top songs", pack: packTracks, unpack: unpackTracks },
	"top-artists": { name: "top artists", pack: packArtists, unpack: unpackArtists },
	"saved-albums": { name: "saved albums", pack: packSavedAlbums, unpack: unpackSavedAlbums },
	followed: { name: "followed artists", pack: packArtists, unpack: unpackArtists },
	artist: { name: "an artist", pack: packArtist, unpack: unpackArtist },
	"artist-albums": { name: "an artist's albums", pack: packAlbums, unpack: unpackAlbums },
	album: { name: "an album", pack: packAlbum, unpack: unpackAlbum },
};
const LONG_LISTS: ReadonlySet<string> = new Set<keyof Kinds>(["playlists", "liked", "playlist"]);
const kindOf = (list: string) => list.split(":", 1)[0];

export type AnswerId =
	| `top-tracks:${TimeRange}`
	| `top-artists:${TimeRange}`
	| "saved-albums"
	| "followed"
	| `${"artist" | "artist-albums" | "album"}:${string}`;
export type ListId = "playlists" | "liked" | `playlist:${string}` | AnswerId;
export type ItemsOf<L extends ListId> = Kinds[(L extends `${infer K}:${string}` ? K : L) & keyof Kinds];

interface CachedList<T> {
	/** A playlist's snapshot id, or null when it must be checked with Spotify all the same. */
	version: string | null;
	savedAt: number;
	/** Spotify's count, which can be more than are kept (Liked Songs past 10,000). */
	total: number | null;
	items: T;
	/** For its page's header. */
	playlist: Playlist | null;
}

interface IndexRecord {
	version: string | null;
	savedAt: number;
	usedAt: number;
	size: number;
	total: number | null;
}

interface ListRecord {
	v: 1;
	rows: string;
	playlist: Playlist | null;
}

type Key = [account: string, list: ListId];

const { open: db, close } = database(LIBRARY_DB, { [LISTS]: undefined, [INDEX]: undefined });
/** The account `claim` has made the only one with lists stored. */
let owner: string | null = null;
let queue: Promise<unknown> = Promise.resolve();

/** One write at a time: `updateList` reads a list before writing it. */
function serially<T>(task: () => Promise<T>): Promise<T> {
	const run = queue.then(task, task);
	queue = run.catch(() => undefined);
	return run;
}

/**
 * Deletes another account's New releases cache (`releases/db.ts`). A sign-out does that
 * (`clearLibraryCache`), but not one made in an older version, which doesn't know of it.
 */
async function claimReleases(account: string): Promise<void> {
	try {
		if (!(await indexedDB.databases()).some((d) => d.name === "ss.releases")) return;
		const d = await openDB("ss.releases");
		let other = false;
		try {
			const kept: unknown = d.objectStoreNames.contains("meta") ? await d.get("meta", "account") : undefined;
			other = typeof kept === "string" && kept !== `user:${account}`;
		} finally {
			d.close();
		}
		if (other) indexedDB.deleteDatabase("ss.releases");
	} catch {
		// Storage unavailable, or an older browser that can't list databases: New releases empties it when opened.
	}
}

/** Drops every other account's lists before this one's are touched. */
async function claim(d: IDBPDatabase, account: string): Promise<void> {
	if (owner === account) return;
	void claimReleases(account);
	const keys = (await d.getAllKeys(INDEX)) as unknown[];
	const others = keys.filter((key) => !Array.isArray(key) || key[0] !== account) as IDBValidKey[];
	if (others.length) {
		const tx = d.transaction([LISTS, INDEX], "readwrite");
		await Promise.all([
			...others.flatMap((key) => [tx.objectStore(LISTS).delete(key), tx.objectStore(INDEX).delete(key)]),
			tx.done,
		]);
	}
	owner = account;
}

const isTime = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;

function isIndexRecord(v: unknown): v is IndexRecord {
	const r = v as Partial<IndexRecord> | null;
	return Boolean(
		r &&
		optional(r.version, isText) &&
		isTime(r.savedAt) &&
		isTime(r.usedAt) &&
		isCount(r.size) &&
		optional(r.total, isCount),
	);
}

interface Format<L extends ListId> {
	name: string;
	pack: (items: ItemsOf<L>) => string;
	unpack: (rows: string) => ItemsOf<L>;
}

const formatOf = <L extends ListId>(list: L) => FORMATS[kindOf(list) as keyof Kinds] as unknown as Format<L>;

async function remove(d: IDBPDatabase, key: Key): Promise<void> {
	const tx = d.transaction([LISTS, INDEX], "readwrite");
	await Promise.all([tx.objectStore(LISTS).delete(key), tx.objectStore(INDEX).delete(key), tx.done]);
}

async function readEntry<L extends ListId>(
	d: IDBPDatabase,
	key: Key,
	list: L,
): Promise<CachedList<ItemsOf<L>> | "malformed" | undefined> {
	const tx = d.transaction([LISTS, INDEX]);
	const [index, stored] = await Promise.all([
		tx.objectStore(INDEX).get(key) as Promise<unknown>,
		tx.objectStore(LISTS).get(key) as Promise<unknown>,
		tx.done,
	]);
	if (index === undefined && stored === undefined) return undefined;
	const record = stored as Partial<ListRecord> | undefined;
	try {
		if (
			!isIndexRecord(index) ||
			record?.v !== 1 ||
			!isText(record.rows) ||
			!(record.playlist === null || isPlaylist(record.playlist))
		)
			return "malformed";
		const entry: CachedList<ItemsOf<L>> = {
			version: index.version,
			savedAt: index.savedAt,
			total: index.total,
			items: formatOf(list).unpack(record.rows),
			playlist: record.playlist,
		};
		return entry;
	} catch (err) {
		if (err instanceof Malformed || err instanceof SyntaxError) return "malformed";
		throw err;
	}
}

/** Undefined when the list isn't kept, or can't be read. */
export async function readList<L extends ListId>(
	account: string,
	list: L,
): Promise<CachedList<ItemsOf<L>> | undefined> {
	try {
		// Never the copy from before a change already asked for (a song just added).
		await queue;
		const d = await db();
		await claim(d, account);
		const key: Key = [account, list];
		const entry = await readEntry(d, key, list);
		// Which playlist it is stays out of it: the request that follows names it.
		const { name: what } = formatOf(list);
		if (entry === "malformed") {
			devlog.warn("library", `The kept copy of ${what} was damaged: downloading it again`);
			await serially(() => remove(d, key).catch(() => undefined));
			return undefined;
		}
		devlog.event("library", entry ? `Opened ${what} from this device` : `No copy of ${what} on this device yet`, entry && { savedAt: new Date(entry.savedAt), items: Array.isArray(entry.items) ? entry.items.length : 1 });
		if (entry) void serially(() => touch(d, key));
		return entry;
	} catch {
		return undefined;
	}
}

/** Notes that the list was opened: `prune` drops the least recently opened first. */
async function touch(d: IDBPDatabase, key: Key): Promise<void> {
	try {
		const tx = d.transaction(INDEX, "readwrite");
		const index = (await tx.store.get(key)) as unknown;
		if (isIndexRecord(index)) await tx.store.put({ ...index, usedAt: Date.now() } satisfies IndexRecord, key);
		await tx.done;
	} catch {
		// Only the order `prune` goes by is lost.
	}
}

async function put<L extends ListId>(
	d: IDBPDatabase,
	key: Key,
	list: L,
	entry: Omit<CachedList<ItemsOf<L>>, "savedAt"> & { savedAt?: number },
) {
	const rows = formatOf(list).pack(entry.items);
	// It would crowd out all the others.
	if (rows.length > LIMITS.size / 2) return remove(d, key);
	const now = Date.now();
	const index: IndexRecord = {
		version: entry.version,
		savedAt: entry.savedAt ?? now,
		usedAt: now,
		size: rows.length,
		total: entry.total,
	};
	const record: ListRecord = { v: 1, rows, playlist: entry.playlist ? playlistFields(entry.playlist) : null };
	const tx = d.transaction([LISTS, INDEX], "readwrite");
	await Promise.all([tx.objectStore(LISTS).put(record, key), tx.objectStore(INDEX).put(index, key), tx.done]);
}

export function saveList<L extends ListId>(
	account: string,
	list: L,
	entry: Omit<CachedList<ItemsOf<L>>, "savedAt">,
): Promise<void> {
	return serially(async () => {
		try {
			const d = await db();
			await claim(d, account);
			await put(d, [account, list], list, entry);
			await prune(d, [account, list]);
		} catch (err) {
			// Makes room for next time, rather than leave an out-of-date copy.
			if (isStorageFull(err)) await clearLibraryCacheNow().catch(() => undefined);
		}
	});
}

/** Repeats in the kept copy, if there is one, what Statsify changed on Spotify (a song added, a like). */
export function updateList<L extends ListId>(
	account: string,
	list: L,
	change: (entry: CachedList<ItemsOf<L>>) => CachedList<ItemsOf<L>>,
): Promise<void> {
	return serially(async () => {
		const key: Key = [account, list];
		try {
			const d = await db();
			await claim(d, account);
			const entry = await readEntry(d, key, list);
			if (entry === undefined) return;
			if (entry === "malformed") await remove(d, key);
			else await put(d, key, list, change(entry));
		} catch {
			await forget(account, list);
		}
	});
}

async function forget(account: string, list: ListId): Promise<void> {
	try {
		const d = await db();
		await claim(d, account);
		await remove(d, [account, list]);
	} catch {
		// Nothing kept, or storage is unavailable: nothing to drop either way.
	}
}

export function keepOnlyAccount(account: string): Promise<void> {
	return serially(async () => {
		try {
			await claim(await db(), account);
		} catch {
			// Storage unavailable: nothing was kept.
		}
	});
}

/** For a playlist Spotify no longer has. */
export function forgetList(account: string, list: ListId): Promise<void> {
	return serially(() => forget(account, list));
}

/** Brings the lists within LIMITS, the least recently opened going first (never `keep`), and drops stray records. */
async function prune(d: IDBPDatabase, keep: Key): Promise<void> {
	const tx = d.transaction([LISTS, INDEX]);
	const [listKeys, keys, records] = await Promise.all([
		tx.objectStore(LISTS).getAllKeys(),
		tx.objectStore(INDEX).getAllKeys(),
		tx.objectStore(INDEX).getAll() as Promise<unknown[]>,
		tx.done,
	]);
	const same = (a: IDBValidKey, b: IDBValidKey) => indexedDB.cmp(a, b) === 0;
	const indexed = keys.flatMap((key, i) => {
		const record = records[i];
		return isIndexRecord(record) ? [{ key, record }] : [];
	});
	const drop = [...listKeys, ...keys].filter((key) => !indexed.some((e) => same(e.key, key)));
	const groupOf = (key: IDBValidKey) => (LONG_LISTS.has(kindOf(String((key as Key)[1]))) ? "lists" : "answers");
	const count = { lists: 0, answers: 0 };
	for (const e of indexed) count[groupOf(e.key)]++;
	let size = indexed.reduce((n, e) => n + e.record.size, 0);
	for (const e of indexed.filter((e) => !same(e.key, keep)).sort((x, y) => x.record.usedAt - y.record.usedAt)) {
		const group = groupOf(e.key);
		if (count[group] <= LIMITS[group] && size <= LIMITS.size) continue;
		drop.push(e.key);
		count[group]--;
		size -= e.record.size;
	}
	if (!drop.length) return;
	const write = d.transaction([LISTS, INDEX], "readwrite");
	await Promise.all([
		...drop.flatMap((key) => [write.objectStore(LISTS).delete(key), write.objectStore(INDEX).delete(key)]),
		write.done,
	]);
}

async function clearLibraryCacheNow(): Promise<void> {
	const d = await db();
	const tx = d.transaction([LISTS, INDEX], "readwrite");
	await Promise.all([tx.objectStore(LISTS).clear(), tx.objectStore(INDEX).clear(), tx.done]);
}

/** Forgets every kept list, and New releases' cache (`releases/db.ts`), whose artists come from them. */
export function clearLibraryCache(): Promise<void> {
	owner = null;
	return serially(async () => {
		try {
			// If the releases code has it open, it closes it when asked, and the deletion goes on.
			indexedDB.deleteDatabase("ss.releases");
			await clearLibraryCacheNow();
		} catch {
			// Storage unavailable: nothing was kept.
		}
	});
}

/** For tests: the next use opens the database afresh, as a new page would. */
export async function closeLibraryCacheForTests(): Promise<void> {
	await queue;
	owner = null;
	await close();
}
