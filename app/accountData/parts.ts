/** Checks, limits and merging for the parts of an export: what storage or a file holds may be anything. */
import {
	MOMENT_KINDS,
	PART_IDS,
	type AccountData,
	type Capsule,
	type DatedText,
	type ExportedPlaylist,
	type Moment,
	type PartId,
	type Parts,
	type PlaylistsPart,
	type RecapEntry,
	type RecapsPart,
	type SavedItem,
	type SavedSong,
	type Wrapped,
	type WrappedMore,
} from "./types";

/** The most entries of each kind, and the longest texts: far past any real account, short of what would slow the app. */
export const CAPS = {
	items: 50_000,
	playlists: 5_000,
	playlistSongs: 300_000,
	searches: 50_000,
	/** Searches read from all files, before those typed letter by letter become one and the newest are kept. */
	searchesRead: 500_000,
	short: 300,
	long: 4_000,
	top: 100,
	recaps: 600,
	moments: 5_000,
};

export type Obj = Record<string, unknown>;
/** `v` if it is an object, else an empty one. */
export const obj = (v: unknown): Obj => (v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});

/** Trimmed, and cut to `max` between characters (half of an emoji is no text to store). */
export function text(v: unknown, max: number = CAPS.short): string | null {
	const s = typeof v === "string" ? v.trim() : "";
	if (s.length <= max) return s || null;
	return s
		.slice(0, max)
		.replace(/[\uD800-\uDBFF]$/, "")
		.trimEnd();
}
export function count(v: unknown): number | null {
	return typeof v === "number" && Number.isFinite(v) && v >= 0
		? Math.min(Math.round(v), Number.MAX_SAFE_INTEGER)
		: null;
}
/** Null for more than all of it: such a file means something else by it. */
const percent = (v: unknown): number | null => {
	const n = count(v);
	return n !== null && n <= 100 ? n : null;
};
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

/** The name in `v`: not one of Spotify's links or codes ("spotify:concept:…"), which say nothing to a person. */
export function label(v: unknown): string | null {
	const s = text(v);
	return s && !/^spotify:\S+$/i.test(s) ? s : null;
}

/** `make` of each entry, without the ones it refuses. */
function list<T>(v: unknown, make: (x: Obj) => T | null, max: number = CAPS.items): T[] {
	const out: T[] = [];
	if (!Array.isArray(v)) return out;
	for (const x of v) {
		if (out.length >= max) break;
		const made = make(obj(x));
		if (made !== null) out.push(made);
	}
	return out;
}

/** Without the entries whose `key` came before. */
function firstOfEach<T>(all: T[], key: (x: T) => string): T[] {
	const seen = new Set<string>();
	return all.filter((x) => seen.size !== seen.add(key(x)).size);
}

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
	const e = {
		name: label(x.name),
		artist: text(x.artist),
		uri: uri(x.uri),
		streams: count(x.streams),
		ms: count(x.ms),
	};
	return e.name || e.uri ? e : null;
}
const top = (v: unknown) => list(v, entry, CAPS.top);
const capsule = (r: Obj): Capsule => ({
	streams: count(r.streams),
	ms: count(r.ms),
	topSongs: top(r.topSongs),
	topArtists: top(r.topArtists),
	topGenres: top(r.topGenres),
});
const dated = (x: Obj, max: number = CAPS.short): DatedText | null => {
	const t = text(x.text, max);
	return t ? { text: t, at: time(x.at) } : null;
};
const newestFirst = <T extends { at: number | null }>(all: T[]) => all.sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
/** As `list`, newest first: past `max`, the oldest go. */
const latest = <T extends { at: number | null }>(v: unknown, make: (x: Obj) => T | null, max: number = CAPS.items) =>
	newestFirst(list(v, make, Infinity)).slice(0, max);

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const day = (v: unknown): string | null =>
	typeof v === "string" && ISO_DAY.test(v) && !Number.isNaN(Date.parse(v)) ? v : null;
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Whether there's a value anywhere in `v`. */
export const says = (v: unknown): boolean =>
	v !== null && typeof v === "object" ? Object.values(v).some(says) : v !== null && v !== undefined;

