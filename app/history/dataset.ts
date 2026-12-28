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

export interface RawPlay {
	ts: number;
	ms: number;
	track: string;
	artist: string;
	album: string;
	uri: string | null;
	flags: number;
	platform: string | null;
	country: string | null;
	/** For a play whose time is only to the minute: how many just like it came before it in the same file. */
	repeat?: number;
	/** Artwork URL and track length, when the source has them. */
	image?: string | null;
	duration?: number | null;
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

const norm = (s: string) => s.trim().toLowerCase();
const UNKNOWN_ARTIST_KEY = norm(UNKNOWN_ARTIST);
const UNKNOWN_ALBUM_KEY = norm(UNKNOWN_ALBUM);

/**
 * Longest name kept for a track/artist/album, in UTF-8 bytes (guards against hostile or corrupt
 * imports). The desktop database cuts names to the same length: were more kept here, a long name
 * read back from it would be another song's, and its plays saved again.
 */
const MAX_NAME = 300;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** `s` cut to MAX_NAME bytes, between characters. */
function clip(s: string): string {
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

/** Plays outside this window are rejected as corrupt (Spotify launched in 2008). */
const MIN_TS = Date.UTC(2006, 0, 1);
const maxTs = () => Date.now() + 2 * 86_400_000;

/** Numeric (track, minute) key: much cheaper than string keys for 100k+ plays. */
const key = (track: number, minute: number) => track * 100_000_000 + minute;
const minuteOf = (ts: number) => Math.floor(ts / 60_000);

/**
 * Two "recently played" entries of one song closer than this are the same play: Spotify lists only
 * plays of 30 s or more, so a genuine repeat ends at least that long after the play before it.
 */
const SYNCED_REPEAT_MS = 30_000;

/** One song can't end more often than once a second: past that in three minutes, a file is making plays up. */
const MAX_ENDINGS = 180;

/** The longest a play can say it lasted when looking for its other copies (a corrupt one can say 49 days). */
const MAX_LENGTH = 86_400_000;

/**
 * References to plays by (track, minute) key. A song can end more than once in a minute (skipped,
 * then played again), so further ones are chained behind the first, without an array for each play.
 */
class PlayIndex {
	private readonly heads = new Map<number, number>();
	private readonly next = new Map<number, number>();

	add(k: number, ref: number): void {
		const head = this.heads.get(k);
		if (head !== undefined) this.next.set(ref, head);
		this.heads.set(k, ref);
	}

	/** The first play with this key; `after` gives the ones behind it. */
	at(k: number): number | undefined {
		return this.heads.get(k);
	}

	after(ref: number): number | undefined {
		return this.next.get(ref);
	}

	remove(k: number, ref: number): void {
		const next = this.next.get(ref);
		this.next.delete(ref);
		if (this.heads.get(k) === ref) {
			if (next === undefined) this.heads.delete(k);
			else this.heads.set(k, next);
			return;
		}
		for (let r = this.heads.get(k); r !== undefined; r = this.next.get(r)) {
			if (this.next.get(r) !== ref) continue;
			if (next === undefined) this.next.delete(r);
			else this.next.set(r, next);
			return;
		}
	}
}

/**
 * Merges new plays into a dataset without rebuilding it: existing plays stay in their sorted
 * typed arrays and new plays are merge-inserted, so adding 50 synced plays to a 300k-play
 * history is a single linear copy.
 *
 * De-duplication, which must never take a song played again for the play before it (a short song
 * on repeat, a skip and then the whole song):
 * - Plays from the extended history are the same play when the song and the second it ended are,
 *   unless one lasted under a second: a song skipped the moment it started again.
 * - Plays from Account data are when the song, the minute it ended and the time played are: the
 *   minute is all it says. A file that lists such a play twice means two (see `RawPlay.repeat`).
 * - A play from each is the same play when they end within a minute of each other.
 * - Synced ("recently played") plays only have a start/end timestamp and assumed length, so
 *   they match an exported play within the track's duration, but another synced play only within
 *   seconds (SYNCED_REPEAT_MS).
 * - An exported play that matches a synced one replaces it: exports have the real listening
 *   time, skips and device.
 * - Likewise an extended-history play replaces the same play from Account data, which only
 *   knows the song and the minute. Account data usually arrives weeks before the extended
 *   history, so it is often imported first.
 */
export class DatasetBuilder {
	private trackIndex = new Map<string, number>();
	/** Tracks by Spotify link: more than one when a song came under two names (see `sameSong`). */
	private linkIndex = new Map<string, number[]>();
	private artistIndex = new Map<string, number>();
	private albumIndex = new Map<string, number>();
	private platformIndex = new Map<string, number>();
	private countryIndex = new Map<string, number>();
	/** Keys of exported (accurate) plays -> reference (base index >= 0, added index as -(i+1)). */
	private exported = new PlayIndex();
	/** Keys of synced (estimated) plays -> reference (base index >= 0, added index as -(i+1)). */
	private estimated = new PlayIndex();
	private droppedBase = new Set<number>();
	private droppedAdded = new Set<number>();
	private readonly base: Dataset;
	private ts: number[] = [];
	private ms: number[] = [];
	private track: number[] = [];
	private flags: number[] = [];
	private platform: number[] = [];
	private country: number[] = [];
	readonly ds: Dataset;
	added = 0;
	duplicates = 0;
	/** Plays that took the place of a copy already stored. */
	replaced = 0;
	rejected = 0;
	podcastDuplicates = 0;
	private readonly podcasts: PodcastLog;
	private showIndex = new Map<string, number>();
	private podcastSeen = new Set<string>();
	private podcastsChanged = false;

	/**
	 * @param dedupeFrom only plays at or after this time are indexed for duplicate checks.
	 * Small incremental merges (recently played) pass a recent cut-off to stay cheap.
	 */
	constructor(base: Dataset, dedupeFrom = Number.NEGATIVE_INFINITY) {
		this.base = base;
		this.podcasts = { shows: [...(base.podcasts?.shows ?? [])], plays: [...(base.podcasts?.plays ?? [])] };
		this.ds = {
			...base,
			tracks: base.tracks.map((t) => ({ ...t })),
			artists: [...base.artists],
			albums: [...base.albums],
			platforms: [...base.platforms],
			countries: [...base.countries],
			sources: base.sources.map((x) => ({ ...x })),
			podcasts: this.podcasts,
		};
		this.podcasts.shows.forEach((s, i) => this.showIndex.set(`${s.k}\u0001${norm(s.n)}`, i));
		for (const [minute, , show] of this.podcasts.plays) this.podcastSeen.add(`${minute}|${show}`);
		// Clipped as new names are: a history saved by an earlier version may hold longer ones.
		this.ds.artists.forEach((a, i) => this.artistIndex.set(norm(clip(a)), i));
		this.ds.albums.forEach((a, i) => this.albumIndex.set(norm(clip(a)), i));
		this.ds.platforms.forEach((p, i) => this.platformIndex.set(p, i));
		this.ds.countries.forEach((c, i) => this.countryIndex.set(c, i));
		this.ds.tracks.forEach((t, i) => {
			this.trackIndex.set(songKey(t.n, this.ds.artists[t.a] ?? ""), i);
			if (t.u) this.link(t.u, i);
		});
		const from = lowerBound(base.ts, dedupeFrom);
		for (let i = from; i < base.ts.length; i++) {
			const k = key(base.track[i], minuteOf(base.ts[i]));
			if (base.flags[i] & FLAG.estimated) this.estimated.add(k, i);
			else this.exported.add(k, i);
		}
	}

	private intern(map: Map<string, number>, list: string[], value: string): number {
		const k = norm(value);
		let idx = map.get(k);
		if (idx === undefined) {
			idx = list.length;
			list.push(value.trim());
			map.set(k, idx);
		}
		return idx;
	}

	/** Like `intern`, for the byte-indexed tables: UNKNOWN when there is no value or no room. */
	private internSmall(map: Map<string, number>, list: string[], value: string | null): number {
		if (!value) return UNKNOWN;
		let idx = map.get(value);
		if (idx === undefined) {
			if (list.length >= UNKNOWN) return UNKNOWN;
			idx = list.length;
			list.push(value);
			map.set(value, idx);
		}
		return idx;
	}

	private link(uri: string, idx: number): void {
		const songs = this.linkIndex.get(uri);
		if (songs) songs.push(idx);
		else this.linkIndex.set(uri, [idx]);
	}

	private trackId(name: string, artist: string, album: string, uri: string | null, image: string | null, duration: number | null): number {
		const k = songKey(name, artist);
		let idx = this.trackIndex.get(k);
		if (idx === undefined) {
			idx = this.ds.tracks.length;
			this.ds.tracks.push({
				n: name.trim(),
				a: this.intern(this.artistIndex, this.ds.artists, artist.trim() || UNKNOWN_ARTIST),
				al: this.intern(this.albumIndex, this.ds.albums, album || UNKNOWN_ALBUM),
				u: uri,
			});
			this.trackIndex.set(k, idx);
			if (uri) this.link(uri, idx);
		} else {
			const known = this.ds.tracks[idx];
			if (uri && !known.u) {
				known.u = uri;
				this.link(uri, idx);
			}
			// Account data has no albums: a later export (or a synced play) that names it fills it in.
			if (this.ds.albums[known.al] === UNKNOWN_ALBUM && album && norm(album) !== UNKNOWN_ALBUM_KEY) {
				known.al = this.intern(this.albumIndex, this.ds.albums, album);
			}
		}
		const meta = this.ds.tracks[idx];
		if (image && meta.i !== image) meta.i = image;
		if (duration && !meta.d) meta.d = duration;
		return idx;
	}

	/** Returns true when the play was stored (new, or an upgrade of a synced or Account data play). */
	add(p: RawPlay): boolean {
		if (typeof p.track !== "string" || !p.track.trim() || !Number.isFinite(p.ts) || p.ts < MIN_TS || p.ts > maxTs()) {
			this.rejected++;
			return false;
		}
		const ms = Number.isFinite(p.ms) ? Math.max(0, Math.min(Math.round(p.ms), 0xffffffff)) : 0;
		const uri = typeof p.uri === "string" && p.uri.length <= 100 ? p.uri : null;
		const image = typeof p.image === "string" && /^https:\/\/[^\s"']{1,300}$/.test(p.image) ? p.image : null;
		const duration = typeof p.duration === "number" && Number.isFinite(p.duration) && p.duration > 0 && p.duration < 86_400_000 ? Math.round(p.duration) : null;
		const t = this.trackId(clip(p.track), clip(String(p.artist ?? "")), clip(String(p.album ?? "")), uri, image, duration);
		const songs = this.sameSong(t, uri);
		const minute = minuteOf(p.ts);
		const window = Math.ceil(Math.min(ms, MAX_LENGTH) / 60_000) + 2;
		const isEstimated = (p.flags & FLAG.estimated) !== 0;

		if (isEstimated) {
			if (this.within(this.exported, songs, minute, window) || this.syncedAt(songs, p.ts)) {
				this.duplicates++;
				return false;
			}
		} else {
			// A device is what an extended-history play has and an Account data play lacks.
			const detailed = Boolean(p.platform);
			/** The same play from Account data: one of this length before others, then the closest in time. */
			let copy: { k: number; ref: number; sameLength: boolean } | undefined;
			let compared = 0;
			let alike = 0;
			for (const d of [0, -1, 1]) {
				for (const song of songs) {
					const k = key(song, minute + d);
					for (let ref = this.exported.at(k); ref !== undefined; ref = this.exported.after(ref)) {
						const other = this.isDetailed(ref);
						const sameLength = this.msOf(ref) === ms;
						let same: boolean;
						if (detailed) same = other && this.tsOf(ref) === p.ts && (sameLength || Math.min(this.msOf(ref), ms) >= 1000);
						else same = other || (d === 0 && sameLength && ++alike > (p.repeat ?? 0));
						if (same || ++compared > MAX_ENDINGS) {
							// Counted twice up to 1.3.0 when the two were under different names: put right here.
							if (detailed && same) this.dropSynced(this.syncedAt(songs, p.ts));
							this.duplicates++;
							return false;
						}
						if (detailed && !other && (!copy || (sameLength && !copy.sameLength))) copy = { k, ref, sameLength };
					}
				}
			}
			// Already there from Account data: this copy has the rest, so it replaces that one.
			if (copy) {
				this.exported.remove(copy.k, copy.ref);
				this.drop(copy.ref);
				const account = this.ds.sources.find((x) => x.kind === "account" && x.plays > 0);
				if (account && copy.ref >= 0) account.plays -= 1;
			}
			// That one took its synced play's place when it came. One still there is this play's own only if
			// it ended with it: a later one may be the song played again after both exports were made.
			const synced = copy ? this.syncedAt(songs, p.ts) : this.within(this.estimated, songs, minute, window);
			this.dropSynced(synced);
			if (copy || synced) this.replaced++;
		}

		const index = this.ts.length;
		this.ts.push(p.ts);
		this.ms.push(ms);
		this.track.push(t);
		this.flags.push(p.flags & 0xff);
		this.platform.push(this.internSmall(this.platformIndex, this.ds.platforms, p.platform ? clip(String(p.platform)) : null));
		this.country.push(this.internSmall(this.countryIndex, this.ds.countries, p.country ? clip(String(p.country)) : null));
		(isEstimated ? this.estimated : this.exported).add(key(t, minute), -index - 1);
		this.added++;
		return true;
	}

	/**
	 * A track, and any others with its Spotify link. They are one song under two names: an export
	 * gives a compilation's songs the album's artist where the Web API gives their own, and artists
	 * and songs are renamed between one export and the next.
	 */
	private sameSong(t: number, uri: string | null): number[] {
		const link = uri ?? this.ds.tracks[t].u;
		const linked = link ? this.linkIndex.get(link) : undefined;
		if (!linked || (linked.length === 1 && linked[0] === t)) return [t];
		return linked.includes(t) ? linked : [t, ...linked];
	}

	/** The earliest play of `songs` in `index` that ended within `window` minutes of `minute`. */
	private within(index: PlayIndex, songs: number[], minute: number, window: number): { k: number; ref: number } | undefined {
		for (let d = -window; d <= window; d++) {
			for (const song of songs) {
				const k = key(song, minute + d);
				const ref = index.at(k);
				if (ref !== undefined) return { k, ref };
			}
		}
		return undefined;
	}

	/** The synced play of `songs` that ended at `ts`, give or take what two reports of one play can differ by. */
	private syncedAt(songs: number[], ts: number): { k: number; ref: number } | undefined {
		for (let d = -1; d <= 1; d++) {
			for (const song of songs) {
				const k = key(song, minuteOf(ts) + d);
				for (let ref = this.estimated.at(k); ref !== undefined; ref = this.estimated.after(ref)) {
					if (Math.abs(this.tsOf(ref) - ts) < SYNCED_REPEAT_MS) return { k, ref };
				}
			}
		}
		return undefined;
	}

	/** Leave out a play an exported one replaces (a base index >= 0, or an added one as -(i+1)). */
	private drop(ref: number): void {
		if (ref >= 0) this.droppedBase.add(ref);
		else this.droppedAdded.add(-ref - 1);
	}

	private dropSynced(play: { k: number; ref: number } | undefined): void {
		if (!play) return;
		this.estimated.remove(play.k, play.ref);
		this.drop(play.ref);
		const api = this.ds.sources.find((x) => x.kind === "api");
		if (api && play.ref >= 0) api.plays = Math.max(0, api.plays - 1);
	}

	private tsOf(ref: number): number {
		return ref >= 0 ? this.base.ts[ref] : this.ts[-ref - 1];
	}

	private msOf(ref: number): number {
		return ref >= 0 ? this.base.ms[ref] : this.ms[-ref - 1];
	}

	/** Whether a stored play came with device details (extended history) rather than from Account data. */
	private isDetailed(ref: number): boolean {
		return ref >= 0 ? this.base.platform[ref] !== UNKNOWN : this.platform[-ref - 1] !== UNKNOWN;
	}

	/**
	 * A podcast episode or audiobook chapter. With a time and show it is logged per show and
	 * de-duplicated (importing the same export twice changes nothing); without, only totals.
	 */
	addPodcast(ms: number, ts?: number, show?: string | null, kind: ShowKind = "podcast"): boolean {
		const played = Number.isFinite(ms) && ms > 0 ? Math.min(Math.round(ms), 86_400_000) : 0;
		if (ts !== undefined && Number.isFinite(ts) && ts >= MIN_TS && ts <= maxTs()) {
			const name = clip(String(show ?? "").trim()) || (kind === "audiobook" ? "Unknown audiobook" : "Unknown podcast");
			const k = `${kind}\u0001${norm(name)}`;
			let idx = this.showIndex.get(k);
			if (idx === undefined) {
				idx = this.podcasts.shows.length;
				this.podcasts.shows.push({ n: name, k: kind });
				this.showIndex.set(k, idx);
			}
			const minute = Math.floor(ts / 60_000);
			const seen = `${minute}|${idx}`;
			if (this.podcastSeen.has(seen)) {
				this.podcastDuplicates++;
				return false;
			}
			this.podcastSeen.add(seen);
			this.podcasts.plays.push([minute, played, idx]);
			this.podcastsChanged = true;
			return true;
		}
		this.ds.podcastMs += played;
		this.ds.podcastPlays += 1;
		return true;
	}

	addSource(source: SourceInfo): void {
		this.ds.sources.push(source);
	}

	/** Net plays added (new plays, excluding upgrades of plays already stored). */
	get netAdded(): number {
		return this.added - this.replaced;
	}

	finish(): Dataset {
		const base = this.base;
		// Once plays are logged per show the log is the whole story; without one, only totals exist.
		const log = this.podcasts;
		if (this.podcastsChanged) log.plays.sort((a, b) => a[0] - b[0]);
		if (log.plays.length) {
			this.ds.podcastMs = log.plays.reduce((n, p) => n + p[1], 0);
			this.ds.podcastPlays = log.plays.length;
		}
		if (!log.plays.length && !log.shows.length) delete this.ds.podcasts;
		const order: number[] = [];
		for (let j = 0; j < this.ts.length; j++) if (!this.droppedAdded.has(j)) order.push(j);
		order.sort((a, b) => this.ts[a] - this.ts[b]);
		const n = base.ts.length - this.droppedBase.size + order.length;
		const ds = this.ds;
		ds.ts = new Float64Array(n);
		ds.ms = new Uint32Array(n);
		ds.track = new Uint32Array(n);
		ds.flags = new Uint8Array(n);
		ds.platform = new Uint8Array(n);
		ds.country = new Uint8Array(n);
		let i = 0;
		let j = 0;
		let w = 0;
		const takeBase = () => {
			ds.ts[w] = base.ts[i];
			ds.ms[w] = base.ms[i];
			ds.track[w] = base.track[i];
			ds.flags[w] = base.flags[i];
			ds.platform[w] = base.platform[i];
			ds.country[w] = base.country[i];
			w++;
		};
		const takeAdded = (k: number) => {
			ds.ts[w] = this.ts[k];
			ds.ms[w] = this.ms[k];
			ds.track[w] = this.track[k];
			ds.flags[w] = this.flags[k];
			ds.platform[w] = this.platform[k];
			ds.country[w] = this.country[k];
			w++;
		};
		while (i < base.ts.length || j < order.length) {
			if (i < base.ts.length && this.droppedBase.has(i)) {
				i++;
				continue;
			}
			if (j >= order.length || (i < base.ts.length && base.ts[i] <= this.ts[order[j]])) {
				takeBase();
				i++;
			} else {
				takeAdded(order[j]);
				j++;
			}
		}
		ds.updatedAt = Date.now();
		return ds;
	}
}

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
