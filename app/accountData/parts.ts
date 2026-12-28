/** Checks, limits and merging for the kept parts of an export. Storage and the import worker's answers may hold anything. */
import {
	PART_IDS,
	type AccountData,
	type DatedText,
	type PartId,
	type Parts,
	type RecapEntry,
	type SavedItem,
	type SavedSong,
} from "./types";

/** Most entries kept of each kind, and the longest texts: far past any real account, short of what would slow the app. */
export const CAPS = {
	items: 50_000,
	playlists: 5_000,
	playlistSongs: 300_000,
	searches: 50_000,
	short: 300,
	long: 4_000,
	top: 100,
};

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});

/** Trimmed, and cut to `max` between characters (half of an emoji is no text to store). */
export function text(v: unknown, max: number = CAPS.short): string | null {
	const s = typeof v === "string" ? v.trim() : "";
	if (s.length <= max) return s || null;
	return s
		.slice(0, max)
		.replace(/[\uD800-\uDBFF]$/, "")
		.trimEnd();
}
/** A count or a length of time: whole, never negative. */
export function count(v: unknown): number | null {
	return typeof v === "number" && Number.isFinite(v) && v >= 0
		? Math.min(Math.round(v), Number.MAX_SAFE_INTEGER)
		: null;
}
/** Epoch ms between Spotify's launch (2006) and 2100. */
export function time(v: unknown): number | null {
	const at = typeof v === "number" ? Math.round(v) : 0;
	return at >= 1_136_073_600_000 && at < 4_102_444_800_000 ? at : null;
}
const SPOTIFY_URI =
	/^spotify:(track|album|artist|show|episode|playlist|audiobook|chapter|user):[A-Za-z0-9_.%-]{1,128}$/;
export function uri(v: unknown): string | null {
	return typeof v === "string" && SPOTIFY_URI.test(v) ? v : null;
}

/** `make` of each entry, without the ones it refuses, `max` at most. */
export function list<T>(v: unknown, make: (x: Obj) => T | null, max: number = CAPS.items): T[] {
	const out: T[] = [];
	if (!Array.isArray(v)) return out;
	for (const x of v) {
		if (out.length >= max) break;
		const made = make(obj(x));
		if (made !== null) out.push(made);
	}
	return out;
}

/** Different texts, `max` at most. */
function strings(v: unknown, max: number): string[] {
	const out = new Set<string>();
	for (const x of Array.isArray(v) ? v : []) {
		if (out.size >= max) break;
		const s = text(x);
		if (s) out.add(s);
	}
	return [...out];
}

function song(x: Obj): SavedSong | null {
	const name = text(x.name);
	return name ? { name, artist: text(x.artist) ?? "Unknown artist", album: text(x.album), uri: uri(x.uri) } : null;
}
function item(x: Obj): SavedItem | null {
	const name = text(x.name);
	return name ? { name, by: text(x.by), uri: uri(x.uri) } : null;
}
function entry(x: Obj): RecapEntry | null {
	const e = { name: text(x.name), artist: text(x.artist), uri: uri(x.uri), streams: count(x.streams), ms: count(x.ms) };
	return e.name || e.uri ? e : null;
}
const top = (v: unknown) => list(v, entry, CAPS.top);
const dated = (x: Obj, max: number = CAPS.short): DatedText | null => {
	const t = text(x.text, max);
	return t ? { text: t, at: time(x.at) } : null;
};
const newestFirst = <T extends { at: number | null }>(all: T[]) => all.sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
/** As `list`, newest first: past `max`, the oldest go. */
const latest = <T extends { at: number | null }>(v: unknown, make: (x: Obj) => T | null, max: number = CAPS.items) =>
	newestFirst(list(v, make, Infinity)).slice(0, max);

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

