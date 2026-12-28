/**
 * Pictures, names and genres for the songs, albums and artists of the listening history, which has
 * links at most. Development Mode apps can't look things up in batches, so it asks for one track (and
 * from it the artist) at a time, only for what is on screen, and keeps the answers (`artCache.ts`).
 */
import { useEffect, useSyncExternalStore } from "react";
import type { CoverSource } from "../analytics/entities";
import { AuthError, currentSession, useAuth } from "../spotify/auth";
import { SpotifyError } from "../spotify/client";
import * as api from "../spotify/endpoints";
import type { SpotifyImage } from "../spotify/types";
import { deleteArt, emptyArt, nameKey, readArt, writeArt } from "./artCache";

type ArtSubject =
	/** `album`: the song that stands for the album's cover (`albumCover`), looked up before this one. */
	| { kind: "track" | "album"; uri: string | null | undefined; image?: string | null; album?: CoverSource | null }
	| { kind: "artist"; name: string; uri: string | null | undefined };

/** How long before a missing picture is looked for again. */
const MISS_TTL = 7 * 86_400_000;
const CONCURRENCY = 3;

let cache = emptyArt();
let loaded = false;
let version = 0;
const listeners = new Set<() => void>();
/** Lookups that failed, other than for "not found". Tried again once the connection comes back. */
const failed = new Set<string>();
const queued = new Set<string>();
const queue: (() => Promise<void>)[] = [];
let running = 0;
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

if (typeof window !== "undefined") {
	window.addEventListener("online", () => {
		if (!failed.size) return;
		failed.clear();
		notify();
	});
}

export function resetArtSession(): void {
	window.clearTimeout(saveTimer);
	cache = emptyArt();
	loaded = false;
	failed.clear();
	artSession++;
	queue.length = 0;
	queued.clear();
	running = 0;
	notify();
}

// Not reset by the app's session boundary, which would bring this module into the start-up code.
useAuth.subscribe((state, previous) => {
	if (state.status !== previous.status || state.session !== previous.session) resetArtSession();
});

