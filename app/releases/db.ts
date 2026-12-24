/**
 * What New releases keeps between visits: each artist's releases and when they were checked, the
 * artists of the playlists read for it, the ranked list of artists and the scan's own state (the
 * requests it sent in the last day, a pause Spotify asked for). IndexedDB `ss.releases`, one
 * account at a time: opening it for another account empties it first, and it is deleted with the
 * library cache (`clearLibraryCache`: a sign-in ending, Erase, Clear cache). The demo keeps
 * everything in memory.
 *
 * Best-effort like the library cache: everything read is checked (anything malformed is left
 * out), and a write that fails is only work done again next time.
 */
import { openDB, type IDBPDatabase } from "idb";
import { isItemId } from "../settings/layout";
import { currentSession } from "../spotify/auth";
import type { Artist, ArtistRef, Playlist, SpotifyImage } from "../spotify/types";
import type { ArtistCount, RankedArtist } from "./artists";
import type { Release } from "./releases";

export const DB_NAME = "ss.releases";
const ARTISTS = "artists";
const PLAYLISTS = "playlists";
const META = "meta";

export interface ArtistRecord {
	id: string;
	name: string;
	checkedAt: number;
	releases: Release[];
	/** How many albums and singles the artist had then, when Spotify said: the same number means nothing new. */
	total?: number | null;
}

export interface PlaylistRecord {
	id: string;
	/** The playlist's snapshot when it was read: a new one means it changed. */
	snapshot: string | null;
	readAt: number;
	artists: ArtistCount[];
}

export interface ScanStatus {
	/** When the last check started, across the scans it took: artists checked since then are done. */
	startedAt: number | null;
	/** When a check last got through every artist it could; before `startedAt`, that one was cut short. */
	finishedAt: number | null;
	/** Spotify asked to slow down: nothing is sent before then. */
	pausedUntil: number;
	/** When a check cut short carries on by itself. */
	resumeAt: number;
	/** The breaks it has taken so far. */
	breaks: number;
	/** The time between requests, as a multiple of the usual: Spotify's refusals stretch it. */
	slowdown: number;
	/** The last "Check now". */
	checkNowAt: number | null;
	/** Artists the last scan couldn't check. */
	failed: string[];
}

export interface Meta {
	/** Start times of the requests sent in the last 24 hours, oldest first. */
	requests: number[];
	ranked: { at: number; artists: RankedArtist[] };
	status: ScanStatus;
}

export interface Kept {
	artists: ArtistRecord[];
	playlists: PlaylistRecord[];
	meta: Partial<Meta>;
	/** The lists read for the check started at `check`, which needn't ask again after a break. In memory only. */
	lists?: {
		check: number;
		followed: Pick<Artist, "id" | "name">[];
		top: Pick<Artist, "id" | "name">[];
		mine: Playlist[] | null;
	};
}

export interface ReleasesDb {
	read(): Promise<Kept>;
	putArtist(record: ArtistRecord): Promise<void>;
	/** Keep these playlists' artists, and drop the playlists in `drop`. */
	putPlaylists(records: PlaylistRecord[], drop: string[]): Promise<void>;
	putMeta<K extends keyof Meta>(key: K, value: Meta[K]): Promise<void>;
}

const isText = (v: unknown, max = 1000): v is string => typeof v === "string" && v.length <= max;
const isTime = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const DATE = /^\d{4}-\d{2}(-\d{2})?$/;

/** Artwork is on Spotify's https CDNs, or drawn in place (the demo's). */
const isImage = (v: unknown): v is SpotifyImage => {
	const i = v as Partial<SpotifyImage> | null;
	return Boolean(
		i &&
		isText(i.url, 100_000) &&
		/^(https:\/\/|data:image\/)/.test(i.url) &&
		(i.width === null || isCount(i.width)) &&
		(i.height === null || isCount(i.height)),
	);
};
const isArtistRef = (v: unknown): v is ArtistRef => {
	const a = v as Partial<ArtistRef> | null;
	return Boolean(a && isText(a.id, 64) && isText(a.name, 300) && isText(a.uri, 200));
};

