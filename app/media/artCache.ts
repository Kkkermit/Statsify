/** The pictures, names, genres and ids `art.ts` has looked up, kept in localStorage. */

interface TrackEntry {
	/** Links to the cover, small then large. Empty when there is none. */
	img: string[];
	artists: [id: string, name: string][];
	/** Album id. */
	album?: string;
	/** "" when Spotify has none. Entries older versions saved lack it. */
	name?: string;
	at: number;
}

interface ArtistEntry {
	img: string[];
	/** Entries older versions saved lack them. */
	genres?: string[];
	name?: string;
	at: number;
}

interface AlbumEntry {
	img: string[];
	/** "" when Spotify has none. */
	name: string;
	artists: [id: string, name: string][];
	at: number;
}

interface ArtCache {
	v: 1;
	tracks: Record<string, TrackEntry>;
	artists: Record<string, ArtistEntry>;
	/** Only those known by their own link. Older versions leave them out when they save. */
	albums: Record<string, AlbumEntry>;
	/** Artist ids by `nameKey`. */
	names: Record<string, string>;
}

const KEY = "ss.art";
/**
 * About a quarter of localStorage when full, which the sign-in and the settings share, and 12 ms to write
 * (measured in Chromium).
 */
const MAX_TRACKS = 2_500;
const MAX_ARTISTS = 1_500;
const MAX_ALBUMS = 500;
const MAX_NAMES = 4_000;

export const nameKey = (s: string) => s.trim().toLowerCase();

/** No prototype: on a plain object an artist called "constructor" would find Object's own members. */
const table = <T>(entries: [string, T][] = []): Record<string, T> => Object.assign(Object.create(null) as Record<string, T>, Object.fromEntries(entries));

export function emptyArt(): ArtCache {
	return { v: 1, tracks: table(), artists: table(), albums: table(), names: table() };
}

type Loose = Record<string, unknown>;
/** The first `max` fields of `value` that hold objects. */
const objectsIn = (value: unknown, max: number): [string, Loose][] =>
	value && typeof value === "object" && !Array.isArray(value)
		? Object.entries(value as Loose)
				.slice(0, max)
				.filter((e): e is [string, Loose] => Boolean(e[1]) && typeof e[1] === "object")
		: [];
const isText = (v: unknown, max = 1000): v is string => typeof v === "string" && v.length <= max;
const links = (v: unknown): string[] | null => (Array.isArray(v) && v.length <= 4 && v.every((u) => isText(u, 2000) && u.startsWith("https://")) ? (v as string[]) : null);
const artistPairs = (v: unknown): [string, string][] | null =>
	Array.isArray(v) ? v.filter((a): a is [string, string] => Array.isArray(a) && a.length === 2 && isText(a[0], 64) && isText(a[1])).slice(0, 20) : null;
const time = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** The well-formed entries of what storage holds. */
export function readArt(): ArtCache {
	let raw: Loose | null = null;
	try {
		raw = JSON.parse(localStorage.getItem(KEY) ?? "null") as Loose | null;
	} catch {
		// Unreadable: start again.
	}
	const cache = emptyArt();
	if (!raw || typeof raw !== "object" || raw.v !== 1) return cache;
	for (const [id, e] of objectsIn(raw.tracks, MAX_TRACKS * 2)) {
		const img = links(e.img);
		const at = time(e.at);
		const artists = artistPairs(e.artists);
		if (!img || at === null || !artists) continue;
		cache.tracks[id] = { img, artists, ...(isText(e.album, 64) ? { album: e.album } : {}), ...(isText(e.name) ? { name: e.name } : {}), at };
	}
	for (const [id, e] of objectsIn(raw.artists, MAX_ARTISTS * 2)) {
		const img = links(e.img);
		const at = time(e.at);
		if (!img || at === null) continue;
		const genres = Array.isArray(e.genres) ? e.genres.filter((g): g is string => isText(g, 60)).slice(0, 12) : undefined;
		cache.artists[id] = { img, ...(genres ? { genres } : {}), ...(isText(e.name) ? { name: e.name } : {}), at };
	}
	for (const [id, e] of objectsIn(raw.albums, MAX_ALBUMS * 2)) {
		const img = links(e.img);
		const at = time(e.at);
		const artists = artistPairs(e.artists);
		if (img && at !== null && artists && isText(e.name)) cache.albums[id] = { img, name: e.name, artists, at };
	}
	if (raw.names && typeof raw.names === "object") {
		for (const [name, id] of Object.entries(raw.names as Loose).slice(0, MAX_NAMES * 2)) if (isText(id, 64)) cache.names[name] = id;
	}
	return cache;
}

function trim<T extends { at: number }>(record: Record<string, T>, max: number): Record<string, T> {
	const keys = Object.keys(record);
	if (keys.length <= max) return record;
	const keep = keys.sort((a, b) => record[b].at - record[a].at).slice(0, Math.floor(max * 0.8));
	return table(keep.map((k) => [k, record[k]]));
}

/** Drops the oldest entries past the limits. */
export function writeArt(cache: ArtCache): void {
	cache.tracks = trim(cache.tracks, MAX_TRACKS);
	cache.artists = trim(cache.artists, MAX_ARTISTS);
	cache.albums = trim(cache.albums, MAX_ALBUMS);
	const names = Object.entries(cache.names);
	if (names.length > MAX_NAMES) cache.names = table(names.slice(-MAX_NAMES));
	try {
		localStorage.setItem(KEY, JSON.stringify(cache));
	} catch {
		// Storage full: the pictures are fetched again next time.
	}
}

export function deleteArt(): void {
	try {
		localStorage.removeItem(KEY);
	} catch {
		// Storage blocked: nothing was kept.
	}
}
