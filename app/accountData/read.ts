/**
 * Reads the parts of an "Account data" export (see `types.ts`) out of its files, in the import
 * worker. Spotify documents none of them, and names, keys and shapes have changed over the years:
 * a file goes by its name, a part by the keys it is known to have had, and what doesn't fit is left
 * out rather than guessed at. Files whose name says they are private are never opened.
 */
import { baseName } from "../history/parse";
import { CAPS, sanitizeParts, text, uri } from "./parts";
import type {
	CapsuleMonth,
	DatedText,
	ExportedPlaylist,
	LibraryPart,
	Parts,
	PastSearch,
	PodcastsPart,
	PrivateKind,
	ProfilePart,
	RecapEntry,
	SavedItem,
	SavedSong,
	Wrapped,
} from "./types";

/** The files that hold a part, by what is in them. */
export type PartFile =
	| "library"
	| "playlists"
	| "searches"
	| "follow"
	| "user"
	| "inferences"
	| "marquee"
	| "capsule"
	| "wrapped"
	| "taste"
	| "prompts"
	| "voice"
	| "podcasts";

/** Only the letters of a name, so "Playlist_1 (2)" and "playlist1" are one. */
const letters = (name: string) =>
	name
		.normalize("NFKD")
		.toLowerCase()
		.replace(/[^a-z]/g, "");

/** What macOS adds beside each file it zips, under the file's own name. */
const isMacDouble = (path: string) => /(^|[\\/])(__MACOSX[\\/]|\._)/.test(path);

// Whole words of other languages too: a renamed or translated file is left alone when in doubt.
const PRIVATE: readonly [PrivateKind, RegExp][] = [
	["creator", /forartists|creator/],
	["support", /customer|support|helpcent|ticket|kundendienst|kundenservice/],
	["messages", /messag|chat|inbox|conversation|nachricht|mensaje|mensagen/],
	["location", /location|coordinates|standort|ubicacion|localisation|localizacao|posizione/],
	[
		"payments",
		/payment|purchase|invoice|receipt|billing|subscription|transaction|(credit|gift)card|zahlung|rechnung|paiement|facture|pago|pagament/,
	],
	["address", /address|adress|family|familie|famille|familia|household|^duo|direccion|indirizzo|endereco/],
	["identity", /identi[tf]|email|birth|passport|password|phonenumber|telephone|personal(data|info)|facebook/],
];

const FILES: readonly [PartFile, RegExp][] = [
	["library", /yourlibrary|^library/],
	["playlists", /^(copyof)?(my|your)?playlists?(copy)?$/],
	["searches", /search(quer|histor)|^search(es)?$/],
	["follow", /^follow/],
	["user", /^userdata/],
	["inferences", /inference/],
	["marquee", /marquee/],
	["capsule", /soundcapsule/],
	["wrapped", /wrapped/],
	["taste", /taste/],
	["podcasts", /podcasts?(interact|comment|rat(ed|ing)|review|poll|question)/],
	["voice", /voice|utterance/],
	["prompts", /prompt|^(user)?inputs?$|aiplaylist/],
];

/** Which part a file holds, from its name, or null if the name says none (or that it is private). */
export function partFile(path: string): PartFile | null {
	const name = baseName(path);
	if (!/\.json$/i.test(name) || isMacDouble(path) || privateIn(name)) return null;
	const word = letters(name.slice(0, -5));
	return FILES.find(([, pattern]) => pattern.test(word))?.[0] ?? null;
}

const privateIn = (name: string): PrivateKind | null => {
	const word = letters(name);
	return PRIVATE.find(([, pattern]) => pattern.test(word))?.[0] ?? null;
};