function isRelease(v: unknown): v is Release {
	const r = v as Partial<Release> | null;
	return Boolean(
		r &&
		isItemId(r.id) &&
		isText(r.name, 300) &&
		isText(r.uri, 200) &&
		(r.kind === "album" || r.kind === "single") &&
		isText(r.date, 10) &&
		DATE.test(r.date) &&
		isTime(r.day) &&
		Array.isArray(r.images) &&
		r.images.length <= 4 &&
		r.images.every(isImage) &&
		Array.isArray(r.artists) &&
		r.artists.length <= 50 &&
		r.artists.every(isArtistRef) &&
		(r.tracks === null || isCount(r.tracks)) &&
		isTime(r.foundAt),
	);
}

function artistRecord(v: unknown): ArtistRecord | null {
	const r = v as Partial<ArtistRecord> | null;
	if (!r || !isItemId(r.id) || !isText(r.name, 300) || !isTime(r.checkedAt) || !Array.isArray(r.releases)) return null;
	return {
		id: r.id,
		name: r.name,
		checkedAt: r.checkedAt,
		releases: r.releases.filter(isRelease).slice(0, 50),
		...(isCount(r.total) ? { total: r.total } : {}),
	};
}

const isArtistCount = (v: unknown): v is ArtistCount =>
	Array.isArray(v) && v.length === 3 && isItemId(v[0]) && isText(v[1], 300) && isCount(v[2]);

function playlistRecord(v: unknown): PlaylistRecord | null {
	const r = v as Partial<PlaylistRecord> | null;
	if (
		!r ||
		!isItemId(r.id) ||
		!(r.snapshot === null || isText(r.snapshot, 200)) ||
		!isTime(r.readAt) ||
		!Array.isArray(r.artists)
	)
		return null;
	return { id: r.id, snapshot: r.snapshot, readAt: r.readAt, artists: r.artists.filter(isArtistCount).slice(0, 1000) };
}

/** The scan's kept state, field by field: what doesn't check out is as if never kept. */
export function sanitizeMeta(raw: Partial<Record<keyof Meta, unknown>>): Partial<Meta> {
	const meta: Partial<Meta> = {};
	if (Array.isArray(raw.requests))
		meta.requests = raw.requests
			.filter(isTime)
			.slice(-2000)
			.sort((a, b) => a - b);
	const ranked = raw.ranked as Partial<Meta["ranked"]> | undefined;
	if (ranked && isTime(ranked.at) && Array.isArray(ranked.artists)) {
		const artists = ranked.artists
			.filter((a): a is RankedArtist => Boolean(a && isItemId(a.id) && isText(a.name, 300) && isTime(a.score)))
			.slice(0, 500);
		meta.ranked = { at: ranked.at, artists };
	}
	const status = raw.status as Partial<ScanStatus> | undefined;
	if (status && typeof status === "object") {
		meta.status = {
			startedAt: isTime(status.startedAt) ? status.startedAt : null,
			finishedAt: isTime(status.finishedAt) ? status.finishedAt : null,
			pausedUntil: isTime(status.pausedUntil) ? status.pausedUntil : 0,
			resumeAt: isTime(status.resumeAt) ? status.resumeAt : 0,
			breaks: isCount(status.breaks) ? status.breaks : 0,
			slowdown: isTime(status.slowdown) ? Math.min(Math.max(status.slowdown, 1), 8) : 1,
			checkNowAt: isTime(status.checkNowAt) ? status.checkNowAt : null,
			failed: Array.isArray(status.failed) ? status.failed.filter(isItemId).slice(0, 500) : [],
		};
	}
	return meta;
}

let dbPromise: Promise<IDBPDatabase> | null = null;

