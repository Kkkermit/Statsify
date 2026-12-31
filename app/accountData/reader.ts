/**
 * Puts the parts of an "Account data" export together from its files. Spotify documents none of them: a
 * part goes by the keys it is known to have had, and what doesn't fit is left out, not guessed at.
 */
import { baseName } from "../history/parse";
import { adInterest } from "./adInterests";
import { isObj, link, num, parseTime, rows, str } from "./fields";
import { LIBRARY_LISTS, type PartFile } from "./files";
import { findTexts, PROMPT_KEYS, readPodcasts, TASTE_KEYS, VOICE_KEYS } from "./freeText";
import { CAPS, sanitizeParts, text, uri } from "./parts";
import { Recaps, type Reading } from "./recaps";
import type {
	DatedText,
	ExportedPlaylist,
	LibraryPart,
	Parts,
	PastSearch,
	PodcastsPart,
	ProfilePart,
	SavedItem,
	SavedSong,
} from "./types";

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

/** Adds `x` while there is room: the files of a crafted export hold far more than is kept. */
function put<T>(all: T[], x: T, most = CAPS.items): void {
	if (all.length < most) all.push(x);
}
function putAt<T>(all: Map<string, T>, key: string, x: T): void {
	if (all.size < CAPS.items || all.has(key)) all.set(key, x);
}

const songId = (s: SavedSong) => s.uri ?? `${s.name}\u0001${s.artist}\u0001${s.album ?? ""}`;
const itemId = (i: SavedItem) => i.uri ?? `${i.name}\u0001${i.by ?? ""}`;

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
				into.add(songId(song), song);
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
				into.add(itemId(item), item);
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

interface PlaylistFile {
	/** Its place among the export's: 2 for "Playlist2.json". */
	place: number;
	lists: ExportedPlaylist[];
}

/** Spotify starts a new file part-way through a playlist, which then goes on, by the same name and date, in the next. */
function joinFiles(files: PlaylistFile[]): ExportedPlaylist[] {
	const all: ExportedPlaylist[] = [];
	for (const { lists } of files.sort((a, b) => a.place - b.place)) {
		const [last, next] = [all.at(-1), lists[0]];
		const goesOn = last && next.name === last.name && next.changedAt === last.changedAt;
		// The same songs again are the same file chosen twice.
		if (goesOn && next.songs.join() !== last.songs.join()) {
			all[all.length - 1] = {
				...last,
				followers: last.followers ?? next.followers,
				songs: [...last.songs, ...next.songs],
				others: last.others + next.others,
			};
			all.push(...lists.slice(1));
		} else all.push(...lists);
	}
	return all;
}

/** A playlist that two exports have is kept from the later one. */
class Playlists {
	private readonly songs = new Unique<SavedSong>();
	private readonly bySource = new Map<string | number, PlaylistFile[]>();
	private entries = 0;
	private lists = 0;