/** What kind of private file this is, by its name or, unless it is a file with a part, its folder's. */
export function privateKind(path: string): PrivateKind | null {
	if (isMacDouble(path) || /[\\/]$/.test(path)) return null;
	const own = privateIn(baseName(path));
	if (own || partFile(path)) return own;
	const folders = /\.json$/i.test(path) ? path.split(/[\\/]/).slice(0, -1) : [];
	return folders.map(privateIn).find((kind) => kind !== null) ?? null;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === "object" && !Array.isArray(v);

/** The array in `v`: itself, the first of `keys` holding one, or the first property that does. */
function rows(v: unknown, ...keys: string[]): unknown[] {
	if (Array.isArray(v)) return v;
	if (!isObj(v)) return [];
	for (const k of keys) if (Array.isArray(v[k])) return v[k];
	return Object.values(v).find((x) => Array.isArray(x)) ?? [];
}

/** The first of `keys` with some text in it. */
function str(x: Obj, ...keys: string[]): string | null {
	for (const k of keys) {
		const found = text(x[k]);
		if (found) return found;
	}
	return null;
}
/** The first of `keys` with a number in it, zero or more (some come as text). Rounded when checked, not here. */
function num(x: Obj, ...keys: string[]): number | null {
	for (const k of keys) {
		const v = x[k];
		const n = typeof v === "string" && /^\d{1,15}(\.\d+)?$/.test(v) ? Number(v) : v;
		if (typeof n === "number" && n >= 0 && Number.isFinite(n)) return n;
	}
	return null;
}
const link = (x: Obj, ...keys: string[]): string | null => {
	for (const k of [...keys, "uri", "spotifyUri"]) if (uri(x[k])) return x[k] as string;
	return null;
};

const DAY = /^(\d{4})-(\d\d)-(\d\d)/;
const TIME =
	/^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d)(?::(\d\d)(?:[.,](\d+))?)?)?\s*(Z|UTC|[+-]\d\d:?\d\d)?(?:\[[^\]]*\])?$/i;

/**
 * Epoch ms of a time as exports write it: ISO, with a zone's name after it ("…Z[UTC]"), "2024-03-01
 * 18:05" (all UTC), or seconds or milliseconds. A day alone is noon UTC, which is that day almost
 * everywhere.
 */
export function parseTime(v: unknown): number | null {
	if (typeof v === "string" && /^\d{9,16}$/.test(v)) return parseTime(Number(v));
	if (typeof v === "number") {
		const ms = v < 1e11 ? v * 1000 : v < 1e14 ? v : v / 1000;
		return ms >= Date.UTC(2006, 0) && ms < Date.UTC(2100, 0) ? Math.round(ms) : null;
	}
	const m = typeof v === "string" && v.length <= 80 ? TIME.exec(v.trim()) : null;
	if (!m) return null;
	const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
	const midnight = new Date(Date.UTC(year, month - 1, day));
	if (midnight.getUTCMonth() !== month - 1 || midnight.getUTCDate() !== day) return null;
	let at = midnight.getTime() + (m[4] ? Number(m[4]) : 12) * 3_600_000;
	at += Number(m[5] ?? 0) * 60_000 + Number(m[6] ?? 0) * 1000 + Number((m[7] ?? "0").slice(0, 3).padEnd(3, "0"));
	const zone = /^([+-])(\d\d):?(\d\d)$/.exec(m[8] ?? "");
	if (zone) at -= Number(`${zone[1]}1`) * (Number(zone[2]) * 60 + Number(zone[3])) * 60_000;
	return parseTime(at);
}

/** Entries once each, in the order they came. */
class Unique<T> {
	readonly items: T[] = [];
	private readonly index = new Map<string, number>();
	/** Where `item` is, or null when there's no room for it. */
	add(key: string, item: T): number | null {
		const at = this.index.get(key);
		if (at !== undefined) return at;
		if (this.items.length >= CAPS.items) return null;
		this.index.set(key, this.items.length);
		return this.items.push(item) - 1;
	}
}

const songKey = (s: SavedSong) => s.uri ?? `${s.name}\u0001${s.artist}\u0001${s.album ?? ""}`;
const itemKey = (i: SavedItem) => i.uri ?? `${i.name}\u0001${i.by ?? ""}`;

function readSong(x: unknown): SavedSong | null {
	if (!isObj(x)) return null;
	const name = str(x, "trackName", "track", "name", "title");
	return name
		? {
				name,
				artist: str(x, "artistName", "artist") ?? "Unknown artist",
				album: str(x, "albumName", "album"),
				uri: link(x, "trackUri", "trackURI"),
			}
		: null;
}

function readItem(x: unknown, names: string[], by: string[]): SavedItem | null {
	if (!isObj(x)) return null;
	const name = str(x, ...names);
	return name ? { name, by: str(x, ...by), uri: link(x) } : null;
}

/** Whether anything in a file was recognised: "partly" when one of its lists wasn't. */
type Reading = boolean | "partly";

const LIBRARY_LISTS = ["tracks", "albums", "shows", "episodes", "bannedTracks", "artists", "bannedArtists"];

class Library {
	private readonly songs = new Unique<SavedSong>();
	private readonly hiddenSongs = new Unique<SavedSong>();
	private readonly lists = {
		albums: new Unique<SavedItem>(),
		artists: new Unique<SavedItem>(),
		shows: new Unique<SavedItem>(),
		episodes: new Unique<SavedItem>(),
		hiddenArtists: new Unique<SavedItem>(),
	};

