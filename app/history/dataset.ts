/**
 * Listening history, stored column-wise for low memory use.
 *
 * A heavy listener's lifetime export can hold 200k+ plays: ~40 MB of heap as objects, ~4 MB as
 * typed arrays plus interned string tables, and full-history analytics become tight loops over
 * contiguous memory. Plays are kept sorted by `ts` so date ranges are a binary search away.
 */

export const FLAG = {
	skipped: 1,
	shuffle: 2,
	offline: 4,
	incognito: 8,
	/** Play came from the Web API (recently played): ms played is the track length, an estimate. */
	estimated: 16,
	/** Track played to the end. */
	completed: 32,
} as const;

/** Platform/country index meaning "not known" (those tables hold at most 255 names). */
export const UNKNOWN = 255;

/** Stored when a play doesn't say who or what it was (account-data exports have no albums). */
export const UNKNOWN_ARTIST = "Unknown artist";
export const UNKNOWN_ALBUM = "Unknown album";

export interface TrackMeta {
	/** name */
	n: string;
	/** artist index */
	a: number;
	/** album index */
	al: number;
	/** spotify:track: URI when known */
	u: string | null;
	/** Album artwork URL, when known (plays recorded from the Web API carry it). */
	i?: string;
	/** Track length in ms, when known. */
	d?: number;
}

export type SourceKind = "extended" | "account" | "api" | "demo";

export interface SourceInfo {
	kind: SourceKind;
	label: string;
	plays: number;
	importedAt: number;
}

export type ShowKind = "podcast" | "audiobook";

/**
 * Podcast and audiobook listening, kept apart from music so it never skews music stats.
 * Each play is [ended at (epoch minute), ms played, show index], sorted by time.
 */
export interface PodcastLog {
	shows: { n: string; k: ShowKind }[];
	plays: [number, number, number][];
}

export interface Dataset {
	version: 1;
	owner: string;
	tracks: TrackMeta[];
	artists: string[];
	albums: string[];
	platforms: string[];
	countries: string[];
	/** Epoch ms when the play ended. Sorted ascending. */
	ts: Float64Array;
	ms: Uint32Array;
	track: Uint32Array;
	flags: Uint8Array;
	platform: Uint8Array;
	country: Uint8Array;
	sources: SourceInfo[];
	podcastMs: number;
	podcastPlays: number;
	/** Per-show podcast and audiobook plays; absent from histories that only kept the totals. */
	podcasts?: PodcastLog;
	updatedAt: number;
}

/**
 * True once a Spotify data export (or the demo's sample history) is in the dataset. Plays the app
 * saved from "recently played" alone don't count: they only reach back to the first sign-in.
 */
export function hasImportedHistory(ds: Pick<Dataset, "sources"> | null | undefined): boolean {
	return Boolean(ds?.sources.some((s) => s.kind !== "api"));
}

/** True when there is anything to show: songs, or podcasts and audiobooks (which some people only play). */
export function hasListening(ds: Pick<Dataset, "ts" | "podcasts" | "podcastPlays"> | null | undefined): boolean {
	return Boolean(ds && (ds.ts.length || ds.podcasts?.plays.length || ds.podcastPlays));
}

export function emptyDataset(owner: string): Dataset {
	return {
		version: 1,
		owner,
		tracks: [],
		artists: [],
		albums: [],
		platforms: [],
		countries: [],
		ts: new Float64Array(0),
		ms: new Uint32Array(0),
		track: new Uint32Array(0),
		flags: new Uint8Array(0),
		platform: new Uint8Array(0),
		country: new Uint8Array(0),
		sources: [],
		podcastMs: 0,
		podcastPlays: 0,
		updatedAt: Date.now(),
	};
}

export const norm = (s: string) => s.trim().toLowerCase();
const UNKNOWN_ARTIST_KEY = norm(UNKNOWN_ARTIST);

/**
 * Longest name kept for a track/artist/album, in UTF-8 bytes (guards against hostile or corrupt
 * imports). The desktop database cuts names to the same length: were more kept here, a long name
 * read back from it would be another song's, and its plays saved again.
 */