	read(json: unknown, name: string, source: string | number): boolean {
		const lists: ExportedPlaylist[] = [];
		let filled = false;
		for (const p of rows(json, "playlists")) {
			if (!isObj(p)) continue;
			const name = str(p, "name", "playlistName", "title");
			const items = [p.items, p.tracks].find((v) => Array.isArray(v));
			if (!name || !items) continue;
			// The playlists of a few exports, of which the later one's are kept.
			if (++this.lists > 4 * CAPS.playlists) break;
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
				const at = song && this.entries < CAPS.playlistSongs ? this.songs.add(songId(song), song) : null;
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
		const file = { place: Number(/\d{1,6}/.exec(baseName(name))?.[0] ?? 0), lists };
		this.bySource.set(source, [...(this.bySource.get(source) ?? []), file]);
		return true;
	}

	finish(): Parts["playlists"] {
		const latest = (lists: ExportedPlaylist[]) => lists.reduce((n, p) => Math.max(n, p.changedAt ?? 0), 0);
		const exports = [...this.bySource.values()].map(joinFiles).sort((a, b) => latest(b) - latest(a));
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
const MAX_OPENED = 20;

/**
 * Newest first. The export has a search for every pause while typing ("b", "bea", "beatles"): only the
 * last is kept, with whatever was opened on the way.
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
			for (const u of s.opened) if (last.opened.length < MAX_OPENED && !last.opened.includes(u)) last.opened.push(u);
		} else {
			last = { at: s.at, query: s.query, opened: [...new Set(s.opened)].slice(0, MAX_OPENED) };
			settled.push(last);
		}
		typed = query;
	}
	return settled.reverse();
}

export class PartsReader {
	private readonly library = new Library();
	private readonly playlists = new Playlists();
	private readonly recaps = new Recaps();
	private readonly searches: PastSearch[] = [];
	private readonly profile: ProfilePart = { joinedAt: null, followers: null, following: null, blocked: null };
	private readonly notes = new Map<string, DatedText>();
	private readonly audiences = new Map<string, string>();
	private readonly interests = new Map<string, string>();
	private readonly codes = new Set<string>();
	private readonly requests: Parts["requests"]["requests"] = [];
	private readonly podcasts: PodcastsPart = { ratings: [], comments: [] };

	/** Takes what `json`, the contents of `name`, has for its part. `source` tells one export's files from another's. */
	read(file: PartFile, name: string, json: unknown, source: string | number = 0): Reading {
		switch (file) {
			case "library":
				return this.library.read(json);
			case "playlists":
				return this.playlists.read(json, name, source);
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
				for (const n of notes) putAt(this.notes, `${n.at}|${n.text}`, n);
				return notes.length > 0;
			}
			case "prompts":
			case "voice": {
				const kind = file === "voice" ? "voice" : "prompt";
				const asked = findTexts(json, file === "voice" ? VOICE_KEYS : PROMPT_KEYS, true);
				for (const x of asked) put(this.requests, { ...x, kind });
				return asked.length > 0;
			}
			case "podcasts": {
				const { ratings, comments } = readPodcasts(json);
				for (const r of ratings) put(this.podcasts.ratings, r);
				for (const c of comments) put(this.podcasts.comments, c);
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
			const search = {
				at,
				query,
				opened: (Array.isArray(opened) ? opened.slice(0, MAX_OPENED) : []).flatMap((u) => uri(u) ?? []),
			};
			put(this.searches, search, CAPS.searchesRead);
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

	/** Only the day the account was made: the rest of the file is the person's name, email, birthday... */
	private readUser(json: unknown): boolean {
		const user = Array.isArray(json) ? json[0] : json;
		if (!isObj(user)) return false;
		const at = parseTime(user.creationTime ?? user.creationDate ?? user.createdAt);
		if (at !== null) this.profile.joinedAt = Math.min(at, this.profile.joinedAt ?? at);
		return at !== null;
	}

	private readInferences(json: unknown): boolean {
		for (const x of rows(json, "inferences")) {
			const name = isObj(x) ? str(x, "name", "inference", "segment") : text(x);
			if (!name || this.codes.has(name) || this.interests.has(name.toLowerCase())) continue;
			if (adInterest(name)) putAt(this.interests, name.toLowerCase(), name);
			else if (this.codes.size < CAPS.items) this.codes.add(name);
		}
		return this.interests.size + this.codes.size > 0;
	}

	private readMarquee(json: unknown): boolean {
		let found = false;
		for (const x of rows(json, "marquee")) {
			if (!isObj(x)) continue;
			const artist = str(x, "artistName", "artist", "name");
			const group = str(x, "segment", "group", "audience");
			if (!artist || !group) continue;
			found = true;
			putAt(this.audiences, artist, group);
		}
		return found;
	}

	/** Everything read, checked. `history`'s songs help name what a Wrapped lists as links alone. */
	finish(history: Iterable<Pick<SavedSong, "name" | "artist" | "uri">> = []): Partial<Parts> {
		const library = this.library.finish();
		const playlists = this.playlists.finish();
		const unnamed = this.recaps.unnamed();
		const items = [...library.artists, ...library.albums].map((a) => ({ name: a.name, artist: a.by, uri: a.uri }));
		if (unnamed.size)
			for (const known of [items, library.songs, playlists.songs, history])
				for (const s of known)
					for (const e of (s.uri && unnamed.get(s.uri)) || []) {
						e.name ??= s.name;
						e.artist ??= s.artist;
					}
		return sanitizeParts({
			library,
			playlists,
			searches: { searches: settledSearches(this.searches) },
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
			interests: { interests: [...this.interests.values()], codes: this.codes.size },
		});
	}
}

/** `all` without repeats: two exports can have the same file. */
const once = <T>(all: T[], key: (x: T) => string): T[] => [...new Map(all.map((x) => [key(x), x])).values()];
