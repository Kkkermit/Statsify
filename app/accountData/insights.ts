/** What the kept parts of an export say, on their own and next to the listening history. */
import { entityRows, type EntityKind, type EntityRow } from "../analytics/entities";
import type { Range } from "../analytics/history";
import { FLAG, hasImportedHistory, rangeIndices, songKey, UNKNOWN, type Dataset } from "../history/dataset";
import { formatDate } from "../lib/format";
import { compareNames, foldText } from "../lib/search";
import type {
	ExportedPlaylist,
	Parts,
	PastSearch,
	PlaylistsPart,
	RecapEntry,
	SavedSong,
	SearchesPart,
	TastePart,
	Wrapped,
} from "./types";

type Kept = Partial<Parts>;

/** The time the history can answer for. */
interface Coverage {
	from: number;
	/** When the imported plays end, if that's a while ago: since then there are only the plays Statsify saw. */
	to: number | null;
	/** The whole history was imported, not the year Account data holds: a song that isn't in it was never played. */
	full: boolean;
	/** Months are missing between that import and the year of Account data added later. */
	gap: boolean;
}

const DAY = 86_400_000;
/** An export of the whole history can take this long to arrive: one that ends no earlier is up to date. */
const RECENT = 31 * DAY;

/** Null without an imported history: the plays Statsify saved itself can't say what was never played. */
export function coverageOf(ds: Dataset | null, now: number): Coverage | null {
	if (!ds || !hasImportedHistory(ds)) return null;
	const imported = (flags: number) => !(flags & FLAG.estimated);
	const first = ds.flags.findIndex(imported);
	if (first < 0) return null;
	const to = ds.ts[ds.flags.findLastIndex(imported)];
	// Only an extended history knows the device.
	const before = ds.platform.findLastIndex((p) => p !== UNKNOWN);
	const after = ds.flags.findIndex((flags, i) => i > before && imported(flags));
	return {
		from: ds.ts[first],
		to: now - to > RECENT ? to : null,
		full: ds.sources.some((s) => s.kind === "extended" || s.kind === "demo"),
		gap: before >= 0 && after >= 0 && ds.ts[after] - ds.ts[before] > RECENT,
	};
}

/**
 * When the export with the recaps was made, as near as can be told: nothing in it says, and it takes days to
 * arrive. The last play or search in it is close, if it's from the latest recap (`since`) or after.
 */
export function madeAt(importedAt: number, since: number, ds: Dataset | null, searches?: SearchesPart): number {
	const play = ds ? ds.ts[ds.flags.findLastIndex((flags) => !(flags & FLAG.estimated))] : undefined;
	const last = Math.max(play ?? 0, searches?.searches[0]?.at ?? 0);
	// A day more: nobody listens to the last minute of a week.
	return last >= since ? Math.min(importedAt, last + DAY) : importedAt;
}

export const unplayed = ({ full, gap }: Coverage) => (full && !gap ? "never played" : "not played lately");

/** "since March 2014", "from March 2014 to January 2026". */
export function coveredPeriod({ from, to }: Coverage): string {
	const [first, last] = [from, to].map((t) => t && formatDate(t, { month: "long", year: "numeric" }));
	if (!last) return `since ${first}`;
	return first === last ? `in ${first}` : `from ${first} to ${last}`;
}

/** A song from the library or a playlist that isn't being played. */
export interface ShelfSong {
	song: SavedSong;
	liked: boolean;
	lists: number;
	/** Index into `Dataset.tracks`; null, like `lastTs`, when it was never played. */
	track: number | null;
	lastTs: number | null;
}

interface NotPlayed {
	/** Not in the history at all, the ones saved in the most places first. */
	never: ShelfSong[];
	/** Not played in the last year, the longest ago first. */
	lapsed: ShelfSong[];
	saved: number;
}

/** What a release adds to a song's title: "(feat. X)", "- Remastered 2011", "- Radio Edit". */
const RELEASE =
	/(?:\s*[([]|\s+-\s+)(?:(?:feat|ft)\b|(?:\d{4} )?(?:digital )?remaster|(?:single|album|radio) (?:version|edit)\b)[^)\]]*[)\]]?/g;

/** The same for every release of a song, however its name and artist are spelt. */
function nameKey(name: string, artist: string): string {
	const [title, by] = songKey(name, artist)
		.split("\u0001")
		.map((s) => foldText(s).replace(/[‘’]/g, "'"));
	return `${title.replace(RELEASE, "") || title}\u0001${by}`;
}
const nameOf = (s: SavedSong) => nameKey(s.name, s.artist);

