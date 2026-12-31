import { currentSession } from "./auth";
import { isLimitRefused, spotify, SpotifyError } from "./client";
import * as N from "./normalize";
import { entries, type Raw } from "./normalize";
import type { Urgency } from "./pace";
import { collectPages } from "./paging";
import type {
	Album,
	AlbumRef,
	Artist,
	Device,
	PlaybackState,
	Playlist,
	PlaylistItem,
	Queue,
	RecentPlay,
	RepeatState,
	SavedAlbum,
	SavedTrack,
	SearchResults,
	TimeRange,
	Track,
	User,
} from "./types";

const compact = <T>(arr: (T | null | undefined)[]): T[] => arr.filter((x): x is T => x != null);

const PAGES_AT_ONCE = 3;

/** How far a paged load has got, with the rows so far. */
export type OnProgress<R> = (loaded: number, total: number | null, rows: R[]) => void;

/** Normalises a paged list's items as they arrive, each once. */
function normalising<R>(normalise: (raw: Raw) => R | null, report: OnProgress<R> | undefined) {
	const rows: R[] = [];
	let seen = 0;
	const take = (raw: readonly Raw[], upTo: number) => {
		for (; seen < upTo; seen++) {
			const row = normalise(raw[seen]);
			if (row) rows.push(row);
		}
	};
	return {
		onPage: (loaded: number, total: number | null, raw: readonly Raw[]) => {
			take(raw, loaded);
			report?.(loaded, total, rows.slice());
		},
		finish: (raw: Raw[]) => {
			take(raw, raw.length);
			return rows;
		},
	};
}

export async function getMe(): Promise<User> {
	return N.user(await spotify("/me"));
}

export async function getTopTracks(range: TimeRange): Promise<Track[]> {
	const data = await spotify<Raw>("/me/top/tracks", { query: { time_range: range, limit: 50 } });
	return compact(entries(data?.items).map((t) => N.track(t)));
}

export async function getTopArtists(range: TimeRange): Promise<Artist[]> {
	const data = await spotify<Raw>("/me/top/artists", { query: { time_range: range, limit: 50 } });
	return entries(data?.items).map(N.artist);
}

export async function getRecentlyPlayed(): Promise<RecentPlay[]> {
	const data = await spotify<Raw>("/me/player/recently-played", { query: { limit: 50 } });
	return compact(entries(data?.items).map(N.recentPlay));
}

export async function getMyPlaylists(options: { signal?: AbortSignal } = {}): Promise<Playlist[]> {
	const { items } = await collectPages<Raw>("/me/playlists?limit=50", { max: 2000, concurrency: PAGES_AT_ONCE, signal: options.signal });
	return items.filter(Boolean).map(N.playlist);
}

export async function getPlaylist(id: string): Promise<Playlist> {
	return N.playlist(await spotify(`/playlists/${encodeURIComponent(id)}`));
}

export const PLAYLIST_MAX = 10_000;

/** From the 2026 `/items` endpoint, or the legacy `/tracks` for apps that still have it. */
export async function getPlaylistItems(
	id: string,
	options: { signal?: AbortSignal; onProgress?: OnProgress<PlaylistItem>; max?: number } = {},
): Promise<PlaylistItem[]> {
	const safeId = encodeURIComponent(id);
	const session = currentSession();
	const run = async (path: string) => {
		const rows = normalising(N.playlistItem, options.onProgress);
		const { items } = await collectPages<Raw>(`${path}?limit=50&additional_types=track,episode`, {
			signal: options.signal,
			session,
			max: options.max ?? PLAYLIST_MAX,
			concurrency: PAGES_AT_ONCE,
			onPage: rows.onPage,
		});
		return rows.finish(items);
	};
	return run(`/playlists/${safeId}/items`).catch((err: unknown) => {
		if (err instanceof SpotifyError && err.status === 404) return run(`/playlists/${safeId}/tracks`);
		throw err;
	});
}

/** A new private playlist, made at `/me/playlists` or, for apps that still have it, the legacy per-user path. */
export async function createPlaylist(name: string, description: string, userId: string): Promise<Playlist> {
	const body = { name, description, public: false };
	const raw = await spotify<Raw>("/me/playlists", { method: "POST", body }).catch((err: unknown) => {
		if (err instanceof SpotifyError && (err.status === 404 || err.status === 405)) {
			return spotify<Raw>(`/users/${encodeURIComponent(userId)}/playlists`, { method: "POST", body });
		}
		throw err;
	});
	return N.playlist(raw);
}

