import {
	clip,
	FLAG,
	lowerBound,
	norm,
	PODCAST_CAPS,
	songKey,
	UNKNOWN,
	UNKNOWN_ALBUM,
	UNKNOWN_ARTIST,
	type Dataset,
	type PodcastLog,
	type ShowKind,
	type SourceInfo,
	type TrackMeta,
} from "./dataset";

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

const UNKNOWN_ALBUM_KEY = norm(UNKNOWN_ALBUM);

/** Plays before Spotify existed, or in the future, are rejected as corrupt. */
const MIN_TS = Date.UTC(2006, 0, 1);
const maxTs = () => Date.now() + 2 * 86_400_000;

/** A number: string keys are much slower for this many plays. */
const key = (track: number, minute: number) => track * 100_000_000 + minute;
const minuteOf = (ts: number) => Math.floor(ts / 60_000);

/** "Recently played" lists only plays of 30 s or more: two of one song that end closer together are one play. */
const SYNCED_REPEAT_MS = 30_000;

/** More plays of one song than can end in three minutes, a second apart: the file is making them up. */
const MAX_ENDINGS = 180;

/** More names than one song goes by: the file is making them up. */
const MAX_NAMES = 20;

/** The longest a play is taken to have lasted when looking for its other copies: a corrupt one can say 49 days. */
const MAX_LENGTH = 86_400_000;

/**
 * References to plays (see `DatasetBuilder.exported`) by track and minute. Several plays of a song can
 * end in one minute: they are chained behind the first, without an array for each play.
 */
class PlayIndex {
	private readonly heads = new Map<number, number>();
	private readonly next = new Map<number, number>();
	private readonly tracks = new Set<number>();

	add(track: number, minute: number, ref: number): void {
		const k = key(track, minute);
		this.tracks.add(track);
		const head = this.heads.get(k);
		if (head !== undefined) this.next.set(ref, head);
		this.heads.set(k, ref);
	}

	/** Whether any play of a track was ever added. */
	has(track: number): boolean {
		return this.tracks.has(track);
	}

	/** The first play with this key: `after` gives the others. */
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
 * Merges plays into a copy of a dataset, leaving out the ones it has. A song played again must never
 * be taken for the play before it (a short song on repeat, a skip and then the whole song), so two
 * plays of one song are the same when:
 * - both are from the extended history and ended in the same second, unless one lasted under a
 *   second: a song skipped the moment it started again;
 * - both are from Account data, which only has the minute, and ended in the same one after playing
 *   as long. A file that lists such a play twice means two (`RawPlay.repeat`);
 * - one is from each, and they ended within a minute of each other;
 * - one is synced ("recently played" has a time and no more) and the exported one ended within the
 *   song's length of it, or the other synced one within SYNCED_REPEAT_MS.
 * The copy that says more replaces the other: an exported play the synced one, an extended-history
 * play the one from Account data, which people often import weeks earlier.
 */
export class DatasetBuilder {
	private trackIndex = new Map<string, number>();
	/** Several tracks have one link when a song came under two names (see `sameSong`). */
	private linkIndex = new Map<string, number[]>();
	/** The songs with a play from the extended history, which says which release was played. */
	private released = new Set<number>();
	private artistIndex = new Map<string, number>();
	private albumIndex = new Map<string, number>();
	private platformIndex = new Map<string, number>();
	private countryIndex = new Map<string, number>();
	/** References: the index of a play in `base`, or `-(i + 1)` for the added play `i`. */
	private exported = new PlayIndex();
	/** The synced plays. */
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
	/** Songs given a link or an album by `fillIn`. */
	filledIn = 0;
	private readonly podcasts: PodcastLog;
	private showIndex = new Map<string, number>();
	private podcastSeen = new Set<string>();
	private podcastsChanged = false;

	/** Only plays from `dedupeFrom` on are checked for duplicates, which keeps a small merge of new plays cheap. */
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
		// Clipped as new names are: a history an older version saved can hold longer ones.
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
			const index = base.flags[i] & FLAG.estimated ? this.estimated : this.exported;
			index.add(base.track[i], minuteOf(base.ts[i]), i);
			if (base.platform[i] !== UNKNOWN) this.released.add(base.track[i]);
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

	/** For the tables indexed by a byte: UNKNOWN without a value, or without room for it. */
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
		if (songs && songs.length < MAX_NAMES) songs.push(idx);
		else if (!songs) this.linkIndex.set(uri, [idx]);
	}

