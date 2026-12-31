/**
 * Pictures, names and genres for the songs, albums and artists of the listening history, which has
 * links at most. Development Mode apps can't look things up in batches, so what no answer already here
 * holds (`answers.ts`) is asked for one track (and from it the artist) at a time, only for what is on
 * screen, and kept (`artCache.ts`).
 */
import { useEffect, useSyncExternalStore, type RefCallback } from "react";
import type { CoverSource } from "../analytics/entities";
import { AuthError, currentSession, useAuth } from "../spotify/auth";
import { SpotifyError } from "../spotify/client";
import * as api from "../spotify/endpoints";
import { onRateLimit, type Urgency } from "../spotify/pace";
import { fetchTopArtists, fetchTopTracks } from "../spotify/queries";
import type { AlbumRef, Artist, SpotifyImage, Track } from "../spotify/types";
import { answeredAlbum, answeredArtist, answeredTrack, onArtists, pageAsking } from "./answers";
import { deleteArt, emptyArt, nameKey, readArt, writeArt } from "./artCache";
import { useNearScreen } from "./nearScreen";

type ArtSubject =
	/** `album`: the song that stands for the album's cover (`albumCover`), looked up before this one. */
	| { kind: "track" | "album"; uri: string | null | undefined; image?: string | null; album?: CoverSource | null }
	| { kind: "artist"; name: string; uri: string | null | undefined };

/** How long before a missing picture is looked for again. */
const MISS_TTL = 7 * 86_400_000;
const CONCURRENCY = 3;

type Kind = "track" | "artist" | "album";

interface Lookup {
	kind: Kind;
	id: string;
	/** Names and genres go before pictures: a row has nothing to say without them. */
	urgency: Urgency;
	/** How many rows still wait for it: with none left (scrolled past, or another page) it's never asked for. */
	wanted: number;
}

let cache = emptyArt();
let loaded = false;
let version = 0;
const listeners = new Set<() => void>();
/** Lookups that failed, other than for "not found", and whether Spotify's rate limit was why. */
const failed = new Map<string, boolean>();
/** Lookups waiting their turn, in the order they were first wanted. */
const queue = new Map<string, Lookup>();
const out = new Set<string>();
/** Artists' names looked for among the answers already here. */
const soughtNames = new Set<string>();
/**
 * Goes up with every new session: a lookup still out when its own ends must neither fill the next
 * one's cache nor count against its CONCURRENCY.
 */
let artSession = 0;
let saveTimer = 0;

function ensureLoaded() {
	if (loaded) return;
	loaded = true;
	if (!isDemo()) cache = readArt();
}

function isDemo(): boolean {
	return useAuth.getState().status === "demo";
}

function notify() {
	version++;
	listeners.forEach((l) => l());
}

function changed() {
	notify();
	// The demo's pictures are generated.
	if (isDemo()) return;
	window.clearTimeout(saveTimer);
	saveTimer = window.setTimeout(() => writeArt(cache), 1_500);
}

/** Failed lookups are made again once the connection, or Spotify's patience, is back. */
function forgetFailures(rateLimitedOnly = false) {
	const before = failed.size;
	for (const [key, rateLimited] of failed) if (rateLimited || !rateLimitedOnly) failed.delete(key);
	if (failed.size !== before) notify();
}
if (typeof window !== "undefined") window.addEventListener("online", () => forgetFailures());
onRateLimit((wait) => wait === null && forgetFailures(true));
// Plays imported without links have no other way to a photo.
onArtists(() => {
	if (!soughtNames.size) return;
	soughtNames.clear();
	notify();
});

export function resetArtSession(): void {
	window.clearTimeout(saveTimer);
	cache = emptyArt();
	loaded = false;
	failed.clear();
	soughtNames.clear();
	artSession++;
	queue.clear();
	out.clear();
	topLists = "not asked";
	notify();
}

// Not reset by the app's session boundary, which would bring this module into the start-up code.
useAuth.subscribe((state, previous) => {
	if (state.status !== previous.status || state.session !== previous.session) resetArtSession();
});

export function clearArtCache(): void {
	cache = emptyArt();
	failed.clear();
	soughtNames.clear();
	deleteArt();
	notify();
}

const imageLinks = (images: SpotifyImage[]): string[] => {
	if (!images.length) return [];
	const sorted = [...images].sort((a, b) => (a.width ?? 0) - (b.width ?? 0));
	const small = sorted.find((i) => (i.width ?? 0) >= 160) ?? sorted[sorted.length - 1];
	const large = sorted[sorted.length - 1];
	return small.url === large.url ? [small.url] : [small.url, large.url];
};

