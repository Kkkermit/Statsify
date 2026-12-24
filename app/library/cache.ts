/**
 * Playlists, Liked Songs and the list of playlists as last downloaded, kept on this device so they
 * open at once, after a restart too, while Spotify is asked whether they changed (the loaders in
 * `spotify/queries.ts` decide that).
 *
 * IndexedDB, because a 10,000-song playlist is a few MB, far past what localStorage holds. One
 * account's lists at a time: using another account's empties it first, and the session boundary
 * empties it when a signed-in session ends. Compact: only the fields the UI uses, each artist and
 * album once per list, and at most LIMITS.lists lists or LIMITS.size, the least recently opened
 * dropped first. Everything read is checked, and a malformed list is dropped and downloaded again.
 * Best-effort: without storage, lists load from Spotify.
 */
import { openDB, type IDBPDatabase } from "idb";
import type { AlbumRef, ArtistRef, Playlist, PlaylistItem, SpotifyImage, Track } from "../spotify/types";
import { LIBRARY_DB as DB_NAME } from "./keptLists";

/** The lists' rows, one record per list: heavy, read only to open that list. */
const LISTS = "lists";
/** What each list is and when it was last opened: light, read whole to keep within the limits. */
const INDEX = "index";

export const LIMITS = {
	lists: 25,
	/** In characters of stored JSON: about as many bytes for Latin text. */
	size: 20_000_000,
};

export type ListId = "playlists" | "liked" | `playlist:${string}`;
type ItemsOf<L extends ListId> = L extends "playlists" ? Playlist[] : PlaylistItem[];

