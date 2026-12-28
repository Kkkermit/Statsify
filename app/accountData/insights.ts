/** What the kept parts of a Spotify export say, on their own and next to the listening history. */
import { rangeIndices, songKey, type Dataset } from "../history/dataset";
import { foldText } from "../lib/search";
import type {
	ExportedPlaylist,
	Parts,
	PastSearch,
	PlaylistsPart,
	RecapEntry,
	SavedSong,
	SearchesPart,
	TastePart,
} from "./types";

type Kept = Partial<Parts>;

/** What the history can answer for: every play since `from`, or only about a year of them (Account data holds no more). */
export interface Coverage {
	from: number;
	/** The whole history was imported, so a song that isn't in it was never played. */
	full: boolean;
}

/** Null without an imported history: the few plays Statsify saved itself say nothing about what was never played. */
export function coverageOf(ds: Dataset | null): Coverage | null {
	if (!ds?.ts.length || !ds.sources.some((s) => s.kind !== "api")) return null;
	return { from: ds.ts[0], full: ds.sources.some((s) => s.kind === "extended" || s.kind === "demo") };
}

/** A song from the library or a playlist that isn't being played. */
export interface ShelfSong {
	song: SavedSong;
	liked: boolean;
	/** How many of the playlists have it. */
	lists: number;
	/** Its place in the dataset, and when it was last played; null when it never was. */
	track: number | null;
	lastTs: number | null;
}

export interface NotPlayed {
	/** Not in the history at all: in the most places first. */
	never: ShelfSong[];
	/** Played before, but not in the past year: the longest ago first. */
	lapsed: ShelfSong[];
	/** How many different songs are saved. */
	saved: number;
}

/** How a song is told apart: by its link, or its name and artist without one. */
const idOf = (s: SavedSong) => s.uri ?? songKey(s.name, s.artist);

/** Liked songs and playlist songs the history has never seen, or not in the past year. Those hidden on Spotify are left out. */
export function notPlayed(ds: Dataset, { library, playlists }: Kept, now: number): NotPlayed {
	const last = new Float64Array(ds.tracks.length);
	for (let i = 0; i < ds.ts.length; i++) last[ds.track[i]] = ds.ts[i];
	const byUri = new Map<string, number>();
	const byName = new Map<string, number>();
	const note = (map: Map<string, number>, key: string, t: number) => {
		const known = map.get(key);
		if (known === undefined || last[t] > last[known]) map.set(key, t);
	};
	ds.tracks.forEach((m, t) => {
		if (!last[t]) return;
		if (m.u) note(byUri, m.u, t);
		note(byName, songKey(m.n, ds.artists[m.a]), t);
	});

	const hidden = new Set(library?.hiddenSongs.map(idOf));
	const hiddenArtists = new Set(library?.hiddenArtists.map((a) => foldText(a.name)));
	const shelf = new Map<string, ShelfSong>();
	const names = new Map<string, ShelfSong>();
	const add = (song: SavedSong, liked: boolean, lists: number) => {
		const id = idOf(song);
		const key = songKey(song.name, song.artist);
		// One song saved from two releases (the single, the album) is one song, as it is in the history.
		const known = shelf.get(id) ?? names.get(key);
		if (known) {
			known.liked ||= liked;
			known.lists += lists;
			return;
		}
		if (hidden.has(id) || (hiddenArtists.size && hiddenArtists.has(foldText(song.artist)))) return;
		const linked = song.uri ? byUri.get(song.uri) : undefined;
		const named = byName.get(key);
		const track = linked === undefined || (named !== undefined && last[named] > last[linked]) ? named : linked;
		const row = { song, liked, lists, track: track ?? null, lastTs: track === undefined ? null : last[track] };
		shelf.set(id, row);
		names.set(key, row);
	};
	for (const song of library?.songs ?? []) add(song, true, 0);
	if (playlists) {
		const lists = listsPerSong(playlists);
		playlists.songs.forEach((song, i) => add(song, false, lists[i]));
	}

	const yearAgo = new Date(now);
	yearAgo.setFullYear(yearAgo.getFullYear() - 1);
	const rows = [...shelf.values()];
	const places = (s: ShelfSong) => s.lists + Number(s.liked);
	return {
		never: rows.filter((s) => s.lastTs === null).sort((a, b) => places(b) - places(a)),
		lapsed: rows
			.filter((s) => s.lastTs !== null && s.lastTs < yearAgo.getTime())
			.sort((a, b) => (a.lastTs ?? 0) - (b.lastTs ?? 0)),
		saved: rows.length,
	};
}