	read(json: unknown): Reading {
		if (!isObj(json)) return false;
		const listed = LIBRARY_LISTS.filter((key) => Array.isArray(json[key]) && json[key].length);
		const read = new Set<string>();
		for (const [key, into] of [
			["tracks", this.songs],
			["bannedTracks", this.hiddenSongs],
		] as const)
			for (const x of Array.isArray(json[key]) ? json[key] : []) {
				const song = readSong(x);
				if (!song) continue;
				into.add(songKey(song), song);
				read.add(key);
			}
		for (const [key, into, names, by] of [
			["albums", this.lists.albums, ["albumName", "album", "name"], ["artistName", "artist"]],
			["artists", this.lists.artists, ["artistName", "artist", "name"], []],
			["shows", this.lists.shows, ["showName", "name", "show"], ["publisher"]],
			["episodes", this.lists.episodes, ["episodeName", "name", "episode"], ["showName", "show"]],
			["bannedArtists", this.lists.hiddenArtists, ["artistName", "artist", "name"], []],
		] as const)
			for (const x of Array.isArray(json[key]) ? json[key] : []) {
				const item = readItem(x, [...names], [...by]);
				if (!item) continue;
				into.add(itemKey(item), item);
				read.add(key);
			}
		return read.size > 0 && read.size < listed.length ? "partly" : read.size > 0;
	}

	finish(): LibraryPart {
		const { albums, artists, shows, episodes, hiddenArtists } = this.lists;
		return {
			songs: this.songs.items,
			albums: albums.items,
			artists: artists.items,
			shows: shows.items,
			episodes: episodes.items,
			hiddenSongs: this.hiddenSongs.items,
			hiddenArtists: hiddenArtists.items,
		};
	}
}

/** Playlists from any number of files, and of exports: a playlist that two exports have is kept from the later one. */
class Playlists {
	private readonly songs = new Unique<SavedSong>();
	private readonly bySource = new Map<number, ExportedPlaylist[]>();
	private entries = 0;

	read(json: unknown, source: number): boolean {
		const lists: ExportedPlaylist[] = [];
		let filled = false;
		for (const p of rows(json, "playlists")) {
			if (!isObj(p)) continue;
			const name = str(p, "name", "playlistName", "title");
			const items = [p.items, p.tracks].find((v) => Array.isArray(v));
			if (!name || !items) continue;
			filled ||= items.length > 0;
			const list: ExportedPlaylist = {
				name,
				changedAt: parseTime(p.lastModifiedDate ?? p.lastModified ?? p.modifiedAt),
				followers: num(p, "numberOfFollowers", "followers"),
				songs: [],
				others: 0,
			};
			lists.push(list);
			for (const x of items) {
				if (!isObj(x)) continue;
				const song = readSong(isObj(x.track) ? x.track : x);
				const at = song && this.entries < CAPS.playlistSongs ? this.songs.add(songKey(song), song) : null;
				if (at !== null) {
					list.songs.push(at);
					this.entries++;
				}
				// Episodes, audiobooks, local files; not a song that has gone, whose entry is empty.
				else if (song || [x.episode, x.audiobook, x.localTrack].some((v) => v)) list.others++;
			}
		}
		// Songs written some other way would make every playlist look empty.
		if (!lists.length || (filled && !lists.some((p) => p.songs.length || p.others))) return false;
		this.bySource.set(source, [...(this.bySource.get(source) ?? []), ...lists]);
		return true;
	}

	finish(): Parts["playlists"] {
		const latest = (lists: ExportedPlaylist[]) => lists.reduce((n, p) => Math.max(n, p.changedAt ?? 0), 0);
		const exports = [...this.bySource.values()].sort((a, b) => latest(b) - latest(a));
		const lists: ExportedPlaylist[] = [];
		const taken = new Set<string>();
		const same = new Set<string>();
		for (const one of exports) {
			for (const p of one) {
				// The same file chosen twice. Two playlists of one export can share a name.
				const all = `${p.name}\u0001${p.changedAt}\u0001${p.others}\u0001${p.songs.join()}`;
				if (taken.has(p.name) || same.has(all)) continue;
				same.add(all);
				lists.push(p);
			}
			for (const p of one) taken.add(p.name);
		}
		return { songs: this.songs.items, lists };
	}
}

/** The longest pause between two keystrokes of one search. */
const TYPING_MS = 5_000;
const OPENED = 20;

/**
 * Searches as they were meant, newest first. The export has one for every pause while typing ("b",
 * "bea", "beatles"): those become the last, with whatever was opened on the way.
 */