const MAX_NAME = 300;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** `s` cut to MAX_NAME bytes, between characters. */
export function clip(s: string): string {
	// A UTF-16 unit takes at most three bytes.
	if (s.length * 3 <= MAX_NAME) return s;
	const bytes = encoder.encode(s.slice(0, MAX_NAME));
	if (bytes.length <= MAX_NAME) return s.slice(0, MAX_NAME);
	let end = MAX_NAME;
	while ((bytes[end] & 0xc0) === 0x80) end--;
	return decoder.decode(bytes.subarray(0, end));
}

/** What a song is known by. Clipped as names are kept, and an artist without a name is the unknown one. */
export const songKey = (name: string, artist: string) => `${norm(clip(name))}\u0001${norm(clip(artist)) || UNKNOWN_ARTIST_KEY}`;

/** True if a stored dataset has the shape this version expects (guards against old/corrupt data). */
export function isValidDataset(value: unknown): value is Dataset {
	const d = value as Dataset | null;
	if (!d || typeof d !== "object" || d.version !== 1 || typeof d.owner !== "string") return false;
	// Tag checks instead of instanceof: storage can hand back typed arrays from another realm.
	const is = (v: unknown, tag: string) => Object.prototype.toString.call(v) === `[object ${tag}]`;
	if (!is(d.ts, "Float64Array") || !is(d.ms, "Uint32Array") || !is(d.track, "Uint32Array")) return false;
	if (!is(d.flags, "Uint8Array") || !is(d.platform, "Uint8Array") || !is(d.country, "Uint8Array")) return false;
	const n = d.ts.length;
	if (d.ms.length !== n || d.track.length !== n || d.flags.length !== n || d.platform.length !== n || d.country.length !== n) return false;
	if (!Array.isArray(d.tracks) || !Array.isArray(d.artists) || !Array.isArray(d.albums) || !Array.isArray(d.sources)) return false;
	if (!Array.isArray(d.platforms) || !Array.isArray(d.countries)) return false;
	for (let i = 0; i < n; i++) if (d.track[i] >= d.tracks.length) return false;
	for (const t of d.tracks) {
		if (!t || typeof t.n !== "string" || !(t.a < d.artists.length) || !(t.al < d.albums.length)) return false;
		if (t.i !== undefined && typeof t.i !== "string") return false;
		if (t.d !== undefined && typeof t.d !== "number") return false;
	}
	return true;
}

/** Check a stored podcast log, keeping only well-formed plays. Null when there's nothing usable. */
export function sanitizePodcasts(raw: unknown): PodcastLog | null {
	const r = raw as Partial<PodcastLog> | null;
	if (!r || !Array.isArray(r.shows) || !Array.isArray(r.plays)) return null;
	const shows = r.shows
		.slice(0, 50_000)
		.map((x) => ({ n: typeof x?.n === "string" ? x.n.slice(0, MAX_NAME) : "Unknown podcast", k: (x?.k === "audiobook" ? "audiobook" : "podcast") as ShowKind }));
	const plays: PodcastLog["plays"] = [];
	for (const p of r.plays.slice(0, 2_000_000)) {
		if (Array.isArray(p) && p.length === 3 && p.every((v) => typeof v === "number" && Number.isFinite(v)) && p[2] >= 0 && p[2] < shows.length && p[1] >= 0) {
			plays.push([Math.floor(p[0]), Math.min(Math.round(p[1]), 86_400_000), p[2]]);
		}
	}
	plays.sort((a, b) => a[0] - b[0]);
	return shows.length || plays.length ? { shows, plays } : null;
}

/** Index of the first play with ts >= t (binary search; plays are sorted). */
export function lowerBound(ts: Float64Array, t: number): number {
	let lo = 0;
	let hi = ts.length;
	while (lo < hi) {
		const mid = (lo + hi) >>> 1;
		if (ts[mid] < t) lo = mid + 1;
		else hi = mid;
	}
	return lo;
}

export function rangeIndices(ds: Dataset, from?: number, to?: number): [number, number] {
	const start = from === undefined ? 0 : lowerBound(ds.ts, from);
	const end = to === undefined ? ds.ts.length : lowerBound(ds.ts, to);
	return [start, end];
}