/** Liked and playlist songs not played, or not in the year before `until`, without those hidden on Spotify. */
export function notPlayed(ds: Dataset, { library, playlists }: Kept, until: number): NotPlayed {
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
		note(byName, nameKey(m.n, ds.artists[m.a]), t);
	});

	const hidden = new Set(library?.hiddenSongs.flatMap((s) => [s.uri, nameOf(s)]));
	const hiddenArtists = new Set(library?.hiddenArtists.map((a) => foldText(a.name)));
	const rows: ShelfSong[] = [];
	// By link and by name, so a song saved from both the single and the album is one row.
	const shelf = new Map<string, ShelfSong>();
	const add = (song: SavedSong, liked: boolean): ShelfSong | null => {
		const name = nameOf(song);
		if ((song.uri && hidden.has(song.uri)) || hidden.has(name)) return null;
		if (hiddenArtists.size && hiddenArtists.has(foldText(song.artist))) return null;
		let row = (song.uri ? shelf.get(song.uri) : undefined) ?? shelf.get(name);
		if (!row) {
			row = { song, liked: false, lists: 0, track: null, lastTs: null };
			rows.push(row);
		}
		row.liked ||= liked;
		for (const track of [song.uri ? byUri.get(song.uri) : undefined, byName.get(name)])
			if (track !== undefined && last[track] > (row.lastTs ?? 0)) {
				row.track = track;
				row.lastTs = last[track];
			}
		if (song.uri) shelf.set(song.uri, row);
		shelf.set(name, row);
		return row;
	};
	for (const song of library?.songs ?? []) add(song, true);
	if (playlists) {
		const songs = playlists.songs.map((song) => add(song, false));
		for (const [row, lists] of listsPerSong(playlists.lists, songs)) row.lists = lists;
	}

	const yearAgo = new Date(until);
	yearAgo.setFullYear(yearAgo.getFullYear() - 1);
	const places = (s: ShelfSong) => s.lists + Number(s.liked);
	return {
		never: rows.filter((s) => s.lastTs === null).sort((a, b) => places(b) - places(a)),
		lapsed: rows
			.filter((s) => s.lastTs !== null && s.lastTs < yearAgo.getTime())
			.sort((a, b) => (a.lastTs ?? 0) - (b.lastTs ?? 0)),
		saved: rows.length,
	};
}

/** How many playlists have each of `songs`, which the playlists' indexes point into. */
function listsPerSong<T>(lists: readonly ExportedPlaylist[], songs: readonly (T | null)[]): Map<T, number> {
	const count = new Map<T, number>();
	for (const list of lists)
		for (const song of new Set(list.songs.map((i) => songs[i])))
			if (song !== null) count.set(song, (count.get(song) ?? 0) + 1);
	return count;
}

const size = (l: ExportedPlaylist) => l.songs.length + l.others;

interface PlaylistInsights {
	/** Songs in several playlists, those in the most first. */
	shared: { song: SavedSong; lists: number }[];
	/** Changed the longest ago first. */
	untouched: ExportedPlaylist[];
	biggest: ExportedPlaylist[];
}