export interface CachedList<T> {
	/** The version of the list kept (a playlist's snapshot id). Null: check with Spotify whatever it says. */
	version: string | null;
	savedAt: number;
	/** Spotify's count of the list's items, which can be more than are kept (Liked Songs past 10,000). */
	total: number | null;
	items: T;
	/** The playlist itself, for its page's header. */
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

let dbPromise: Promise<IDBPDatabase> | null = null;
/** The account whose lists this tab has made sure are the only ones stored. */
let owner: string | null = null;
/** Writes in order: a change applied to a list can't interleave with another write to it. */
let queue: Promise<unknown> = Promise.resolve();

function db(): Promise<IDBPDatabase> {
	dbPromise ??= openDB(DB_NAME, 1, {
		upgrade(d) {
			if (!d.objectStoreNames.contains(LISTS)) d.createObjectStore(LISTS);
			if (!d.objectStoreNames.contains(INDEX)) d.createObjectStore(INDEX);
		},
		// A newer version of the app opened in another tab needs this connection closed to upgrade.
		blocking() {
			void dbPromise?.then((d) => d.close());
			dbPromise = null;
		},
		terminated() {
			dbPromise = null;
		},
	}).catch((err: unknown) => {
		dbPromise = null;
		throw err;
	});
	return dbPromise;
}

function serially<T>(task: () => Promise<T>): Promise<T> {
	const run = queue.then(task, task);
	queue = run.catch(() => undefined);
	return run;
}

/**
 * New releases' cache (`releases/db.ts`) holds one account's too, and its own code only empties it
 * for another account when that account opens New releases, which it may never do. A sign-out
 * this version saw deletes it (`clearLibraryCache`); one an older Statsify made, before signing
 * in as someone else, leaves it behind (it doesn't know it). So it goes here, once another
 * account is known, as that account's lists do.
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
		// Storage unavailable, or no list of databases (an older browser): New releases empties it when opened.
	}
}

/** Drop every other account's lists before touching this one's. */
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

const isText = (v: unknown): v is string => typeof v === "string";
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const optional = <T>(v: unknown, check: (v: unknown) => v is T): v is T | null => v === null || check(v);
const isTime = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;

class Malformed extends Error {}

function check<T>(ok: boolean, value: T): T {
	if (!ok) throw new Malformed("malformed list");
	return value;
}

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

/**
 * Artwork is on Spotify's https CDNs (or drawn in place, like the demo's): any other link was
 * written by something other than Statsify, and the list is dropped like any malformed one.
 */
const isImageUrl = (v: unknown): v is string => isText(v) && (v.startsWith("https://") || v.startsWith("data:image/"));

function image(raw: unknown): SpotifyImage {
	const [url, width, height] = check(Array.isArray(raw) && raw.length === 3, raw as unknown[]);
	return check(isImageUrl(url) && optional(width, isCount) && optional(height, isCount), {
		url,
		width,
		height,
	} as SpotifyImage);
}

function isImage(v: unknown): v is SpotifyImage {
	const i = v as Partial<SpotifyImage> | null;
	return Boolean(i && isImageUrl(i.url) && optional(i.width, isCount) && optional(i.height, isCount));
}

/** A playlist as stored: exactly the fields Statsify uses, each of its type. */
function isPlaylist(v: unknown): v is Playlist {
	const p = v as Partial<Playlist> | null;
	return Boolean(
		p &&
		isText(p.id) &&
		p.id &&
		isText(p.name) &&
		isText(p.description) &&
		Array.isArray(p.images) &&
		p.images.every(isImage) &&
		p.owner &&
		isText(p.owner.id) &&
		isText(p.owner.name) &&
		(p.public === null || typeof p.public === "boolean") &&
		typeof p.collaborative === "boolean" &&
		optional(p.trackCount, isCount) &&
		isText(p.uri) &&
		optional(p.snapshotId, isText),
	);
}

/** Only the fields Statsify reads, whatever else an object has picked up. */
function playlistFields(p: Playlist): Playlist {
	return {
		id: p.id,
		name: p.name,
		description: p.description,
		images: p.images.map(({ url, width, height }) => ({ url, width, height })),
		owner: { id: p.owner.id, name: p.owner.name },
		public: p.public,
		collaborative: p.collaborative,
		trackCount: p.trackCount,
		uri: p.uri,
		snapshotId: p.snapshotId ?? null,
	};
}

type PackedArtist = [id: string, name: string, uri: string];
type PackedAlbum = [
	id: string,
	name: string,
	uri: string,
	albumType: string,
	releaseDate: string | null,
	releaseYear: number | null,
	images: [string, number | null, number | null][],
	artists: number[],
];
type PackedRow = [
	kind: 0 | 1,
	id: string,
	name: string,
	/** 0 when it is the usual `spotify:track:<id>` (or episode). */
	uri: string | 0,
	/** 0 when it is the usual `https://open.spotify.com/track/<id>` (or episode). */
	url: string | 0,
	durationMs: number,
	/** 1: explicit, 2: a local file. */
	flags: number,
	popularity: number | null,
	previewUrl: string | null,
	trackNumber: number | null,
	album: number,
	artists: number[],
	addedAt: string | null,
];

const KINDS = ["track", "episode"] as const;
const usualUri = (kind: Track["kind"], id: string) => `spotify:${kind}:${id}`;
const usualUrl = (kind: Track["kind"], id: string) => `https://open.spotify.com/${kind}/${id}`;

/** Songs as compact rows, with their artists and albums in tables (a playlist repeats them a lot). */
function packItems(items: PlaylistItem[]): string {
	const artists: PackedArtist[] = [];
	const albums: PackedAlbum[] = [];
	const artistIndex = new Map<string, number>();
	const albumIndex = new Map<string, number>();
	const artistOf = (a: ArtistRef) => {
		const packed: PackedArtist = [a.id, a.name, a.uri];
		const key = JSON.stringify(packed);
		let i = artistIndex.get(key);
		if (i === undefined) artistIndex.set(key, (i = artists.push(packed) - 1));
		return i;
	};
	const albumOf = (a: AlbumRef) => {
		const packed: PackedAlbum = [
			a.id,
			a.name,
			a.uri,
			a.albumType,
			a.releaseDate,
			a.releaseYear,
			a.images.map((img) => [img.url, img.width, img.height]),
			a.artists.map(artistOf),
		];
		const key = JSON.stringify(packed);
		let i = albumIndex.get(key);
		if (i === undefined) albumIndex.set(key, (i = albums.push(packed) - 1));
		return i;
	};
	const rows = items.map(({ track: t, addedAt }): PackedRow => [
		t.kind === "episode" ? 1 : 0,
		t.id,
		t.name,
		t.id && t.uri === usualUri(t.kind, t.id) ? 0 : t.uri,
		t.id && t.url === usualUrl(t.kind, t.id) ? 0 : t.url,
		t.durationMs,
		(t.explicit ? 1 : 0) | (t.isLocal ? 2 : 0),
		t.popularity,
		t.previewUrl,
		t.trackNumber,
		albumOf(t.album),
		t.artists.map(artistOf),
		addedAt,
	]);
	return JSON.stringify({ a: artists, b: albums, t: rows });
}

const isIndexInto = (v: unknown, table: unknown[]) =>
	typeof v === "number" && Number.isInteger(v) && v >= 0 && v < table.length;
const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** The songs `packItems` stored, or a `Malformed` error for anything that isn't exactly that. */
function unpackItems(json: string): PlaylistItem[] {
	const data = JSON.parse(json) as { a?: unknown; b?: unknown; t?: unknown } | null;
	check(Boolean(data) && Array.isArray(data?.a) && Array.isArray(data?.b) && Array.isArray(data?.t), null);
	const { a, b, t } = data as { a: unknown[]; b: unknown[]; t: unknown[] };
	const artists = a.map((raw): ArtistRef => {
		const [id, name, uri] = check(Array.isArray(raw) && raw.length === 3, raw as unknown[]);
		return check(isText(id) && isText(name) && isText(uri), { id, name, uri } as ArtistRef);
	});
	const artistList = (raw: unknown) =>
		check(Array.isArray(raw) && raw.every((i) => isIndexInto(i, artists)), raw as number[]).map((i) => artists[i]);
	const albums = b.map((raw): AlbumRef => {
		const [id, name, uri, albumType, releaseDate, releaseYear, images, albumArtists] = check(
			Array.isArray(raw) && raw.length === 8,
			raw as unknown[],
		);
		check(
			isText(id) &&
				isText(name) &&
				isText(uri) &&
				isText(albumType) &&
				optional(releaseDate, isText) &&
				optional(releaseYear, isNumber) &&
				Array.isArray(images),
			null,
		);
		return {
			id,
			name,
			uri,
			albumType,
			releaseDate,
			releaseYear,
			images: (images as unknown[]).map(image),
			artists: artistList(albumArtists),
		} as AlbumRef;
	});
	return t.map((raw): PlaylistItem => {
		const [
			kindIndex,
			id,
			name,
			uri,
			url,
			durationMs,
			flags,
			popularity,
			previewUrl,
			trackNumber,
			album,
			trackArtists,
			addedAt,
		] = check(Array.isArray(raw) && raw.length === 13, raw as unknown[]);
		check(
			(kindIndex === 0 || kindIndex === 1) &&
				isText(id) &&
				isText(name) &&
				(uri === 0 ? id !== "" : isText(uri)) &&
				(url === 0 ? id !== "" : isText(url)) &&
				isCount(durationMs) &&
				isCount(flags) &&
				optional(popularity, isNumber) &&
				optional(previewUrl, isText) &&
				optional(trackNumber, isNumber) &&
				isIndexInto(album, albums) &&
				optional(addedAt, isText),
			null,
		);
		const kind = KINDS[kindIndex as 0 | 1];
		const track: Track = {
			id: id as string,
			kind,
			name: name as string,
			uri: uri === 0 ? usualUri(kind, id as string) : (uri as string),
			durationMs: durationMs as number,
			explicit: ((flags as number) & 1) !== 0,
			popularity: popularity as number | null,
			previewUrl: previewUrl as string | null,
			artists: artistList(trackArtists),
			album: albums[album as number],
			trackNumber: trackNumber as number | null,
			isLocal: ((flags as number) & 2) !== 0,
			url: url === 0 ? usualUrl(kind, id as string) : (url as string),
		};
		return { addedAt: addedAt as string | null, track };
	});
}

function pack<L extends ListId>(list: L, items: ItemsOf<L>): string {
	return list === "playlists"
		? JSON.stringify((items as Playlist[]).map(playlistFields))
		: packItems(items as PlaylistItem[]);
}

function unpack<L extends ListId>(list: L, rows: string): ItemsOf<L> {
	if (list !== "playlists") return unpackItems(rows) as ItemsOf<L>;
	const playlists = JSON.parse(rows) as unknown;
	return check(Array.isArray(playlists) && playlists.every(isPlaylist), playlists) as ItemsOf<L>;
}

async function remove(d: IDBPDatabase, key: Key): Promise<void> {
	const tx = d.transaction([LISTS, INDEX], "readwrite");
	await Promise.all([tx.objectStore(LISTS).delete(key), tx.objectStore(INDEX).delete(key), tx.done]);
}

/** What is kept for the key: the entry, nothing, or "malformed" (to be dropped). */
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
		return {
			version: index.version,
			savedAt: index.savedAt,
			total: index.total,
			items: unpack(list, record.rows),
			playlist: record.playlist,
		};
	} catch (err) {
		if (err instanceof Malformed || err instanceof SyntaxError) return "malformed";
		throw err;
	}
}