/** How many playlists have each of the part's songs (twice in one playlist counts once). */
function listsPerSong({ songs, lists }: PlaylistsPart): Uint32Array {
	const count = new Uint32Array(songs.length);
	const seenIn = new Int32Array(songs.length).fill(-1);
	lists.forEach((list, l) => {
		for (const s of list.songs) {
			if (seenIn[s] === l) continue;
			seenIn[s] = l;
			count[s]++;
		}
	});
	return count;
}

const size = (l: ExportedPlaylist) => l.songs.length + l.others;

export interface PlaylistInsights {
	/** Songs in two playlists or more, those in the most first. */
	shared: { song: SavedSong; lists: number }[];
	/** Changed the longest ago first. */
	untouched: ExportedPlaylist[];
	biggest: ExportedPlaylist[];
}

export function playlistInsights(part: PlaylistsPart, limit: number): PlaylistInsights {
	const count = listsPerSong(part);
	return {
		shared: part.songs
			.map((song, i) => ({ song, lists: count[i] }))
			.filter((s) => s.lists > 1)
			.sort((a, b) => b.lists - a.lists)
			.slice(0, limit),
		untouched: part.lists
			.filter((l) => l.changedAt !== null)
			.sort((a, b) => (a.changedAt ?? 0) - (b.changedAt ?? 0))
			.slice(0, limit),
		biggest: part.lists
			.filter((l) => size(l) > 0)
			.sort((a, b) => size(b) - size(a))
			.slice(0, limit),
	};
}

/** A search as it's counted: without case, accents or extra spaces. */
const searchKey = (query: string) => foldText(query).trim().replace(/\s+/g, " ");

export interface SearchTerm {
	/** As it was typed the last time. */
	text: string;
	count: number;
}

/** What was searched for most, the most recent first among equals. A single letter, which the Search page doesn't search for, isn't a term. */
export function searchTerms(searches: readonly PastSearch[], limit: number): SearchTerm[] {
	const terms = new Map<string, SearchTerm>();
	for (const { query } of searches) {
		const key = searchKey(query);
		if (key.length < 2) continue;
		const term = terms.get(key);
		if (term) term.count++;
		else terms.set(key, { text: query.trim().replace(/\s+/g, " "), count: 1 });
	}
	return [...terms.values()].sort((a, b) => b.count - a.count).slice(0, limit);
}

export interface SearchInsights {
	total: number;
	since: number;
	/** On average, from the first to the last. */
	perDay: number;
	/** Share of the searches from which something was opened. */
	opened: number;
	/** Searches per hour of the day, local time. */
	hours: number[];
	terms: SearchTerm[];
}

export function searchInsights({ searches }: SearchesPart, limit: number): SearchInsights | null {
	if (!searches.length) return null;
	const hours = Array<number>(24).fill(0);
	let opened = 0;
	let since = Infinity;
	let until = 0;
	for (const s of searches) {
		hours[new Date(s.at).getHours()]++;
		if (s.opened.length) opened++;
		since = Math.min(since, s.at);
		until = Math.max(until, s.at);
	}
	return {
		total: searches.length,
		since,
		// A week at least: one busy evening isn't a habit.
		perDay: searches.length / Math.max(7, (until - since) / 86_400_000),
		opened: opened / searches.length,
		hours,
		terms: searchTerms(searches, limit),
	};
}