/** Adds tracks in order, 100 per request (Spotify's limit). */
export async function addPlaylistItems(id: string, uris: string[]): Promise<void> {
	const safeId = encodeURIComponent(id);
	const session = currentSession();
	let path = `/playlists/${safeId}/items`;
	for (let i = 0; i < uris.length; i += 100) {
		const body = { uris: uris.slice(i, i + 100) };
		await spotify(path, { method: "POST", body, session }).catch((err: unknown) => {
			if (i === 0 && err instanceof SpotifyError && err.status === 404) {
				path = `/playlists/${safeId}/tracks`;
				return spotify(path, { method: "POST", body, session });
			}
			throw err;
		});
	}
}

/** Spotify's limit on URIs per library request. */
const LIBRARY_BATCH = 40;

function batches<T>(items: T[], size: number): T[][] {
	const out: T[][] = [];
	for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
	return out;
}

/** One endpoint for songs (Liked Songs), albums and so on, by URI, which every app has had since February 2026. */
async function changeLibrary(method: "PUT" | "DELETE", uris: string[]): Promise<void> {
	const session = currentSession();
	for (const batch of batches(uris, LIBRARY_BATCH)) await spotify("/me/library", { method, query: { uris: batch.join(",") }, session });
}
export const saveToLibrary = (uris: string[]) => changeLibrary("PUT", uris);
export const removeFromLibrary = (uris: string[]) => changeLibrary("DELETE", uris);

/** Whether each URI is in the user's library, in the same order. */
export async function libraryContains(uris: string[]): Promise<boolean[]> {
	const session = currentSession();
	const out: boolean[] = [];
	for (const batch of batches(uris, LIBRARY_BATCH)) {
		const answer = await spotify<unknown>("/me/library/contains", { query: { uris: batch.join(",") }, session });
		// Guessing "not saved" would offer to save a song that may already be there.
		if (!Array.isArray(answer) || answer.length !== batch.length) throw new Error("Spotify sent an unexpected answer about your library.");
		out.push(...answer.map((saved) => saved === true));
	}
	return out;
}

function savedTrack(raw: Raw): SavedTrack | null {
	const track = N.track(raw?.track);
	return track ? { addedAt: typeof raw?.added_at === "string" ? raw.added_at : "", track } : null;
}

/** Liked Songs, newest first, with Spotify's count (which can exceed `max`). */
export async function getSavedTracks(
	options: { max?: number; signal?: AbortSignal; onProgress?: OnProgress<SavedTrack> } = {},
): Promise<{ items: SavedTrack[]; total: number | null }> {
	const rows = normalising(savedTrack, options.onProgress);
	const { items, total } = await collectPages<Raw>("/me/tracks?limit=50", {
		max: options.max ?? 10_000,
		signal: options.signal,
		concurrency: PAGES_AT_ONCE,
		onPage: rows.onPage,
	});
	return { items: rows.finish(items), total };
}

/** The newest 50 of Liked Songs and how many there are: enough to tell whether they changed. */
export async function getSavedTracksHead(signal?: AbortSignal): Promise<{ items: SavedTrack[]; total: number | null }> {
	const page = await spotify<Raw>("/me/tracks", { query: { limit: 50 }, signal });
	const total = typeof page?.total === "number" && Number.isSafeInteger(page.total) && page.total >= 0 ? page.total : null;
	return { items: compact(entries(page?.items).map(savedTrack)), total };
}

export async function getSavedAlbums(): Promise<SavedAlbum[]> {
	const { items } = await collectPages<Raw>("/me/albums?limit=50", { max: 1000, concurrency: PAGES_AT_ONCE });
	return items.filter((r: Raw) => r?.album).map((r: Raw) => ({ addedAt: String(r.added_at ?? ""), album: N.albumRef(r.album) }));
}

export async function getFollowedArtists(): Promise<Artist[]> {
	const session = currentSession();
	const out: Artist[] = [];
	let after: string | undefined;
	for (let i = 0; i < 20; i++) {
		const data = await spotify<Raw>("/me/following", { query: { type: "artist", limit: 50, after }, session });
		const page = data?.artists;
		const items = entries(page?.items);
		if (!items.length) break;
		out.push(...items.map(N.artist));
		after = page.cursors?.after;
		if (!after || !page.next) break;
	}
	return out;
}

export async function getTrack(id: string, urgency?: Urgency): Promise<Track | null> {
	return N.track(await spotify(`/tracks/${encodeURIComponent(id)}`, { urgency }));
}

export async function getArtist(id: string, urgency?: Urgency): Promise<Artist> {
	return N.artist(await spotify(`/artists/${encodeURIComponent(id)}`, { urgency }));
}

export async function getArtistAlbums(id: string): Promise<AlbumRef[]> {
	const base = `/artists/${encodeURIComponent(id)}/albums?include_groups=album,single`;
	const session = currentSession();
	// Development Mode refuses a page of 20 here ("Invalid limit"), and may refuse 10.
	for (const limit of [10, 5]) {
		try {
			const { items } = await collectPages<Raw>(`${base}&limit=${limit}`, { max: 50, session });
			const albums = new Map<string, AlbumRef>();
			for (const album of items.map(N.albumRef)) if (album.id && !albums.has(album.id)) albums.set(album.id, album);
			return [...albums.values()];
		} catch (err) {
			if (!isLimitRefused(err)) throw err;
		}
	}
	return [];
}