function open(): Promise<IDBPDatabase> {
	dbPromise ??= openDB(DB_NAME, 1, {
		upgrade(d) {
			for (const store of [ARTISTS, PLAYLISTS, META])
				if (!d.objectStoreNames.contains(store)) d.createObjectStore(store);
		},
		// Deleting the database (a sign-in ending, in this tab or another) waits for this connection.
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

const META_KEYS: (keyof Meta)[] = ["requests", "ranked", "status"];

/** The stores in IndexedDB, written only while `session` lasts: an old scan must not bring them back. */
async function idbStore(account: string, session: number): Promise<ReleasesDb> {
	const d = await open();
	if ((await d.get(META, "account")) !== account && currentSession() === session) {
		const tx = d.transaction([ARTISTS, PLAYLISTS, META], "readwrite");
		await Promise.all([
			tx.objectStore(ARTISTS).clear(),
			tx.objectStore(PLAYLISTS).clear(),
			tx.objectStore(META).clear(),
			tx.done,
		]);
		await d.put(META, account, "account");
	}
	const write = async (run: (d: IDBPDatabase) => Promise<unknown>) => {
		if (currentSession() !== session) return;
		try {
			await run(await open());
		} catch {
			// Out of space or storage gone: the next scan does this work again.
		}
	};
	return {
		async read() {
			const tx = (await open()).transaction([ARTISTS, PLAYLISTS, META]);
			const [artists, playlists, ...meta] = await Promise.all([
				tx.objectStore(ARTISTS).getAll() as Promise<unknown[]>,
				tx.objectStore(PLAYLISTS).getAll() as Promise<unknown[]>,
				...META_KEYS.map((key) => tx.objectStore(META).get(key) as Promise<unknown>),
			]);
			await tx.done;
			return {
				artists: artists.map(artistRecord).filter((r): r is ArtistRecord => r !== null),
				playlists: playlists.map(playlistRecord).filter((r): r is PlaylistRecord => r !== null),
				meta: sanitizeMeta(Object.fromEntries(META_KEYS.map((key, i) => [key, meta[i]]))),
			};
		},
		putArtist: (record) => write((d) => d.put(ARTISTS, record, record.id)),
		putPlaylists: (records, drop) =>
			write(async (d) => {
				const tx = d.transaction(PLAYLISTS, "readwrite");
				await Promise.all([
					...records.map((r) => tx.store.put(r, r.id)),
					...drop.map((id) => tx.store.delete(id)),
					tx.done,
				]);
			}),
		putMeta: (key, value) => write((d) => d.put(META, value, key)),
	};
}

/** The demo's: nothing of it goes into storage. */
function memoryStore(): ReleasesDb {
	const artists = new Map<string, ArtistRecord>();
	const playlists = new Map<string, PlaylistRecord>();
	const meta: Partial<Meta> = {};
	return {
		read: async () => ({ artists: [...artists.values()], playlists: [...playlists.values()], meta: { ...meta } }),
		putArtist: async (record) => void artists.set(record.id, record),
		putPlaylists: async (records, drop) => {
			for (const r of records) playlists.set(r.id, r);
			for (const id of drop) playlists.delete(id);
		},
		putMeta: async (key, value) => void (meta[key] = value),
	};
}

/**
 * The kept releases of `account` ("demo" or "user:<id>"), for `session`. Storage that can't be
 * opened works as the demo's does, for this session only.
 */
export async function openReleasesDb(account: string, session: number): Promise<ReleasesDb> {
	if (account === "demo") return memoryStore();
	try {
		return await idbStore(account, session);
	} catch {
		return memoryStore();
	}
}

/** Test helper: the next use opens the database afresh, as a new page would. */
export async function closeReleasesDbForTests(): Promise<void> {
	const d = dbPromise;
	dbPromise = null;
	(await d?.catch(() => null))?.close();
}