/** The list as kept for `account`, or undefined: not kept, unreadable or malformed (then dropped). */
export async function readList<L extends ListId>(
	account: string,
	list: L,
): Promise<CachedList<ItemsOf<L>> | undefined> {
	try {
		// After the changes already asked for (a song just added): never the copy from before them.
		await queue;
		const d = await db();
		await claim(d, account);
		const key: Key = [account, list];
		const entry = await readEntry(d, key, list);
		if (entry === "malformed") {
			await serially(() => remove(d, key).catch(() => undefined));
			return undefined;
		}
		if (entry) void serially(() => touch(d, key));
		return entry;
	} catch {
		return undefined;
	}
}

/** Note that the list was opened, so it is the last to make room for others. */
async function touch(d: IDBPDatabase, key: Key): Promise<void> {
	try {
		const tx = d.transaction(INDEX, "readwrite");
		const index = (await tx.store.get(key)) as unknown;
		if (isIndexRecord(index)) await tx.store.put({ ...index, usedAt: Date.now() } satisfies IndexRecord, key);
		await tx.done;
	} catch {
		// Only the order in which lists make room is lost.
	}
}

async function put<L extends ListId>(
	d: IDBPDatabase,
	key: Key,
	list: L,
	entry: Omit<CachedList<ItemsOf<L>>, "savedAt"> & { savedAt?: number },
) {
	const rows = pack(list, entry.items);
	// One list that would crowd out all the others isn't worth keeping.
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

/** Keep `items` as `account`'s copy of the list. */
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
			// Out of space, most likely: make room for next time rather than keep a stale copy.
			if (isQuotaError(err)) await clearLibraryCacheNow().catch(() => undefined);
		}
	});
}