/** An album without its songs. */
export async function getAlbumRef(id: string, urgency?: Urgency): Promise<AlbumRef> {
	return N.albumRef(await spotify(`/albums/${encodeURIComponent(id)}`, { urgency }));
}

/** Box sets and compilations can run to hundreds of tracks. */
const ALBUM_TRACKS_MAX = 1000;

export async function getAlbum(id: string): Promise<Album> {
	const session = currentSession();
	const raw = await spotify<Raw>(`/albums/${encodeURIComponent(id)}`);
	const album = N.album(raw);
	// The album carries its first 50 tracks.
	const next: unknown = raw?.tracks?.next;
	if (typeof next === "string" && next && album.tracks.length) {
		const max = ALBUM_TRACKS_MAX - album.tracks.length;
		const { items } = await collectPages<Raw>(next, { max, session }).catch((err: unknown) => {
			// The link asks for the size the album came with, which Development Mode may refuse.
			if (!isLimitRefused(err)) throw err;
			return collectPages<Raw>(next.replace(/([?&]limit=)\d+/, "$110"), { max, session });
		});
		const ref = N.albumRef(raw);
		album.tracks.push(...compact(items.map((t) => N.track(t, ref))));
	}
	return album;
}

/** Spotify refuses a longer search. */
const SEARCH_MAX = 250;

export async function search(q: string, signal?: AbortSignal): Promise<SearchResults> {
	// Development Mode's most per type.
	const data = await spotify<Raw>("/search", { query: { q: q.slice(0, SEARCH_MAX), type: "track,artist,album,playlist", limit: 10 }, signal });
	return {
		tracks: compact(entries(data?.tracks?.items).map((t) => N.track(t))),
		artists: entries(data?.artists?.items).map(N.artist),
		albums: entries(data?.albums?.items).map(N.albumRef),
		playlists: entries(data?.playlists?.items).map(N.playlist),
	};
}

export async function getPlaybackState(): Promise<PlaybackState | null> {
	const data = await spotify<Raw>("/me/player", { query: { additional_types: "track,episode" }, urgency: "now" });
	return data ? N.playbackState(data) : null;
}

export async function getDevices(): Promise<Device[]> {
	const data = await spotify<Raw>("/me/player/devices", { urgency: "now" });
	return entries(data?.devices).map(N.device);
}

export async function getQueue(): Promise<Queue> {
	return N.queue(await spotify("/me/player/queue", { urgency: "now" }));
}

export interface PlayRequest {
	deviceId?: string | null;
	contextUri?: string;
	uris?: string[];
	offset?: { uri: string } | { position: number };
	positionMs?: number;
}

export async function play(req: PlayRequest = {}): Promise<void> {
	const body: Record<string, unknown> = {};
	if (req.contextUri) body.context_uri = req.contextUri;
	if (req.uris) body.uris = req.uris.slice(0, 100);
	if (req.offset) body.offset = req.offset;
	if (req.positionMs !== undefined) body.position_ms = req.positionMs;
	await spotify("/me/player/play", {
		method: "PUT",
		query: { device_id: req.deviceId ?? undefined },
		body: Object.keys(body).length ? body : undefined,
	});
}

export const pause = (deviceId?: string | null) =>
	spotify("/me/player/pause", { method: "PUT", query: { device_id: deviceId ?? undefined } });
export const next = (deviceId?: string | null) =>
	spotify("/me/player/next", { method: "POST", query: { device_id: deviceId ?? undefined } });
export const previous = (deviceId?: string | null) =>
	spotify("/me/player/previous", { method: "POST", query: { device_id: deviceId ?? undefined } });
export const seek = (positionMs: number) =>
	spotify("/me/player/seek", { method: "PUT", query: { position_ms: Math.max(0, Math.round(positionMs)) } });
export const setShuffle = (state: boolean) => spotify("/me/player/shuffle", { method: "PUT", query: { state } });
export const setRepeat = (state: RepeatState) => spotify("/me/player/repeat", { method: "PUT", query: { state } });
export const setVolume = (percent: number) =>
	spotify("/me/player/volume", { method: "PUT", query: { volume_percent: Math.round(Math.min(100, Math.max(0, percent))) } });
export const transferPlayback = (deviceId: string, playNow = false) =>
	spotify("/me/player", { method: "PUT", body: { device_ids: [deviceId], play: playNow } });
export const addToQueue = (uri: string) => spotify("/me/player/queue", { method: "POST", query: { uri } });