export function settledSearches(all: PastSearch[]): PastSearch[] {
	const settled: PastSearch[] = [];
	let last: PastSearch | undefined;
	let typed = "";
	for (const s of [...all].sort((a, b) => a.at - b.at || a.query.length - b.query.length)) {
		const query = s.query.toLowerCase();
		// Deleting letters counts as typing: "beatlse", "beatl", "beatles".
		if (last && s.at - last.at <= TYPING_MS && (query.startsWith(typed) || typed.startsWith(query))) {
			last.at = s.at;
			last.query = s.query;
			for (const u of s.opened) if (last.opened.length < OPENED && !last.opened.includes(u)) last.opened.push(u);
		} else {
			last = { at: s.at, query: s.query, opened: [...new Set(s.opened)].slice(0, OPENED) };
			settled.push(last);
		}
		typed = query;
	}
	return settled.reverse();
}

type EntryKind = "song" | "artist" | "genre";
const ENTRY_NAMES: Record<EntryKind, string[]> = {
	song: ["trackName", "track", "name", "title"],
	artist: ["artistName", "artist", "name"],
	genre: ["genre", "genreName", "name"],
};

/** A song, artist or genre of a recap: an object, a URI or a name alone. */
function readEntry(x: unknown, kind: EntryKind): RecapEntry | null {
	if (!isObj(x)) {
		const alone = uri(x);
		const name = alone ? null : text(x);
		return alone || name ? { name, artist: null, uri: alone, streams: null, ms: null } : null;
	}
	const seconds = num(x, "secondsPlayed", "seconds_played");
	const e: RecapEntry = {
		name: str(x, ...ENTRY_NAMES[kind]),
		artist: kind === "song" ? str(x, "artistName", "artist") : null,
		uri: link(x, `${kind === "song" ? "track" : "artist"}Uri`, `${kind === "song" ? "track" : "artist"}URI`),
		streams: num(x, "streamCount", "streamcount", "count", "playCount", "streams"),
		ms: num(x, "msPlayed", "ms_played", "milliseconds") ?? (seconds === null ? null : seconds * 1000),
	};
	return e.name || e.uri ? e : null;
}
const readEntries = (v: unknown, kind: EntryKind, ...keys: string[]): RecapEntry[] =>
	rows(v, ...keys)
		.slice(0, CAPS.top)
		.flatMap((x) => readEntry(x, kind) ?? []);

/** How much a recap says, to keep the fuller of two for one year or month. */
const said = (r: { topSongs: unknown[]; topArtists: unknown[]; topGenres: unknown[]; ms: number | null }) =>
	r.topSongs.length + r.topArtists.length + r.topGenres.length + (r.ms === null ? 0 : 1);

class Recaps {
	private readonly wrapped = new Map<number, Wrapped>();
	private readonly months = new Map<string, CapsuleMonth>();

	/** Wrapped2024.json: the year is in its name, or in the day with the most listening. */
	readWrapped(name: string, json: unknown): boolean {
		if (!isObj(json)) return false;
		const part = (v: unknown): Obj => (isObj(v) ? v : {});
		const [artists, tracks, genres] = [part(json.topArtists), part(json.topTracks), part(json.topGenres)];
		const metrics = part(json.yearlyMetrics);
		const day = DAY.exec(str(metrics, "mostListenedDay", "topDay") ?? "");
		const year = /20\d\d/.exec(baseName(name))?.[0] ?? day?.[1] ?? num(json, "year");
		if (!year || Number(year) < 2015 || Number(year) > 2100) return false;
		const minutes = num(metrics, "mostListenedDayMinutes");
		const total = num(metrics, "totalMinutesListened", "minutesListened");
		const w: Wrapped = {
			year: Number(year),
			ms: num(metrics, "totalMsListened", "msListened") ?? (total === null ? null : total * 60_000),
			topSongs: readEntries(json.topTracks, "song", "topTracks"),
			topArtists: readEntries(json.topArtists, "artist", "topArtists"),
			topGenres: readEntries(json.topGenres, "genre", "topGenres").flatMap((g) => g.name ?? []),
			songs: num(tracks, "distinctTracksPlayed", "numUniqueTracks"),
			artists: num(artists, "numUniqueArtists", "distinctArtistsPlayed"),
			genres: num(genres, "totalNumGenres", "numGenres"),
			topDay: day ? { day: day[0], ms: minutes === null ? null : minutes * 60_000 } : null,
		};
		if (!said(w) && w.songs === null && w.artists === null && w.genres === null && !w.topDay) return false;
		const before = this.wrapped.get(w.year);
		if (!before || said(w) > said(before)) this.wrapped.set(w.year, w);
		return true;
	}