function wrappedMore(r: Obj): WrappedMore {
	const [age, club, moods] = [obj(r.age), obj(r.club), obj(r.moods)];
	const [years, clubName, share] = [count(age.age), label(club.name), r.fanShare];
	return {
		artists: strings(r.artists, CAPS.top).filter((u) => uri(u)?.startsWith("spotify:artist:")),
		albumsFinished: count(r.albumsFinished),
		fanShare: typeof share === "number" && share > 0 && share <= 1 ? share : null,
		daysListened: count(r.daysListened),
		streak: count(r.streak),
		artistsDiscovered: count(r.artistsDiscovered),
		age: years ? { age: years, era: label(age.era) } : null,
		club: clubName ? { name: clubName, role: label(club.role) } : null,
		moods: {
			night: percent(moods.night),
			explicit: percent(moods.explicit),
			happy: percent(moods.happy),
			chill: percent(moods.chill),
			party: percent(moods.party),
		},
		tempo: count(r.tempo),
		race: firstOfEach(
			list(
				r.race,
				(x) => {
					const artist = uri(x.uri);
					const ranks = Array.from({ length: 12 }, (_, m) => count(Array.isArray(x.ranks) ? x.ranks[m] : null) || null);
					return artist && says(ranks) ? { uri: artist, ranks } : null;
				},
				CAPS.top,
			),
			(x) => x.uri,
		),
		stories: firstOfEach(
			list(
				r.stories,
				(x) => {
					const [on, title] = [day(x.day), text(x.title)];
					return on && title ? { day: on, title, text: text(x.text, CAPS.long) } : null;
				},
				CAPS.top,
			),
			(x) => x.day + x.title,
		),
	};
}

function wrapped(w: Obj): Wrapped | null {
	const year = count(w.year);
	if (!year || year < 2015 || year > 2100) return null;
	const best = obj(w.topDay);
	const on = day(best.day);
	return {
		year,
		ms: count(w.ms),
		topSongs: top(w.topSongs),
		topArtists: top(w.topArtists),
		topAlbums: top(w.topAlbums),
		topGenres: strings(w.topGenres, CAPS.top).filter(label),
		songs: count(w.songs),
		artists: count(w.artists),
		genres: count(w.genres),
		topDay: on ? { day: on, ms: count(best.ms) } : null,
		more: w.more ? wrappedMore(obj(w.more)) : null,
	};
}

function moment(m: Obj): Moment | null {
	const on = day(m.day);
	const kind = MOMENT_KINDS.find((k) => k === m.kind);
	const about = list(
		m.about,
		(x) => {
			const name = label(x.name);
			return name ? { name, ms: count(x.ms) } : null;
		},
		CAPS.top,
	);
	if (!on || !kind || !about.length) return null;
	return {
		day: on,
		kind,
		about,
		value: kind === "share" ? percent(m.value) : count(m.value),
		usual: count(m.usual),
		country: typeof m.country === "string" && /^[A-Z]{2}$/.test(m.country) ? m.country : null,
		of: label(m.of),
	};
}

/** The latest `max`, newest first. */
const newestBy = <T>(all: T[], date: (x: T) => string, max: number) =>
	all.sort((a, b) => (date(a) < date(b) ? 1 : date(a) > date(b) ? -1 : 0)).slice(0, max);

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
		// Where each song went: leaving one out mustn't shift the playlists to the next.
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
		wrapped: list(r.wrapped, wrapped, CAPS.top).sort((a, b) => b.year - a.year),
		months: newestBy(
			list(r.months, (m) =>
				typeof m.month === "string" && MONTH.test(m.month) ? { month: m.month, ...capsule(m) } : null,
			),
			(m) => m.month,
			CAPS.recaps,
		),
		weeks: newestBy(
			list(r.weeks, (w) => {
				const week = day(w.week);
				return week ? { week, ...capsule(w) } : null;
			}),
			(w) => w.week,
			CAPS.recaps,
		),
		moments: newestBy(list(r.moments, moment), (m) => m.day, CAPS.moments),
	}),
	taste: (r) => ({
		notes: latest(r.notes, (n) => dated(n, CAPS.long), 500),
		audiences: list(r.audiences, (a) => {
			const artist = text(a.artist);
			const group = text(a.group);
			return artist && group ? { artist, group } : null;
		}),
	}),
	interests: (r) => ({ interests: strings(r.interests, 5_000), codes: count(r.codes) }),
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

/** How many things a part holds: 0 means there's nothing to keep. */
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
			return Object.values(parts.recaps ?? {}).reduce((n, all: unknown[]) => n + all.length, 0);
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

export const songId = (s: SavedSong) => s.uri ?? `${s.name}\u0001${s.artist}\u0001${s.album ?? ""}`;