export function playlistInsights(part: PlaylistsPart, limit: number): PlaylistInsights {
	const byName = new Map<string, SavedSong>();
	const songs = part.songs.map((song) => {
		const name = nameOf(song);
		return byName.get(name) ?? (byName.set(name, song), song);
	});
	return {
		shared: [...listsPerSong(part.lists, songs)]
			.map(([song, lists]) => ({ song, lists }))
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

const searchKey = (query: string) => foldText(query).trim().replace(/\s+/g, " ");

/** Between two keys, or two looks at what a word brings up. */
const STILL_TYPING = 30_000;

/**
 * Oldest first, without the unfinished: Spotify notes "roa" and "road tr" on the way to "road trip". Only the last
 * counts, unless something was opened on the way.
 */
function finished(searches: readonly PastSearch[]): PastSearch[] {
	const inOrder = [...searches].reverse().sort((a, b) => a.at - b.at);
	return inOrder.filter((s, i) => {
		const next = inOrder.at(i + 1);
		if (!next || s.opened.length || next.at - s.at > STILL_TYPING) return true;
		const [typed, then] = [searchKey(s.query), searchKey(next.query)];
		return typed === then || !then.startsWith(typed);
	});
}

interface SearchTerm {
	/** As it was typed the last time. */
	text: string;
	count: number;
}

/** What was searched for most, the latest first among equals. Single letters, which the Search page ignores, don't count. */
export function searchTerms(searches: readonly PastSearch[], limit: number): SearchTerm[] {
	const terms = new Map<string, SearchTerm>();
	for (const { query } of finished(searches).reverse()) {
		const key = searchKey(query);
		if (key.length < 2) continue;
		const term = terms.get(key);
		if (term) term.count++;
		else terms.set(key, { text: query.trim().replace(/\s+/g, " "), count: 1 });
	}
	return [...terms.values()].sort((a, b) => b.count - a.count).slice(0, limit);
}

interface SearchInsights {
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

export function searchInsights(part: SearchesPart, limit: number): SearchInsights | null {
	const searches = finished(part.searches);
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
		// Over a week at least: one busy evening isn't a habit.
		perDay: searches.length / Math.max(7, (until - since) / DAY),
		opened: opened / searches.length,
		hours,
		terms: searchTerms(searches, limit),
	};
}

/** Listening in a calendar year, and `from` when the history starts, if that's after its January. Null for less than half. */
export function yearInHistory(ds: Dataset | null, year: number): { ms: number; from: number | null } | null {
	if (!ds?.ts.length) return null;
	const start = new Date(year, 0, 1).getTime();
	const [s, e] = rangeIndices(ds, start, new Date(year + 1, 0, 1).getTime());
	if (s === e || ds.ts[0] >= new Date(year, 6, 1).getTime()) return null;
	let ms = 0;
	for (let i = s; i < e; i++) ms += ds.ms[i];
	return { ms, from: ds.ts[0] >= new Date(year, 1, 1).getTime() ? ds.ts[0] : null };
}

interface LinkName {
	name: string;
	artist: string | null;
}

/** Names, from the history and the other parts, for what the recaps give only a link for. */
export function recapNames(ds: Dataset | null, { recaps, library, playlists }: Kept): Map<string, LinkName> {
	const years = recaps?.wrapped ?? [];
	const entries = [
		...[...years, ...(recaps?.months ?? []), ...(recaps?.weeks ?? [])].flatMap((r) => [...r.topSongs, ...r.topArtists]),
		...years.flatMap((w) => [...w.topAlbums, ...(w.more?.race ?? []).map((a) => unnamed(a.uri))]),
	];
	const wanted = new Set(entries.flatMap((e) => (e.name === null && e.uri ? e.uri : [])));
	const names = new Map<string, LinkName>();
	if (!wanted.size) return names;
	const note = (uri: string | null, name: string | null, artist: string | null) => {
		if (uri && name && wanted.has(uri) && !names.has(uri)) names.set(uri, { name, artist });
	};
	ds?.tracks.forEach((t) => note(t.u, t.n, ds.artists[t.a]));
	for (const s of [...(library?.songs ?? []), ...(playlists?.songs ?? [])]) note(s.uri, s.name, s.artist);
	for (const a of [...(library?.artists ?? []), ...(library?.albums ?? [])]) note(a.uri, a.name, a.by);
	for (const e of entries) note(e.uri, e.name, e.artist);
	return names;
}

const unnamed = (uri: string): RecapEntry => ({ name: null, artist: null, uri, streams: null, ms: null });

/** What Wrapped's genres can be told from when it holds only codes for them: links of the year's artists, most played first. */
export function wrappedArtists({ more, topArtists }: Wrapped, limit: number): string[] {
	const links = more?.artists.length ? more.artists : topArtists.flatMap((a) => a.uri ?? []);
	return links.slice(0, limit);
}

export type KnownName = Pick<EntityRow, "ref" | "uri" | "image" | "name" | "artist">;
/** The first of `kinds` the history knows `name` as. */
export type NameFinder = (
	name: string,
	kinds: readonly EntityKind[],
	range: Range,
	artist?: string | null,
) => KnownName | null;

/**
 * Finds what Sound Capsule gives a name alone for among what was played in `range`, or else ever: of those
 * that share a name, the one listened to the longest, or `artist`'s.
 */
export function nameFinder(ds: Dataset | null): NameFinder {
	const known = new Map<string, Map<string, EntityRow>>();
	const keyOf = (name: string, artist?: string | null) =>
		artist ? `${foldText(name)}\u0001${foldText(artist)}` : foldText(name);
	const named = (kind: EntityKind, range: Range) => {
		const key = `${kind} ${range.from ?? ""}-${range.to ?? ""}`;
		let rows = known.get(key);
		if (!rows) {
			known.set(key, (rows = new Map()));
			for (const row of ds ? entityRows(ds, kind, range) : []) {
				for (const key of [keyOf(row.name), keyOf(row.name, row.artist)])
					if (row.ms > (rows.get(key)?.ms ?? -1)) rows.set(key, row);
			}
		}
		return rows;
	};
	return (name, kinds, range, artist) => {
		for (const time of [range, {}])
			for (const kind of kinds) {
				const row = named(kind, time).get(keyOf(name, artist));
				if (row) return row;
			}
		return null;
	};
}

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

interface AudienceGroup {
	/** Null for a group Statsify doesn't know, shown under Spotify's name for it. */
	id: GroupId | null;
	name: string;
	artists: string[];
}

const groupId = (group: string): GroupId | null => GROUPS.find((g) => g.match.test(group.toLowerCase()))?.id ?? null;

/** Artists by the group they have the user in: the closest group first, and the artists the user played most. */
export function audienceGroups({ audiences }: TastePart, ds: Dataset | null): AudienceGroup[] {
	const ms = new Map((ds ? entityRows(ds, "artist") : []).map((r) => [foldText(r.name), r.ms]));
	const listened = (artist: string) => ms.get(foldText(artist)) ?? 0;
	const groups = new Map<string, AudienceGroup>();
	for (const { artist, group } of audiences) {
		const id = groupId(group);
		const key = id ?? group.toLowerCase();
		const known = groups.get(key);
		if (known) known.artists.push(artist);
		else groups.set(key, { id, name: group, artists: [artist] });
	}
	const rank = (g: AudienceGroup) => (g.id ? GROUPS.findIndex((x) => x.id === g.id) : GROUPS.length);
	for (const g of groups.values())
		g.artists = [...new Set(g.artists)].sort((a, b) => listened(b) - listened(a) || compareNames(a, b));
	return [...groups.values()].sort((a, b) => rank(a) - rank(b));
}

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