	readCapsule(json: unknown): boolean {
		const dates = new Map<string, string>();
		const months: CapsuleMonth[] = [];
		for (const x of rows(json, "stats")) {
			if (!isObj(x)) continue;
			const date = str(x, "date", "month") ?? "";
			const month = /^\d{4}-\d\d/.exec(date)?.[0];
			if (!month) continue;
			// Two in a month are weeks or days, whose figures aren't the month's.
			if ((dates.get(month) ?? date) !== date) return false;
			dates.set(month, date);
			const seconds = num(x, "secondsPlayed", "seconds_played");
			const m: CapsuleMonth = {
				month,
				streams: num(x, "streamCount", "streamcount", "streams"),
				ms: num(x, "msPlayed") ?? (seconds === null ? null : seconds * 1000),
				topSongs: readEntries(x.topTracks ?? x.topSongs, "song"),
				topArtists: readEntries(x.topArtists, "artist"),
				topGenres: readEntries(x.topGenres, "genre"),
			};
			if (said(m) || m.streams !== null) months.push(m);
		}
		for (const m of months) {
			const before = this.months.get(m.month);
			if (!before || said(m) > said(before)) this.months.set(m.month, m);
		}
		return months.length > 0;
	}

	/** The entries that are a URI alone, by it. */
	unnamed(): Map<string, RecapEntry[]> {
		const out = new Map<string, RecapEntry[]>();
		for (const r of [...this.wrapped.values(), ...this.months.values()])
			for (const e of [...r.topSongs, ...r.topArtists])
				if (e.uri && !e.name) {
					const same = out.get(e.uri);
					if (same) same.push(e);
					else out.set(e.uri, [e]);
				}
		return out;
	}

	finish(): Parts["recaps"] {
		return { wrapped: [...this.wrapped.values()], months: [...this.months.values()] };
	}
}

// The files below have shapes nobody has written down: the texts in them are found by the names
// their keys are likely to have, a few levels deep, with the time beside them. Better none than the
// wrong ones: what Spotify answered, or a device's name, isn't what the user said.

/** How far into such a file to look, and at how many values. */
const DEPTH = 6;
const VISITS = 1_000_000;

const PROMPT_KEYS = [
	"prompt",
	"userprompt",
	"prompttext",
	"input",
	"userinput",
	"inputtext",
	"query",
	"request",
	"text",
	"message",
	"content",
	"value",
];
const VOICE_KEYS = [
	"utterance",
	"transcribedutterance",
	"transcript",
	"transcription",
	"transcribedtext",
	"recognizedtext",
	"command",
	"query",
	"text",
	"input",
	"content",
	"value",
];
const TASTE_KEYS = [
	"summary",
	"tasteprofile",
	"profile",
	"description",
	"note",
	"usernote",
	"text",
	"content",
	"body",
	"message",
	"value",
];
const COMMENT_KEYS = [
	"comment",
	"commenttext",
	"reply",
	"answer",
	"response",
	"text",
	"body",
	"content",
	"message",
	"review",
	"selectedoption",
];
/** The keys above that don't tell what they hold: a prompt's "text" is the prompt, its answer's isn't. */
const VAGUE = new Set([
	"text",
	"content",
	"value",
	"message",
	"body",
	"description",
	"profile",
	"query",
	"request",
	"command",
]);
/** Where in a file a value is: under one of the keys above, in one of the file's records, or in some detail of a record. */
type Place = "words" | "record" | "detail";
/** The `keys` to go by there: in a detail, only those that tell. */
const keysAt = (place: Place, keys: string[]) => (place === "detail" ? keys.filter((k) => !VAGUE.has(k)) : keys);

const TIME_KEYS = ["timestamp", "createdat", "creationtime", "creationdate", "created", "time", "date", "datetime"];

/** Keys met so far, as `byKey` has them: every record of a file has the same ones. */
const keyNames = new Map<string, string>();
function keyName(k: string): string {
	let name = keyNames.get(k);
	if (name === undefined) {
		name = letters(k.slice(0, 60)).replace(/ies$/, "y").replace(/s$/, "");
		if (keyNames.size < 1_000) keyNames.set(k, name);
	}
	return name;
}

/** An object's values by the letters of their keys, a plural as its singular. */
function byKey(x: Obj): Map<string, unknown> {
	const out = new Map<string, unknown>();
	for (const k of Object.keys(x)) if (!out.has(keyName(k))) out.set(keyName(k), x[k]);
	return out;
}

function timeIn(keys: Map<string, unknown>): number | null {
	for (const k of TIME_KEYS) {
		const at = parseTime(keys.get(k));
		if (at !== null) return at;
	}
	for (const [k, v] of keys) {
		const at = /(time|date|at|timestamp)$/.test(k) ? parseTime(v) : null;
		if (at !== null) return at;
	}
	return null;
}