export function clearArtCache(): void {
	cache = emptyArt();
	failed.clear();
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

/** The id in a `spotify:track:` link, or null for any other (an episode's, a local file's). */
export function trackIdOf(uri: string | null | undefined): string | null {
	const m = /^spotify:track:([A-Za-z0-9]{8,40})$/.exec(uri ?? "");
	return m ? m[1] : null;
}

/** The id in a `spotify:artist:` link, or null for any other. */
export function artistIdIn(uri: string | null | undefined): string | null {
	const m = /^spotify:artist:([A-Za-z0-9]{8,40})$/.exec(uri ?? "");
	return m ? m[1] : null;
}

/** `job` gets a function that says whether its session is still the current one, to ask once its answer is in. */
function enqueue(key: string, job: (current: () => boolean) => Promise<void>) {
	if (queued.has(key) || failed.has(key)) return;
	queued.add(key);
	const session = currentSession();
	const epoch = artSession;
	queue.push(async () => {
		try {
			// Its session has ended: never ask with the next one's token.
			if (currentSession() !== session) return;
			await job(() => epoch === artSession);
		} catch (err) {
			// Cut short by the end of its session, which says nothing about the lookup.
			if (err instanceof AuthError || epoch !== artSession) return;
			// Already kept as a miss (see requestTrack).
			if (err instanceof SpotifyError && err.status === 404) return;
			failed.add(key);
			notify();
		} finally {
			if (epoch === artSession) queued.delete(key);
		}
	});
	pump();
}

function pump() {
	while (running < CONCURRENCY) {
		const job = queue.shift();
		if (!job) return;
		running++;
		const epoch = artSession;
		void job().finally(() => {
			if (epoch === artSession) running--;
			pump();
		});
	}
}

function fresh(entry: { img: string[]; at: number } | undefined): boolean {
	return Boolean(entry && (entry.img.length || Date.now() - entry.at < MISS_TTL));
}

function requestTrack(id: string, needName = false) {
	const known = cache.tracks[id];
	if (fresh(known) && (!needName || known?.name !== undefined)) return;
	enqueue(`t:${id}`, async (current) => {
		try {
			const t = await api.getTrack(id);
			if (!current()) return;
			cache.tracks[id] = {
				img: t ? imageLinks(t.album.images) : [],
				artists: t ? t.artists.filter((a) => a.id).map((a) => [a.id, a.name]) : [],
				album: t?.album.id || undefined,
				name: t?.name ?? "",
				at: Date.now(),
			};
			for (const a of t?.artists ?? []) if (a.id) cache.names[nameKey(a.name)] = a.id;
		} catch (err) {
			if (current() && err instanceof SpotifyError && err.status === 404)
				cache.tracks[id] = { img: [], artists: [], name: "", at: Date.now() };
			throw err;
		} finally {
			changed();
		}
	});
}

function requestArtist(id: string, needs?: "genres" | "name") {
	const known = cache.artists[id];
	if (fresh(known) && (!needs || known?.[needs] !== undefined)) return;
	enqueue(`a:${id}`, async (current) => {
		try {
			const a = await api.getArtist(id);
			if (!current()) return;
			cache.artists[id] = { img: imageLinks(a.images), genres: a.genres.slice(0, 12).map((g) => g.slice(0, 60)), name: a.name, at: Date.now() };
		} catch (err) {
			if (current() && err instanceof SpotifyError && err.status === 404) cache.artists[id] = { img: [], genres: [], name: "", at: Date.now() };
			throw err;
		} finally {
			changed();
		}
	});
}

interface Resolved {
	images: SpotifyImage[] | undefined;
	next: (() => void) | null;
}

function coverOf(uri: string | null | undefined, image: string | null | undefined): Resolved {
	if (image) return { images: [{ url: image, width: 300, height: 300 }], next: null };
	const id = trackIdOf(uri);
	if (!id) return { images: undefined, next: null };
	const t = cache.tracks[id];
	if (t?.img.length) return { images: asImages(t.img), next: null };
	return { images: undefined, next: fresh(t) || failed.has(`t:${id}`) ? null : () => requestTrack(id) };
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
	return { images: undefined, next: fresh(a) ? null : () => requestArtist(artistId) };
}

/** The artist's Spotify id, or the lookup of one of their tracks that would tell it. */
function artistIdOf(name: string, uri: string | null | undefined): { id: string | null; next: (() => void) | null } {
	const n = nameKey(name);
	const known = artistIdIn(uri) ?? cache.names[n];
	if (known) return { id: known, next: null };
	const trackId = trackIdOf(uri);
	if (!trackId) return { id: null, next: null };
	const t = cache.tracks[trackId];
	if (!t) return { id: null, next: failed.has(`t:${trackId}`) ? null : () => requestTrack(trackId) };
	return { id: (t.artists.find(([, a]) => nameKey(a) === n) ?? t.artists[0])?.[0] ?? null, next: null };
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
function useLookups(key: string, cacheVersion: number, lookups: (() => void)[]): boolean {
	const signedIn = useAuth((s) => s.status === "signed-in" || s.status === "demo");
	const any = lookups.length > 0;
	useEffect(() => {
		if (signedIn) for (const lookUp of lookups) lookUp();
		// `lookups` is rebuilt every render: the others say when it means something new.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [key, cacheVersion, signedIn, any]);
	return signedIn;
}

/** Pictures of a song, album or artist, looked up if need be. Undefined while there are none. */
export function useArt(subject: ArtSubject | null): SpotifyImage[] | undefined {
	const cacheVersion = useCacheVersion();
	const { images, next } = subject ? resolve(subject) : { images: undefined, next: null };
	useLookups(JSON.stringify(subject), cacheVersion, next ? [next] : []);
	return images;
}

/** The artist and album ids lookups have found, for links to their pages. Looks nothing up itself. */
export function useKnownIds(
	uri: string | null | undefined,
	artistName?: string,
): { album: string | null; artist: string | null } {
	useCacheVersion();
	const id = trackIdOf(uri);
	const t = id ? cache.tracks[id] : undefined;
	const name = artistName ? nameKey(artistName) : null;
	const artist =
		(name && cache.names[name]) ||
		(name ? t?.artists.find(([, n]) => nameKey(n) === name)?.[0] : t?.artists[0]?.[0]) ||
		null;
	return { album: t?.album ?? null, artist };
}

/**
 * The names of songs and artists known only by their link. A link has no entry while its name is on
 * its way, and null when Spotify has none or couldn't be asked.
 */
export function useLinkNames(uris: readonly string[]): Map<string, { name: string; artist: string | null } | null> {
	const cacheVersion = useCacheVersion();
	const names = new Map<string, { name: string; artist: string | null } | null>();
	const lookups: (() => void)[] = [];
	for (const uri of uris) {
		const track = trackIdOf(uri);
		const artist = artistIdIn(uri);
		const entry = track ? cache.tracks[track] : artist ? cache.artists[artist] : undefined;
		if (entry?.name) names.set(uri, { name: entry.name, artist: "artists" in entry ? (entry.artists[0]?.[1] ?? null) : null });
		else if (entry?.name === "" || (!track && !artist) || failed.has(track ? `t:${track}` : `a:${artist}`)) names.set(uri, null);
		else if (track) lookups.push(() => requestTrack(track, true));
		else if (artist) lookups.push(() => requestArtist(artist, "name"));
	}
	useLookups(uris.join(" "), cacheVersion, lookups);
	return names;
}

/**
 * Spotify's genres for artists by name, and how many are still being looked up. `seed` holds genres
 * already at hand (those of the top artists), which need no lookup.
 */
export function useArtistGenres(
	artists: { name: string; uri: string | null }[],
	seed?: Map<string, string[]>,
): { known: Map<string, string[]>; pending: number } {
	const cacheVersion = useCacheVersion();
	const known = new Map<string, string[]>();
	const lookups: (() => void)[] = [];
	let pending = 0;
	for (const a of artists) {
		const seeded = seed?.get(nameKey(a.name));
		if (seeded) {
			known.set(a.name, seeded);
			continue;
		}
		const { id, next } = artistIdOf(a.name, a.uri);
		const entry = id ? cache.artists[id] : undefined;
		if (entry?.genres) {
			known.set(a.name, entry.genres);
			continue;
		}
		if (id) {
			if (!failed.has(`a:${id}`)) {
				pending++;
				lookups.push(() => requestArtist(id, "genres"));
			}
		} else if (next) {
			pending++;
			lookups.push(next);
		}
	}
	const asking = useLookups(artists.map((a) => a.name).join("|"), cacheVersion, lookups);
	return { known, pending: asking ? pending : 0 };
}