const CHECKS: { [K in PartId]: (raw: Obj) => Parts[K] } = {
	library: (r) => ({
		songs: list(r.songs, song),
		albums: list(r.albums, item),
		artists: list(r.artists, item),
		shows: list(r.shows, item),
		episodes: list(r.episodes, item),
		hiddenSongs: list(r.hiddenSongs, song),
		hiddenArtists: list(r.hiddenArtists, item),
	}),
	playlists: (r) => {
		const songs: SavedSong[] = [];
		// Where each song went: one that is left out must not move the playlists on to the next.
		const places = (Array.isArray(r.songs) ? r.songs : []).map((x) => {
			const s = songs.length < CAPS.items ? song(obj(x)) : null;
			return s ? songs.push(s) - 1 : null;
		});
		let room = CAPS.playlistSongs;
		const lists = list(
			r.lists,
			(p) => {
				const name = text(p.name);
				if (!name) return null;
				const inside = (Array.isArray(p.songs) ? p.songs : [])
					.slice(0, room)
					.flatMap((i) => (Number.isInteger(i) ? (places[i as number] ?? []) : []));
				room -= inside.length;
				return {
					name,
					changedAt: time(p.changedAt),
					followers: count(p.followers),
					songs: inside,
					others: count(p.others) ?? 0,
				};
			},
			CAPS.playlists,
		);
		return { songs, lists };
	},
	searches: (r) => ({
		searches: latest(
			r.searches,
			(s) => {
				const query = text(s.query);
				const at = time(s.at);
				return query && at ? { at, query, opened: strings(s.opened, 20).flatMap((u) => uri(u) ?? []) } : null;
			},
			CAPS.searches,
		),
	}),
	profile: (r) => ({
		joinedAt: time(r.joinedAt),
		followers: count(r.followers),
		following: count(r.following),
		blocked: count(r.blocked),
	}),
	recaps: (r) => ({
		wrapped: list(
			r.wrapped,
			(w) => {
				const year = count(w.year);
				if (!year || year < 2015 || year > 2100) return null;
				const day = obj(w.topDay);
				return {
					year,
					ms: count(w.ms),
					topSongs: top(w.topSongs),
					topArtists: top(w.topArtists),
					topGenres: strings(w.topGenres, CAPS.top),
					songs: count(w.songs),
					artists: count(w.artists),
					genres: count(w.genres),
					topDay:
						typeof day.day === "string" && DAY.test(day.day) && !Number.isNaN(Date.parse(day.day))
							? { day: day.day, ms: count(day.ms) }
							: null,
				};
			},
			CAPS.top,
		).sort((a, b) => b.year - a.year),
		months: list(
			r.months,
			(m) =>
				typeof m.month === "string" && MONTH.test(m.month)
					? {
							month: m.month,
							streams: count(m.streams),
							ms: count(m.ms),
							topSongs: top(m.topSongs),
							topArtists: top(m.topArtists),
							topGenres: top(m.topGenres),
						}
					: null,
			600,
		).sort((a, b) => (a.month < b.month ? 1 : -1)),
	}),
	taste: (r) => ({
		notes: latest(r.notes, (n) => dated(n, CAPS.long), 500),
		audiences: list(r.audiences, (a) => {
			const artist = text(a.artist);
			const group = text(a.group);
			return artist && group ? { artist, group } : null;
		}),
	}),
	interests: (r) => ({ interests: strings(r.interests, 5_000) }),
	requests: (r) => ({
		requests: latest(
			r.requests,
			(x) => {
				const said = dated(x, CAPS.long);
				return said && (x.kind === "prompt" || x.kind === "voice")
					? { ...said, kind: x.kind as "prompt" | "voice" }
					: null;
			},
			CAPS.searches,
		),
	}),
	podcasts: (r) => ({
		ratings: latest(r.ratings, (x) => {
			const show = text(x.show);
			const stars = count(x.stars);
			return show && stars && stars <= 5 ? { show, stars, at: time(x.at) } : null;
		}),
		comments: latest(r.comments, (x) => {
			const said = dated(x, CAPS.long);
			return said ? { ...said, show: text(x.show), episode: text(x.episode) } : null;
		}),
	}),
};