/**
 * Change the kept copy of a list, if there is one, as a change made in Statsify changed the list
 * itself (a song added, a like). `change` returns the new entry, or null to drop the copy.
 */
export function updateList<L extends ListId>(
	account: string,
	list: L,
	change: (entry: CachedList<ItemsOf<L>>) => CachedList<ItemsOf<L>> | null,
): Promise<void> {
	return serially(async () => {
		const key: Key = [account, list];
		try {
			const d = await db();
			await claim(d, account);
			const entry = await readEntry(d, key, list);
			if (entry === undefined) return;
			const next = entry === "malformed" ? null : change(entry);
			if (next) await put(d, key, list, next);
			else await remove(d, key);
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

/** Drop every list kept for any other account (the session's account is now known). */
export function keepOnlyAccount(account: string): Promise<void> {
	return serially(async () => {
		try {
			await claim(await db(), account);
		} catch {
			// Storage unavailable: nothing was kept.
		}
	});
}

/** Drop the kept copy of a list (a playlist Spotify no longer has). */
export function forgetList(account: string, list: ListId): Promise<void> {
	return serially(() => forget(account, list));
}

/**
 * Keep at most LIMITS.lists lists and LIMITS.size, dropping the least recently opened first (never
 * `keep`), and anything unaccounted for.
 */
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
	let size = indexed.reduce((n, e) => n + e.record.size, 0);
	let count = indexed.length;
	for (const e of indexed.filter((e) => !same(e.key, keep)).sort((x, y) => x.record.usedAt - y.record.usedAt)) {
		if (count <= LIMITS.lists && size <= LIMITS.size) break;
		drop.push(e.key);
		count--;
		size -= e.record.size;
	}
	if (!drop.length) return;
	const write = d.transaction([LISTS, INDEX], "readwrite");
	await Promise.all([
		...drop.flatMap((key) => [write.objectStore(LISTS).delete(key), write.objectStore(INDEX).delete(key)]),
		write.done,
	]);
}

function isQuotaError(err: unknown): boolean {
	return (
		err instanceof DOMException && (err.name === "QuotaExceededError" || err.name === "NS_ERROR_DOM_QUOTA_REACHED")
	);
}

async function clearLibraryCacheNow(): Promise<void> {
	const d = await db();
	const tx = d.transaction([LISTS, INDEX], "readwrite");
	await Promise.all([tx.objectStore(LISTS).clear(), tx.objectStore(INDEX).clear(), tx.done]);
}

/**
 * Forget every kept list (signing out, erasing this device's data), and New releases' kept
 * artists (`releases/db.ts`), which come from them.
 */
export function clearLibraryCache(): Promise<void> {
	owner = null;
	return serially(async () => {
		try {
			// Blocked by a connection the releases code has open: it closes when asked, and the deletion goes on.
			indexedDB.deleteDatabase("ss.releases");
			await clearLibraryCacheNow();
		} catch {
			// Storage unavailable: nothing was kept.
		}
	});
}

/** Test helper: the next use opens the database afresh, as a new page would. */
export async function closeLibraryCacheForTests(): Promise<void> {
	await queue;
	const open = dbPromise;
	dbPromise = null;
	owner = null;
	(await open?.catch(() => null))?.close();
}