const asImages = (links: string[]): SpotifyImage[] =>
	links.map((url, i) => ({
		url,
		width: i === 0 && links.length > 1 ? 300 : 640,
		height: i === 0 && links.length > 1 ? 300 : 640,
	}));

/** The kind and id of a link, or null for one with nothing to look up (an episode's, a local file's). */
function linkOf(uri: string | null | undefined): { kind: Kind; id: string } | null {
	const m = /^spotify:(track|artist|album):([A-Za-z0-9]{8,40})$/.exec(uri ?? "");
	return m && { kind: m[1] as Kind, id: m[2] };
}

const idIn = (kind: Kind) => (uri: string | null | undefined): string | null => {
	const link = linkOf(uri);
	return link?.kind === kind ? link.id : null;
};
/** The id in a `spotify:track:` link, or null for any other. */
export const trackIdOf = idIn("track");
/** The id in a `spotify:artist:` link, or null for any other. */
export const artistIdIn = idIn("artist");
const albumIdIn = idIn("album");

const idsAndNames = (artists: { id: string; name: string }[]) => artists.filter((a) => a.id).map((a): [string, string] => [a.id, a.name]);

/** How each kind is found among the answers already here, asked for, and kept (null: Spotify has none). */
const kinds = {
	track: {
		answered: answeredTrack,
		ask: (id: string, urgency: Urgency) => api.getTrack(id, urgency),
		keep: (id: string, t: Track | null) => {
			cache.tracks[id] = { img: t ? imageLinks(t.album.images) : [], artists: t ? idsAndNames(t.artists) : [], album: t?.album.id || undefined, name: t?.name ?? "", at: Date.now() };
			for (const a of t?.artists ?? []) if (a.id) cache.names[nameKey(a.name)] = a.id;
		},
	},
	artist: {
		answered: (id: string) => answeredArtist((a) => a.id === id),
		ask: (id: string, urgency: Urgency) => pageAsking<Artist>("artist", id) ?? api.getArtist(id, urgency),
		keep: (id: string, a: Artist | null) => {
			cache.artists[id] = { img: a ? imageLinks(a.images) : [], genres: a ? a.genres.slice(0, 12).map((g) => g.slice(0, 60)) : [], name: a?.name ?? "", at: Date.now() };
		},
	},
	album: {
		answered: answeredAlbum,
		ask: (id: string, urgency: Urgency): Promise<AlbumRef> => pageAsking<AlbumRef>("album", id) ?? api.getAlbumRef(id, urgency),
		keep: (id: string, a: AlbumRef | null) => {
			cache.albums[id] = { img: a ? imageLinks(a.images) : [], name: a?.name ?? "", artists: a ? idsAndNames(a.artists) : [], at: Date.now() };
		},
	},
} as const;

/** Takes it from an answer already here, if there is one. */
function takeAnswered(kind: Kind, id: string): boolean {
	const found = kinds[kind].answered(id);
	if (found) (kinds[kind].keep as (id: string, found: unknown) => void)(id, found);
	return Boolean(found);
}

const DONE = () => undefined;

/** Wants a lookup made. Returns what to call when it no longer is. */
function lookUp(kind: Kind, id: string, urgency: Urgency = "background"): () => void {
	const key = `${kind}:${id}`;
	if (failed.has(key) || out.has(key)) return DONE;
	let entry = queue.get(key);
	if (!entry) {
		if (takeAnswered(kind, id)) {
			changed();
			return DONE;
		}
		entry = { kind, id, urgency, wanted: 0 };
		queue.set(key, entry);
	} else if (urgency !== "background") entry.urgency = urgency;
	entry.wanted++;
	// Once every row of this render has said what it wants.
	queueMicrotask(pump);
	return () => {
		entry.wanted--;
	};
}

/**
 * Long lists ask for the year's top songs and artists first: two requests that answer up to a hundred
 * of theirs, which would otherwise be made one at a time.
 */
const LONG_LIST = 8;
let topLists: "not asked" | "asked" | "here" = "not asked";

async function askTopLists(): Promise<void> {
	topLists = "asked";
	const epoch = artSession;
	await Promise.allSettled([fetchTopTracks("long_term"), fetchTopArtists("long_term")]);
	if (epoch !== artSession) return;
	topLists = "here";
	soughtNames.clear();
	notify();
	pump();
}

function pump() {
	if (topLists === "asked") return;
	for (const [key, { wanted }] of queue) if (wanted <= 0) queue.delete(key);
	if (topLists === "not asked" && queue.size >= LONG_LIST) return void askTopLists();
	while (out.size < CONCURRENCY && queue.size) {
		const [key, entry] = [...queue].find(([, { urgency }]) => urgency !== "background") ?? [...queue][0];
		queue.delete(key);
		out.add(key);
		void make(key, entry);
	}
}