/** How many things a part holds, as it is offered and listed: 0 means there's nothing to keep. */
export function partSize(id: PartId, parts: Partial<Parts>): number {
	switch (id) {
		case "library": {
			const p = parts.library;
			return p
				? p.songs.length +
						p.albums.length +
						p.artists.length +
						p.shows.length +
						p.episodes.length +
						p.hiddenSongs.length +
						p.hiddenArtists.length
				: 0;
		}
		case "playlists":
			return parts.playlists?.lists.length ?? 0;
		case "searches":
			return parts.searches?.searches.length ?? 0;
		case "profile":
			return Object.values(parts.profile ?? {}).filter((v) => v !== null).length;
		case "recaps":
			return parts.recaps ? parts.recaps.wrapped.length + parts.recaps.months.length : 0;
		case "taste":
			return parts.taste ? parts.taste.notes.length + parts.taste.audiences.length : 0;
		case "interests":
			return parts.interests?.interests.length ?? 0;
		case "requests":
			return parts.requests?.requests.length ?? 0;
		case "podcasts":
			return parts.podcasts ? parts.podcasts.ratings.length + parts.podcasts.comments.length : 0;
	}
}

/** The parts in `raw` that hold something, each checked field by field. */
export function sanitizeParts(raw: unknown): Partial<Parts> {
	const given = obj(raw);
	const parts: Partial<Parts> = {};
	const check = <K extends PartId>(id: K) => {
		if (!Object.hasOwn(given, id) || given[id] === null || typeof given[id] !== "object") return;
		parts[id] = CHECKS[id](obj(given[id]));
		if (!partSize(id, parts)) delete parts[id];
	};
	PART_IDS.forEach((id) => check(id));
	return parts;
}

/** What storage holds for `owner`, or null if that isn't an account's data. */
export function sanitizeAccountData(raw: unknown, owner: string): AccountData | null {
	const r = obj(raw);
	if (r.version !== 1 || r.owner !== owner) return null;
	const parts = sanitizeParts(r.parts);
	const dates = obj(r.importedAt);
	const importedAt: AccountData["importedAt"] = {};
	for (const id of PART_IDS) if (parts[id]) importedAt[id] = time(dates[id]) ?? 0;
	return { version: 1, owner, parts, importedAt };
}

/** `newer`, then what only `older` has. */
function union<T>(newer: T[], older: T[], key: (x: T) => string): T[] {
	const seen = new Set<string>();
	return [...newer, ...older].filter((x) => seen.size < seen.add(key(x)).size);
}

/**
 * Put part `id` of a new export into `kept`. An export says how the library, playlists and
 * interests are now, so those replace the old ones; dated things (searches, recaps, notes,
 * requests, comments) cover a period, so the earlier ones stay. Exports may be imported in any
 * order, and a part's files one by one: what this one doesn't have stays too.
 */
export function mergePart(kept: Partial<Parts>, id: PartId, found: Partial<Parts>): void {
	const now = found[id];
	const before = kept[id];
	if (!now) return;
	let merged: unknown = now;
	if (before) {
		if (id === "searches")
			merged = { searches: union(found.searches!.searches, kept.searches!.searches, (s) => `${s.at}|${s.query}`) };
		if (id === "requests")
			merged = {
				requests: union(found.requests!.requests, kept.requests!.requests, (r) => `${r.kind}|${r.at}|${r.text}`),
			};
		if (id === "recaps")
			merged = {
				wrapped: union(found.recaps!.wrapped, kept.recaps!.wrapped, (w) => String(w.year)),
				months: union(found.recaps!.months, kept.recaps!.months, (m) => m.month),
			};
		if (id === "taste") {
			const [n, b] = [found.taste!, kept.taste!];
			merged = {
				notes: union(n.notes, b.notes, (x) => `${x.at}|${x.text}`),
				audiences: n.audiences.length ? n.audiences : b.audiences,
			};
		}
		if (id === "podcasts")
			merged = {
				// A show's latest rating, whichever export it is in.
				ratings: union(newestFirst([...found.podcasts!.ratings, ...kept.podcasts!.ratings]), [], (r) => r.show),
				comments: union(found.podcasts!.comments, kept.podcasts!.comments, (c) => `${c.at}|${c.text}`),
			};
		if (id === "profile") {
			const [n, b] = [found.profile!, kept.profile!];
			merged = {
				joinedAt: n.joinedAt ?? b.joinedAt,
				followers: n.followers ?? b.followers,
				following: n.following ?? b.following,
				blocked: n.blocked ?? b.blocked,
			};
		}
	}
	Object.assign(kept, sanitizeParts({ [id]: merged }));
}