	private trackId(name: string, artist: string, album: string, uri: string | null, image: string | null, duration: number | null, detailed: boolean): number {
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
			// Until then its link and album may be those of another release, saved in the library (`fillIn`). One
			// with a picture was synced, and has its own.
			const guessed = detailed && !known.i && !this.released.has(idx);
			if (uri && uri !== known.u && (guessed || !known.u)) {
				known.u = uri;
				this.link(uri, idx);
			}
			this.nameAlbum(known, album, guessed);
		}
		if (detailed) this.released.add(idx);
		const meta = this.ds.tracks[idx];
		if (image && meta.i !== image) meta.i = image;
		if (duration && !meta.d) meta.d = duration;
		return idx;
	}

	/** Account data has no albums: whatever names one later fills it in. False if the song keeps the one it has. */
	private nameAlbum(known: TrackMeta, album: string, guessed = false): boolean {
		if ((!guessed && this.ds.albums[known.al] !== UNKNOWN_ALBUM) || !album || norm(album) === UNKNOWN_ALBUM_KEY) return false;
		known.al = this.intern(this.albumIndex, this.ds.albums, album);
		return true;
	}

	/**
	 * Gives played songs the link and the album that `songs`, from the same export's library and
	 * playlists, have for them: Account data's plays have neither, so no cover could be found.
	 */
	fillIn(songs: Iterable<{ name: string; artist: string; album: string | null; uri: string | null }>): void {
		for (const s of songs) {
			const idx = this.trackIndex.get(songKey(s.name, s.artist));
			const known = idx === undefined ? undefined : this.ds.tracks[idx];
			if (idx === undefined || !known) continue;
			const link = s.uri?.startsWith("spotify:track:") ? s.uri : null;
			// The link and the album of one release, never of two.
			if (link && known.u && link !== known.u) continue;
			const linked = link !== null && !known.u;
			if (linked) {
				known.u = link;
				this.link(link, idx);
			}
			if (this.nameAlbum(known, clip(s.album ?? "")) || linked) this.filledIn++;
		}
	}

	/** False when the play is one the history has, or is corrupt. */
	add(p: RawPlay): boolean {
		if (typeof p.track !== "string" || !p.track.trim() || !Number.isFinite(p.ts) || p.ts < MIN_TS || p.ts > maxTs()) {
			this.rejected++;
			return false;
		}
		const ms = Number.isFinite(p.ms) ? Math.max(0, Math.min(Math.round(p.ms), 0xffffffff)) : 0;
		const uri = typeof p.uri === "string" && p.uri.length <= 100 ? p.uri : null;
		const image = typeof p.image === "string" && /^https:\/\/[^\s"']{1,300}$/.test(p.image) ? p.image : null;
		const duration = typeof p.duration === "number" && Number.isFinite(p.duration) && p.duration > 0 && p.duration < 86_400_000 ? Math.round(p.duration) : null;
		// Only the extended history gives a device.
		const detailed = Boolean(p.platform);
		const t = this.trackId(clip(p.track), clip(String(p.artist ?? "")), clip(String(p.album ?? "")), uri, image, duration, detailed);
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
			/** The same play from Account data: one that lasted as long before others, then the closest in time. */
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
							// Versions up to 1.3.0 kept both when a song came under two names: the synced one goes.
							if (detailed && same) this.dropSynced(this.syncedAt(songs, p.ts));
							this.duplicates++;
							return false;
						}
						if (detailed && !other && (!copy || (sameLength && !copy.sameLength))) copy = { k, ref, sameLength };
					}
				}
			}
			if (copy) {
				this.exported.remove(copy.k, copy.ref);
				this.drop(copy.ref);
				const account = this.ds.sources.find((x) => x.kind === "account" && x.plays > 0);
				if (account && copy.ref >= 0) account.plays -= 1;
			}
			// A copy already took the synced play's place. One still there is this same play only if it ended
			// with it: otherwise it's the song played again after both exports were made.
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
		(isEstimated ? this.estimated : this.exported).add(t, minute, -index - 1);
		this.added++;
		return true;
	}

	/**
	 * A track and any others with its Spotify link, which are one song under two names: exports give a
	 * compilation's songs the album's artist, the Web API their own, and artists and songs get renamed.
	 */
	private sameSong(t: number, uri: string | null): number[] {
		const link = uri ?? this.ds.tracks[t].u;
		const linked = link ? this.linkIndex.get(link) : undefined;
		if (!linked || (linked.length === 1 && linked[0] === t)) return [t];
		return linked.includes(t) ? linked : [t, ...linked];
	}

	/** The earliest play of `songs` in `index` that ended within `window` minutes of `minute`. */
	private within(index: PlayIndex, songs: number[], minute: number, window: number): { k: number; ref: number } | undefined {
		const known = songs.filter((song) => index.has(song));
		if (!known.length) return undefined;
		for (let d = -window; d <= window; d++) {
			for (const song of known) {
				const k = key(song, minute + d);
				const ref = index.at(k);
				if (ref !== undefined) return { k, ref };
			}
		}
		return undefined;
	}

	/** The synced play of `songs` that ended at `ts`, within SYNCED_REPEAT_MS. */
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

	/** Whether a stored play is from the extended history, not Account data. */
	private isDetailed(ref: number): boolean {
		return ref >= 0 ? this.base.platform[ref] !== UNKNOWN : this.platform[-ref - 1] !== UNKNOWN;
	}

	/** A podcast episode or audiobook chapter. Without a time it only counts in the totals. */
	addPodcast(ms: number, ts?: number, show?: string | null, kind: ShowKind = "podcast"): boolean {
		const played = Number.isFinite(ms) && ms > 0 ? Math.min(Math.round(ms), 86_400_000) : 0;
		if (ts !== undefined && Number.isFinite(ts) && ts >= MIN_TS && ts <= maxTs()) {
			const name = clip(String(show ?? "").trim()) || (kind === "audiobook" ? "Unknown audiobook" : "Unknown podcast");
			const k = `${kind}\u0001${norm(name)}`;
			let idx = this.showIndex.get(k);
			const { shows, plays } = this.podcasts;
			if (plays.length >= PODCAST_CAPS.plays || (idx === undefined && shows.length >= PODCAST_CAPS.shows)) {
				this.rejected++;
				return false;
			}
			if (idx === undefined) {
				idx = shows.length;
				shows.push({ n: name, k: kind });
				this.showIndex.set(k, idx);
			}
			const minute = Math.floor(ts / 60_000);
			const seen = `${minute}|${idx}`;
			if (this.podcastSeen.has(seen)) {
				this.podcastDuplicates++;
				return false;
			}
			this.podcastSeen.add(seen);
			plays.push([minute, played, idx]);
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

	/** New plays, without those that replaced a copy. */
	get netAdded(): number {
		return this.added - this.replaced;
	}

	finish(): Dataset {
		const base = this.base;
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