async function make(key: string, { kind, id, urgency }: Lookup): Promise<void> {
	const session = currentSession();
	const epoch = artSession;
	const { ask, keep } = kinds[kind] as { ask: (id: string, urgency: Urgency) => Promise<unknown>; keep: (id: string, found: unknown) => void };
	// Cut short by the end of its session, or answered after it, which says nothing about the lookup.
	const over = () => epoch !== artSession || currentSession() !== session;
	try {
		if (!takeAnswered(kind, id)) {
			const found = await ask(id, urgency);
			if (over()) return;
			keep(id, found);
		}
	} catch (err) {
		if (err instanceof AuthError || over()) return;
		if (err instanceof SpotifyError && err.status === 404) keep(id, null);
		else failed.set(key, err instanceof SpotifyError && err.code === "rate_limited");
	} finally {
		if (epoch === artSession) {
			out.delete(key);
			pump();
		}
	}
	changed();
}

function fresh(entry: { img: string[]; at: number } | undefined): boolean {
	return Boolean(entry && (entry.img.length || Date.now() - entry.at < MISS_TTL));
}

/** Makes a lookup, and returns what to call when it's no longer wanted. */
type Want = () => () => void;

interface Resolved {
	images: SpotifyImage[] | undefined;
	next: Want | null;
}

const lookUpUnlessFailed = (kind: Kind, id: string, urgency?: Urgency): Want | null => (failed.has(`${kind}:${id}`) ? null : () => lookUp(kind, id, urgency));

function coverOf(uri: string | null | undefined, image: string | null | undefined): Resolved {
	if (image) return { images: [{ url: image, width: 300, height: 300 }], next: null };
	const link = linkOf(uri);
	if (!link || link.kind === "artist") return { images: undefined, next: null };
	const known = link.kind === "track" ? cache.tracks[link.id] : cache.albums[link.id];
	if (known?.img.length) return { images: asImages(known.img), next: null };
	return { images: undefined, next: fresh(known) ? null : lookUpUnlessFailed(link.kind, link.id) };
}

/** The picture as far as it's known, and the next lookup to make if there is one. */
function resolve(subject: ArtSubject): Resolved {
	if (subject.kind !== "artist") {
		const own = coverOf(subject.uri, subject.image);
		if (own.images || !subject.album) return own;
		const shared = coverOf(subject.album.uri, subject.album.image);
		return shared.images || shared.next ? shared : own;
	}
	const { id: artistId, next } = artistIdOf(subject.name, subject.uri);
	if (!artistId) return { images: undefined, next };
	const a = cache.artists[artistId];
	if (a?.img.length) return { images: asImages(a.img), next: null };
	return { images: undefined, next: fresh(a) ? null : lookUpUnlessFailed("artist", artistId) };
}

/** The artist's Spotify id, or the lookup of one of their tracks that would tell it. */
function artistIdOf(name: string, uri: string | null | undefined, urgency?: Urgency): { id: string | null; next: Want | null } {
	const n = nameKey(name);
	const known = artistIdIn(uri) ?? cache.names[n];
	if (known) return { id: known, next: null };
	const trackId = trackIdOf(uri);
	const t = trackId ? cache.tracks[trackId] : undefined;
	if (t) return { id: (t.artists.find(([, a]) => nameKey(a) === n) ?? t.artists[0])?.[0] ?? null, next: null };
	if (!soughtNames.has(n)) return { id: null, next: () => seekByName(n) };
	return { id: null, next: trackId ? lookUpUnlessFailed("track", trackId, urgency) : null };
}

/** Looks for an artist among the answers already here, such as your top artists. */
function seekByName(name: string): () => void {
	soughtNames.add(name);
	const found = name ? answeredArtist((a) => nameKey(a.name) === name) : undefined;
	if (found) {
		cache.names[name] = found.id;
		kinds.artist.keep(found.id, found);
	}
	changed();
	return DONE;
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	return () => listeners.delete(listener);
}
const snapshot = () => version;

/** Opens the cache, and renders again whenever a lookup adds to it: the version changes. */
function useCacheVersion(): number {
	const current = useSyncExternalStore(subscribe, snapshot, snapshot);
	ensureLoaded();
	return current;
}