/** Words someone can read: not a link, an id, a date or a code. */
function readable(v: unknown): string | null {
	const s = text(v, CAPS.long);
	if (!s || !/\p{L}/u.test(s) || /^(spotify:|https?:)\S*$/i.test(s)) return null;
	if (/^[\w+/=-]{16,}$/.test(s) && /\d/.test(s)) return null;
	return parseTime(s) === null ? s : null;
}

/**
 * The texts in `root` under one of `keys` (likeliest first), each with the time nearest to it. With
 * `each`, one per record, as someone's request is; without, every one, as a summary with notes has.
 */
function findTexts(root: unknown, keys: string[], each: boolean): DatedText[] {
	const found: DatedText[] = [];
	let visits = 0;
	const visit = (v: unknown, at: number | null, place: Place, depth: number): void => {
		if (depth > DEPTH || ++visits > VISITS) return;
		if (Array.isArray(v)) for (const x of v) visit(x, at, place, depth + 1);
		else if (!isObj(v)) {
			const words = place === "words" ? readable(v) : null;
			if (words) found.push({ text: words, at });
		} else {
			// What Spotify answered isn't what was asked.
			if (/^(assistant|system|model|bot|ai|dj|spotify)$/i.test(str(v, "role", "sender", "author") ?? "")) return;
			const own = byKey(v);
			let when = timeIn(own);
			if (when === null) for (const x of own.values()) if (when === null && isObj(x)) when = timeIn(byKey(x));
			when ??= at;
			const before = found.length;
			const known = keysAt(place, keys);
			for (const k of known) {
				if (own.has(k)) visit(own.get(k), when, "words", depth + 1);
				if (each && found.length > before) return;
			}
			// The records are in the file's lists, unless it is one itself.
			const listed = depth === 0 && found.length === before ? "record" : "detail";
			for (const [k, x] of own)
				if (x !== null && typeof x === "object" && !known.includes(k))
					visit(x, when, Array.isArray(x) ? listed : "detail", depth + 1);
		}
	};
	visit(root, null, "words", 0);
	return found;
}

const SHOW_KEYS = ["show", "showname", "showtitle", "podcast", "podcastname", "podcasttitle"];
const EPISODE_KEYS = ["episode", "episodename", "episodetitle"];
const RATING_KEYS = ["rating", "star", "starrating", "ratingvalue", "score"];

/** The name under one of `keys`, which may hold a whole show or episode. */
function nameIn(own: Map<string, unknown>, keys: string[]): string | null {
	for (const k of keys) {
		const v = own.get(k);
		const name = readable(isObj(v) ? str(v, "name", "title", "showName", "episodeName") : v);
		if (name) return name;
	}
	return null;
}

/** A rating, which may be an object too. */
function starsIn(own: Map<string, unknown>): number | null {
	for (const k of RATING_KEYS) {
		const v = own.get(k);
		const stars = num(isObj(v) ? v : { value: v }, "value", "stars", "rating", "score");
		if (stars !== null) return stars;
	}
	return null;
}

/** Podcast interactivity: the ratings, and what was written, wherever they are in the file. */
function readPodcasts(root: unknown): PodcastsPart {
	const out: PodcastsPart = { ratings: [], comments: [] };
	let visits = 0;
	type About = { show: string | null; episode: string | null; at: number | null };
	const visit = (v: unknown, about: About, place: Place, depth: number): void => {
		if (depth > DEPTH || ++visits > VISITS) return;
		if (Array.isArray(v)) for (const x of v) visit(x, about, place, depth + 1);
		else if (!isObj(v)) {
			const words = place === "words" ? readable(v) : null;
			if (words) out.comments.push({ text: words, ...about });
		} else {
			const own = byKey(v);
			const here: About = {
				show: nameIn(own, SHOW_KEYS) ?? about.show,
				episode: nameIn(own, EPISODE_KEYS) ?? about.episode,
				at: timeIn(own) ?? about.at,
			};
			const stars = starsIn(own);
			const rated = here.show ?? nameIn(own, ["name", "title"]);
			// 0.8 is on some other scale.
			if (stars && stars <= 5 && Number.isInteger(stars) && rated)
				out.ratings.push({ show: rated, stars, at: here.at });
			const known = keysAt(place, COMMENT_KEYS);
			const words = known.reduce<string | null>((w, k) => w ?? readable(own.get(k)), null);
			if (words) {
				// Any other words in the record are someone else's: the replies, a poll's other answers.
				out.comments.push({ text: words, ...here });
				return;
			}
			const listed = depth === 0 ? "record" : "detail";
			for (const [k, x] of own)
				if (x !== null && typeof x === "object")
					visit(x, here, known.includes(k) ? "words" : Array.isArray(x) ? listed : "detail", depth + 1);
		}
	};
	visit(root, { show: null, episode: null, at: null }, "record", 0);
	return out;
}