/** Listening in a calendar year of the history, and when the history starts if that's later in the year than January. */
export function yearInHistory(ds: Dataset | null, year: number): { ms: number; from: number | null } | null {
	if (!ds?.ts.length) return null;
	const start = new Date(year, 0, 1).getTime();
	const [s, e] = rangeIndices(ds, start, new Date(year + 1, 0, 1).getTime());
	if (s === e) return null;
	let ms = 0;
	for (let i = s; i < e; i++) ms += ds.ms[i];
	return { ms, from: ds.ts[0] >= new Date(year, 1, 1).getTime() ? ds.ts[0] : null };
}

export interface LinkName {
	name: string;
	artist: string | null;
}

/** The names of songs and artists Spotify's recaps give only a link for, as far as the history and the other parts know them. */
export function recapNames(ds: Dataset | null, { recaps, library, playlists }: Kept): Map<string, LinkName> {
	const entries = [...(recaps?.wrapped ?? []), ...(recaps?.months ?? [])].flatMap((r) => [
		...r.topSongs,
		...r.topArtists,
	]);
	const wanted = new Set(entries.flatMap((e) => (e.name === null && e.uri ? e.uri : [])));
	const names = new Map<string, LinkName>();
	if (!wanted.size) return names;
	const note = (uri: string | null, name: string | null, artist: string | null) => {
		if (uri && name && wanted.has(uri) && !names.has(uri)) names.set(uri, { name, artist });
	};
	ds?.tracks.forEach((t) => note(t.u, t.n, ds.artists[t.a]));
	for (const s of [...(library?.songs ?? []), ...(playlists?.songs ?? [])]) note(s.uri, s.name, s.artist);
	for (const a of library?.artists ?? []) note(a.uri, a.name, null);
	for (const e of entries) note(e.uri, e.name, e.artist);
	return names;
}

/** A recap's entry with the name known for its link, if it came without one. */
export function withName(entry: RecapEntry, names: ReadonlyMap<string, LinkName>): RecapEntry {
	const known = entry.name === null && entry.uri ? names.get(entry.uri) : undefined;
	return known ? { ...entry, name: known.name, artist: entry.artist ?? known.artist } : entry;
}

/** The groups Spotify sorts an artist's listeners into, the closest first (`Marquee.json`). */
const GROUPS = [
	{ id: "super", match: /super/ },
	{ id: "moderate", match: /moderate/ },
	{ id: "light", match: /light/ },
	{ id: "previous", match: /previous|lapsed|inactive/ },
] as const;
export type GroupId = (typeof GROUPS)[number]["id"];

export interface AudienceGroup {
	/** Null for a group Statsify doesn't know: shown under Spotify's name for it. */
	id: GroupId | null;
	name: string;
	artists: string[];
}

const groupId = (group: string): GroupId | null => GROUPS.find((g) => g.match.test(group.toLowerCase()))?.id ?? null;

/** Artists by the group of listeners they have the user in, the closest group first, artists by name. */
export function audienceGroups({ audiences }: TastePart): AudienceGroup[] {
	const groups = new Map<string, AudienceGroup>();
	for (const { artist, group } of audiences) {
		const id = groupId(group);
		const key = id ?? group.toLowerCase();
		const known = groups.get(key);
		if (known) known.artists.push(artist);
		else groups.set(key, { id, name: group, artists: [artist] });
	}
	const rank = (g: AudienceGroup) => (g.id ? GROUPS.findIndex((x) => x.id === g.id) : GROUPS.length);
	const byName = new Intl.Collator(undefined, { sensitivity: "base", numeric: true }).compare;
	for (const g of groups.values()) g.artists = [...new Set(g.artists)].sort(byName);
	return [...groups.values()].sort((a, b) => rank(a) - rank(b));
}

/** What the kept parts know of one artist: the group of listeners Spotify counts the user in, and how often they searched for them. */
export function artistNotes(
	{ taste, searches }: Kept,
	artist: { name: string; uri: string },
): { group: GroupId | null; searches: number } {
	const key = searchKey(artist.name);
	const audience = taste?.audiences.find((a) => searchKey(a.artist) === key);
	return {
		group: audience ? groupId(audience.group) : null,
		searches: (searches?.searches ?? []).filter((s) => searchKey(s.query) === key || s.opened.includes(artist.uri))
			.length,
	};
}