/** Makes the lookups a render found missing for `key`. Returns false, making none, while signed out. */
function useLookups(key: string, cacheVersion: number, lookups: Want[], wanted = true): boolean {
	const signedIn = useAuth((s) => s.status === "signed-in" || s.status === "demo");
	const any = lookups.length > 0;
	useEffect(() => {
		if (!signedIn || !wanted) return;
		const drops = lookups.map((want) => want());
		return () => drops.forEach((drop) => drop());
		// `lookups` is rebuilt every render: the others say when it means something new.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [key, cacheVersion, signedIn, any, wanted]);
	return signedIn;
}

const NOTHING: Resolved = { images: undefined, next: null };

/** Pictures of a song, album or artist, looked up if need be. Undefined while there are none. */
export function useArt(subject: ArtSubject | null): SpotifyImage[] | undefined {
	const cacheVersion = useCacheVersion();
	const { images, next } = subject ? resolve(subject) : NOTHING;
	useLookups(JSON.stringify(subject), cacheVersion, next ? [next] : []);
	return images;
}

/**
 * `useArt` for a row of a list, whose picture (the element given `ref`) can be far below the screen:
 * looked up only while that's near the screen. A row scrolled past before its turn is never asked for.
 */
export function useArtNearScreen(subject: ArtSubject | null): { images: SpotifyImage[] | undefined; ref: RefCallback<Element> | undefined } {
	const cacheVersion = useCacheVersion();
	const { images, next } = subject ? resolve(subject) : NOTHING;
	const { ref, near } = useNearScreen(next !== null);
	useLookups(JSON.stringify(subject), cacheVersion, next ? [next] : [], near);
	return { images, ref };
}

/** The artist and album ids lookups have found, for links to their pages. Looks nothing up itself. */
export function useKnownIds(
	uri: string | null | undefined,
	artistName?: string,
): { album: string | null; artist: string | null } {
	useCacheVersion();
	const id = trackIdOf(uri);
	const albumId = albumIdIn(uri);
	const t = id ? cache.tracks[id] : albumId ? cache.albums[albumId] : undefined;
	const name = artistName ? nameKey(artistName) : null;
	const artist =
		(name && cache.names[name]) ||
		(name ? t?.artists.find(([, n]) => nameKey(n) === name)?.[0] : t?.artists[0]?.[0]) ||
		null;
	return { album: albumId ?? (t && "album" in t ? (t.album ?? null) : null), artist };
}

/**
 * The names of songs, albums and artists known only by their link. A link has no entry while its name
 * is on its way, and null when Spotify has none or couldn't be asked. `wanted`: false to look none up yet,
 * as for a list still far below the screen (`useNearScreen`).
 */
export function useLinkNames(uris: readonly string[], wanted = true): Map<string, { name: string; artist: string | null } | null> {
	const cacheVersion = useCacheVersion();
	const names = new Map<string, { name: string; artist: string | null } | null>();
	const lookups: Want[] = [];
	for (const uri of uris) {
		const link = linkOf(uri);
		const entry = link ? cache[`${link.kind}s`][link.id] : undefined;
		// Entries older versions saved have no name.
		const next = link && entry?.name === undefined ? lookUpUnlessFailed(link.kind, link.id, "bulk") : null;
		if (next) lookups.push(next);
		else names.set(uri, entry?.name ? { name: entry.name, artist: "artists" in entry ? (entry.artists[0]?.[1] ?? null) : null } : null);
	}
	useLookups(uris.join(" "), cacheVersion, lookups, wanted);
	return names;
}

/**
 * Spotify's genres for artists by name, and how many are still being looked up. `seed` holds genres
 * already at hand (those of the top artists), which need no lookup. `wanted` as for `useLinkNames`.
 */
export function useArtistGenres(
	artists: { name: string; uri: string | null }[],
	seed?: Map<string, string[]>,
	wanted = true,
): { known: Map<string, string[]>; pending: number } {
	const cacheVersion = useCacheVersion();
	const known = new Map<string, string[]>();
	const lookups: Want[] = [];
	let pending = 0;
	for (const a of artists) {
		const seeded = seed?.get(nameKey(a.name));
		if (seeded) {
			known.set(a.name, seeded);
			continue;
		}
		const { id, next } = artistIdOf(a.name, a.uri, "bulk");
		const entry = id ? cache.artists[id] : undefined;
		if (entry?.genres) {
			known.set(a.name, entry.genres);
			continue;
		}
		const want = id ? lookUpUnlessFailed("artist", id, "bulk") : next;
		if (want) {
			pending++;
			lookups.push(want);
		}
	}
	const asking = useLookups(artists.map((a) => a.name).join("|"), cacheVersion, lookups, wanted);
	return { known, pending: asking ? pending : 0 };
}