/**
 * An ad segment in words: "1P_Custom_Coffee_Drinkers_UK_21Aug2023" is "Coffee Drinkers UK". Null for
 * an id nobody can read.
 */
export function interestName(raw: unknown): string | null {
	let s = text(raw);
	if (!s) return null;
	if (/^\S+_\S+$/.test(s))
		s = s
			.replace(/^[123]P_/i, "")
			.replace(/^Custom_/i, "")
			.replace(/(_\d{1,2}[A-Za-z]{3}\d{2,4}|_Q[1-4]_?\d{4}|_\d{4}[_-]\d\d[_-]\d\d|_20\d{6})+$/, "")
			.replace(/_+/g, " ")
			.trim();
	return /\p{L}{3}/u.test(s) && readable(s) ? s : null;
}

/** The parts found in any number of files, and of exports. */
export class PartsReader {
	private readonly library = new Library();
	private readonly playlists = new Playlists();
	private readonly recaps = new Recaps();
	private readonly searches: PastSearch[] = [];
	private readonly profile: ProfilePart = { joinedAt: null, followers: null, following: null, blocked: null };
	private readonly notes = new Map<string, DatedText>();
	private readonly audiences = new Map<string, string>();
	private readonly interests = new Map<string, string>();
	private readonly requests: Parts["requests"]["requests"] = [];
	private readonly podcasts: PodcastsPart = { ratings: [], comments: [] };

	/**
	 * Take what `json`, the contents of `name`, has for its part. False when there was nothing to
	 * recognise in it. `source` tells the files of one export from another's.
	 */
	read(file: PartFile, name: string, json: unknown, source = 0): Reading {
		switch (file) {
			case "library":
				return this.library.read(json);
			case "playlists":
				return this.playlists.read(json, source);
			case "wrapped":
				return this.recaps.readWrapped(name, json);
			case "capsule":
				return this.recaps.readCapsule(json);
			case "searches":
				return this.readSearches(json);
			case "follow":
				return this.readFollow(json);
			case "user":
				return this.readUser(json);
			case "inferences":
				return this.readInferences(json);
			case "marquee":
				return this.readMarquee(json);
			case "taste": {
				const notes = findTexts(json, TASTE_KEYS, false);
				for (const n of notes) this.notes.set(`${n.at}|${n.text}`, n);
				return notes.length > 0;
			}
			case "prompts":
			case "voice": {
				const kind = file === "voice" ? "voice" : "prompt";
				const asked = findTexts(json, file === "voice" ? VOICE_KEYS : PROMPT_KEYS, true);
				for (const x of asked) this.requests.push({ ...x, kind });
				return asked.length > 0;
			}
			case "podcasts": {
				const { ratings, comments } = readPodcasts(json);
				for (const r of ratings) this.podcasts.ratings.push(r);
				for (const c of comments) this.podcasts.comments.push(c);
				return ratings.length + comments.length > 0;
			}
		}
	}

	private readSearches(json: unknown): boolean {
		let found = false;
		for (const x of rows(json, "searchQueries", "searches")) {
			if (!isObj(x)) continue;
			const query = str(x, "searchQuery", "query", "searchTerm", "term");
			const at = parseTime(x.searchTime ?? x.timestamp ?? x.time ?? x.date);
			if (!query || at === null) continue;
			found = true;
			const opened = x.searchInteractionURIs ?? x.searchInteractionUris ?? x.interactionURIs;
			this.searches.push({
				at,
				query,
				opened: (Array.isArray(opened) ? opened.slice(0, OPENED) : []).flatMap((u) => uri(u) ?? []),
			});
		}
		return found;
	}

	/** Counts alone: the names are other people's. */
	private readFollow(json: unknown): boolean {
		if (!isObj(json)) return false;
		const size = (v: unknown) => (Array.isArray(v) ? v.length : null);
		const now = {
			followers: num(json, "followerCount", "followersCount", "followers") ?? size(json.userIsFollowedBy),
			following: num(json, "followingUsersCount", "followingCount", "following") ?? size(json.userIsFollowing),
			blocked: num(json, "dismissingUsersCount", "blockedUsersCount", "blocked") ?? size(json.userIsBlocking),
		};
		this.profile.followers = now.followers ?? this.profile.followers;
		this.profile.following = now.following ?? this.profile.following;
		this.profile.blocked = now.blocked ?? this.profile.blocked;
		return Object.values(now).some((v) => v !== null);
	}