/**
 * The playlists of two imports still waiting for an answer: two exports, or one export's files added one by one.
 * Of a playlist changed between two exports the later is kept, and nothing tells that from two playlists of one name
 * in separate files of one export, unless those are added together. With the same date in both it's one playlist,
 * whose songs may go on from one file to the next.
 */
function joinPlaylists(a: PlaylistsPart, b: PlaylistsPart): PlaylistsPart {
	const songs = [...a.songs];
	const places = new Map(songs.map((s, i) => [songId(s), i]));
	const moved = b.songs.map((s) => {
		const id = songId(s);
		if (!places.has(id)) places.set(id, songs.push(s) - 1);
		return places.get(id)!;
	});
	const others = b.lists.map((p) => ({ ...p, songs: p.songs.map((i) => moved[i]) }));
	const latest = (lists: ExportedPlaylist[]) => lists.reduce((n, p) => Math.max(n, p.changedAt ?? 0), 0);
	const [newer, older] = latest(others) >= latest(a.lists) ? [others, a.lists] : [a.lists, others];
	const lists = [...newer];
	const names = new Set(newer.map((p) => p.name));
	const within = (p: ExportedPlaylist, all: ExportedPlaylist) => {
		const has = new Set(all.songs);
		return p.songs.every((i) => has.has(i));
	};
	for (const p of older) {
		const alike = lists.filter((q) => q.name === p.name && q.changedAt === p.changedAt && p.changedAt !== null);
		if (alike.some((q) => within(p, q))) continue;
		const same = alike.find((q) => within(q, p)) ?? alike[0];
		if (!same) {
			if (!names.has(p.name)) lists.push(p);
		} else
			lists[lists.indexOf(same)] = within(same, p)
				? p
				: { ...same, songs: [...same.songs, ...p.songs], others: same.others + p.others };
	}
	return { songs, lists };
}

/** How much a recap says. */
const said = (r: Capsule | Wrapped) =>
	r.topSongs.length +
	r.topArtists.length +
	r.topGenres.length +
	(r.ms === null ? 0 : 1) +
	("year" in r
		? r.topAlbums.length + (says(r.more) ? 1 : 0) + [r.songs, r.artists, r.genres, r.topDay].filter(says).length
		: r.streams
			? 1
			: 0);

/** Above 0 when `a` says more than `b` or, as a week or a month can still be going, covers more of it. */
export const fuller = (a: Capsule | Wrapped, b: Capsule | Wrapped) => said(a) - said(b) || (a.ms ?? 0) - (b.ms ?? 0);

/** One recap for each period: the fullest, and the newer of two alike. */
const fullest = <T extends Capsule | Wrapped>(newer: T[], older: T[], period: (r: T) => string) =>
	union(
		[...newer, ...older].sort((a, b) => fuller(b, a)),
		[],
		period,
	);
export const momentKey = (m: Moment) => `${m.day}|${m.kind}|${m.of}|${m.about.map((a) => a.name).join("|")}`;

const mergeRecaps = (now: RecapsPart, before: RecapsPart): RecapsPart => ({
	wrapped: fullest(now.wrapped, before.wrapped, (w) => String(w.year)),
	months: fullest(now.months, before.months, (m) => m.month),
	weeks: fullest(now.weeks, before.weeks, (w) => w.week),
	moments: union(now.moments, before.moments, momentKey),
});

/** Puts part `id` of a new export into `kept`. Dated things cover a period, so the earlier ones stay. */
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
		if (id === "recaps") merged = mergeRecaps(found.recaps!, kept.recaps!);
		if (id === "taste") {
			const [n, b] = [found.taste!, kept.taste!];
			merged = {
				notes: union(n.notes, b.notes, (x) => `${x.at}|${x.text}`),
				audiences: n.audiences.length ? n.audiences : b.audiences,
			};
		}
		if (id === "podcasts")
			merged = {
				// A show's latest rating, whichever export has it.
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

/** The parts of two imports waiting for an answer, as one offer. */
export function joinOffers(earlier: Partial<Parts>, later: Partial<Parts>): Partial<Parts> {
	const parts = { ...earlier };
	const playlists = earlier.playlists && later.playlists && joinPlaylists(earlier.playlists, later.playlists);
	for (const id of PART_IDS) mergePart(parts, id, playlists ? { ...later, playlists } : later);
	return parts;
}