	/** The day the account was made. The rest of the file (name, address, birthday...) is never looked at. */
	private readUser(json: unknown): boolean {
		const user = Array.isArray(json) ? json[0] : json;
		if (!isObj(user)) return false;
		const at = parseTime(user.creationTime ?? user.creationDate ?? user.createdAt);
		if (at !== null) this.profile.joinedAt = Math.min(at, this.profile.joinedAt ?? at);
		return at !== null;
	}

	private readInferences(json: unknown): boolean {
		let found = false;
		for (const x of rows(json, "inferences")) {
			const name = interestName(isObj(x) ? str(x, "name", "inference", "segment") : x);
			if (!name) continue;
			found = true;
			const key = name.toLowerCase();
			if (!this.interests.has(key)) this.interests.set(key, name);
		}
		return found;
	}

	private readMarquee(json: unknown): boolean {
		let found = false;
		for (const x of rows(json, "marquee")) {
			if (!isObj(x)) continue;
			const artist = str(x, "artistName", "artist", "name");
			const group = str(x, "segment", "group", "audience");
			if (!artist || !group) continue;
			found = true;
			this.audiences.set(artist, group);
		}
		return found;
	}

	/**
	 * Everything read, checked and within limits. `history`: songs of the listening history, which
	 * with the library's and the playlists' name what a Wrapped lists as links alone.
	 */
	finish(history: Iterable<Pick<SavedSong, "name" | "artist" | "uri">> = []): Partial<Parts> {
		const library = this.library.finish();
		const playlists = this.playlists.finish();
		const unnamed = this.recaps.unnamed();
		const artists = library.artists.map((a) => ({ name: a.name, artist: null, uri: a.uri }));
		if (unnamed.size)
			for (const known of [artists, library.songs, playlists.songs, history])
				for (const s of known)
					for (const e of (s.uri && unnamed.get(s.uri)) || []) {
						e.name ??= s.name;
						e.artist ??= s.artist;
					}
		return sanitizeParts({
			library,
			playlists,
			searches: { searches: settledSearches(this.searches).slice(0, CAPS.searches) },
			recaps: this.recaps.finish(),
			taste: {
				notes: [...this.notes.values()],
				audiences: [...this.audiences].map(([artist, group]) => ({ artist, group })),
			},
			profile: this.profile,
			requests: { requests: once(this.requests, (r) => `${r.kind}|${r.at}|${r.text}`) },
			podcasts: {
				ratings: once(this.podcasts.ratings, (r) => `${r.at}|${r.show}`),
				comments: once(this.podcasts.comments, (c) => `${c.at}|${c.text}`),
			},
			interests: { interests: [...this.interests.values()] },
		});
	}
}

/** `all` without repeats (the same file in two exports). */
const once = <T>(all: T[], key: (x: T) => string): T[] => [...new Map(all.map((x) => [key(x), x])).values()];

/**
 * Which part some JSON holds, for a file whose name doesn't say. Only shapes nothing else has; the
 * ones found by their likely keys aren't among them.
 */
export function partFileByShape(json: unknown): PartFile | null {
	if (Array.isArray(json)) {
		const x: unknown = json.find((v) => isObj(v));
		if (!isObj(x)) return null;
		if ("searchQuery" in x && "searchTime" in x) return "searches";
		return "artistName" in x && "segment" in x ? "marquee" : null;
	}
	if (!isObj(json)) return null;
	if (Array.isArray(json.playlists)) return "playlists";
	if (Array.isArray(json.inferences)) return "inferences";
	if (LIBRARY_LISTS.filter((k) => Array.isArray(json[k])).length >= 3) return "library";
	if ("dismissingUsersCount" in json || ("userIsFollowing" in json && "userIsFollowedBy" in json)) return "follow";
	if ("yearlyMetrics" in json && ("topTracks" in json || "topArtists" in json)) return "wrapped";
	const month: unknown = Array.isArray(json.stats) ? json.stats[0] : null;
	return isObj(month) && "date" in month && "topTracks" in month ? "capsule" : null;
}

/** Whether a file has anything in it at all: an export has files that are only empty lists. */
export function hasContent(v: unknown, depth = 4): boolean {
	if (Array.isArray(v)) return v.length > 0;
	if (!isObj(v)) return v !== null && v !== undefined && v !== "";
	return depth > 0 && Object.values(v).some((x) => hasContent(x, depth - 1));
}
