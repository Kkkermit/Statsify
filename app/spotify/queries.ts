import { onlineManager, QueryClient, skipToken, useQuery, useQueryClient, type QueryFunctionContext } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { forgetList, keepOnlyAccount, readList, saveList } from "../library/keptLists";
import { currentSession, rememberAccount, useAuth } from "./auth";
import { SpotifyError } from "./client";
import * as api from "./endpoints";
import { onRateLimit } from "./pace";
import { onRateLimit } from "./pace";
import type { Album, AlbumRef, Artist, Playlist, PlaylistItem, RecentPlay, SavedAlbum, SavedTrack, SearchResults, TimeRange, Track, User } from "./types";

export const queryClient = new QueryClient({
	defaultOptions: {
		queries: {
			staleTime: 5 * 60_000,
			gcTime: 15 * 60_000,
			refetchOnWindowFocus: false,
			// The demo needs no network, and a real request fails as "You're offline" with a Retry
			// instead of waiting for ever. "always" would turn off the refetch on reconnect.
			networkMode: "always",
			refetchOnReconnect: true,
			retry: (failureCount, error) => {
				// The client has already retried server errors and waited out what Spotify asked.
				if (error instanceof SpotifyError && error.status >= 400) return false;
				return failureCount < 1;
			},
		},
	},
});

// TanStack Query assumes it starts online: an app started without a network (a PC still connecting
// after it boots) would never hear it come back.
if (typeof navigator !== "undefined" && navigator.onLine === false) onlineManager.setOnline(false);

// What Spotify refused loads by itself once it accepts requests again.
onRateLimit((wait) => {
	if (wait !== null) return;
	const refused = (error: unknown) => error instanceof SpotifyError && error.code === "rate_limited";
	void queryClient.refetchQueries({ type: "active", predicate: ({ state }) => refused(state.error) });
});

// What Spotify refused loads by itself once it accepts requests again.
onRateLimit((wait) => {
	if (wait !== null) return;
	const refused = (error: unknown) => error instanceof SpotifyError && error.code === "rate_limited";
	void queryClient.refetchQueries({ type: "active", predicate: ({ state }) => refused(state.error) });
});

type Scope = "demo" | "user" | "anon";

const scopeOf = (status: ReturnType<typeof useAuth.getState>["status"]): Scope => (status === "demo" ? "demo" : status === "signed-in" ? "user" : "anon");

/** The cache scope right now, for code outside React. */
export const sessionScope = (): Scope => scopeOf(useAuth.getState().status);

/** The cache scope, which keeps demo data and accounts apart, and whether Spotify can be asked at all. */
export function useSession(): { scope: Scope; enabled: boolean } {
	const scope = scopeOf(useAuth((s) => s.status));
	return { scope, enabled: scope !== "anon" };
}

async function getMe() {
	const session = currentSession();
	const me = await api.getMe();
	rememberAccount(me.id, session);
	if (currentSession() === session && useAuth.getState().status === "signed-in") void keepOnlyAccount(me.id);
	return me;
}

export function useMe() {
	const { scope, enabled } = useSession();
	return useQuery({ queryKey: [scope, "me"], queryFn: getMe, enabled, staleTime: 30 * 60_000 });
}

/** The account's Spotify id: until `/me` answers, the one this sign-in had last time, so history and folders open at once. */
export function useAccountId(): string | undefined {
	const { data: me } = useMe();
	const remembered = useAuth((s) => (s.status === "signed-in" ? s.tokens?.account : undefined));
	return me?.id ?? remembered;
}

export function useTopTracks(range: TimeRange) {
	const { scope, enabled } = useSession();
	return useQuery({ queryKey: [scope, "top-tracks", range], queryFn: () => api.getTopTracks(range), enabled });
}

export function useTopArtists(range: TimeRange) {
	const { scope, enabled } = useSession();
	return useQuery({ queryKey: [scope, "top-artists", range], queryFn: () => api.getTopArtists(range), enabled });
}

/** What recently played was last asked for here. */
let recentAsked: { session: number; at: number; plays: Promise<RecentPlay[]> } | null = null;

function askRecentlyPlayed(): Promise<RecentPlay[]> {
	const asked = { session: currentSession(), at: performance.now(), plays: api.getRecentlyPlayed() };
	recentAsked = asked;
	asked.plays.catch(() => {
		if (recentAsked === asked) recentAsked = null;
	});
	return asked.plays;
}

/** Recently played, if a page asked for it only seconds ago: the Overview does just before the start-up sync. */
export const recentlyAsked = (): Promise<RecentPlay[]> | null =>
	recentAsked?.session === currentSession() && performance.now() - recentAsked.at < 5_000 ? recentAsked.plays : null;

export function useRecentlyPlayed() {
	const { scope, enabled } = useSession();
	return useQuery({ queryKey: [scope, "recent"], queryFn: askRecentlyPlayed, enabled, staleTime: 60_000 });
}

/** Shows `plays`, just fetched to be saved, wherever recently played is on screen. */
export function showRecentlyPlayed(plays: RecentPlay[]): void {
	queryClient.setQueryData([sessionScope(), "recent"], plays);
}

/** The account whose lists are kept on this device (`library/cache.ts`), if it's known. The demo's aren't. */
export function cacheAccount(scope: Scope = sessionScope(), client: QueryClient = queryClient): string | undefined {
	const { status, tokens } = useAuth.getState();
	if (scope !== "user" || status !== "signed-in") return undefined;
	return client.getQueryData<User>([scope, "me"])?.id ?? tokens?.account;
}

/**
 * After a change made here (a song added, a like): a download of that list still under way may have
 * read it before the change, and its answer would undo it on screen.
 */
export function restartIfLoading(key: readonly unknown[]): void {
	if (queryClient.getQueryState(key)?.fetchStatus !== "fetching") return;
	// Asked to refetch, TanStack Query would only join a first download.
	const filters = { queryKey: key, exact: true };
	void queryClient.cancelQueries(filters).then(() => queryClient.refetchQueries({ ...filters, type: "active" }));
}

/** Kept lists are downloaded again after this long even when unchanged: covers and names change too. */
const REDOWNLOAD_AFTER = 7 * 86_400_000;

/** Shows what this device kept until Spotify answers. Not after an error: a deleted playlist mustn't come back. */
export function showKept<T>(client: QueryClient, key: readonly unknown[], data: T, savedAt: number) {
	const state = client.getQueryState(key);
	if (state?.data === undefined && state?.status !== "error") client.setQueryData(key, data, { updatedAt: savedAt });
}

async function playlistMeta(scope: Scope, id: string, client: QueryClient): Promise<Playlist> {
	try {
		return await api.getPlaylist(id);
	} catch (err) {
		// Deleted, or not shared with this account any more.
		const account = cacheAccount(scope, client);
		if (account && err instanceof SpotifyError && err.status === 404) void forgetList(account, `playlist:${id}`);
		throw err;
	}
}

/**
 * A playlist's songs: the copy kept on this device at once, then Spotify's. `snapshot_id` changes
 * with every change to the playlist, so when it matches the copy's, its details are all that's asked for.
 */
async function loadPlaylistItems(scope: Scope, id: string, { client, signal }: QueryFunctionContext, onProgress: api.OnProgress<PlaylistItem>): Promise<PlaylistItem[]> {
	const session = currentSession();
	const key = [scope, "playlist-items", id];
	const metaKey = [scope, "playlist", id];
	const details = client.fetchQuery({ queryKey: metaKey, queryFn: () => playlistMeta(scope, id, client), staleTime: 10_000 });
	// Awaited below; until then a failure mustn't count as unhandled.
	details.catch(() => undefined);
	const account = cacheAccount(scope, client);
	const kept = account ? await readList(account, `playlist:${id}`) : undefined;
	if (kept && currentSession() === session) {
		showKept(client, key, kept.items, kept.savedAt);
		if (kept.playlist) showKept(client, metaKey, kept.playlist, kept.savedAt);
	}
	// Kept under a snapshot read before the download: a change meanwhile then shows on the next visit.
	// With nothing kept to compare, the playlist list's snapshot saves waiting for the details.
	const listed = kept ? undefined : client.getQueryData<Playlist[]>([scope, "playlists"])?.find((p) => p.id === id);
	let version = listed?.snapshotId ?? null;
	if (!listed) {
		const playlist = await details;
		if (kept && playlist.snapshotId && kept.version === playlist.snapshotId && Date.now() - kept.savedAt < REDOWNLOAD_AFTER) return kept.items;
		version = playlist.snapshotId;
	}
	const showing = client.getQueryData(key) !== undefined;
	const items = await api.getPlaylistItems(id, { signal, onProgress: showing ? undefined : onProgress });
	const playlist = await details.catch(() => listed ?? null);
	const owner = cacheAccount(scope, client);
	if (owner && currentSession() === session && !signal.aborted) void saveList(owner, `playlist:${id}`, { version, total: playlist?.trackCount ?? null, items, playlist });
	return items;
}

type SavedTracks = { items: SavedTrack[]; total: number | null };

export const asSaved = (items: PlaylistItem[]): SavedTrack[] => items.map(({ addedAt, track }) => ({ addedAt: addedAt ?? "", track }));

/**
 * Liked Songs: the copy kept on this device at once, then Spotify's. They have no snapshot, but a like
 * puts a song first and an unlike lowers the count: with both unchanged, nothing more is downloaded.
 */
async function loadLikedSongs(scope: Scope, { client, signal }: QueryFunctionContext, onProgress: api.OnProgress<SavedTrack>): Promise<SavedTracks> {
	const session = currentSession();
	const key = [scope, "saved-tracks"];
	const account = cacheAccount(scope, client);
	const kept = account ? await readList(account, "liked") : undefined;
	if (kept && currentSession() === session) showKept(client, key, { items: asSaved(kept.items), total: kept.total }, kept.savedAt);
	if (kept && Date.now() - kept.savedAt < REDOWNLOAD_AFTER) {
		const head = await api.getSavedTracksHead(signal);
		const unchanged = head.total === kept.total && head.items.every((s, i) => kept.items[i]?.track.uri === s.track.uri);
		if (unchanged) return { items: asSaved(kept.items), total: kept.total };
	}
	const showing = client.getQueryData(key) !== undefined;
	const fresh = await api.getSavedTracks({ signal, onProgress: showing ? undefined : onProgress });
	const owner = cacheAccount(scope, client);
	if (owner && currentSession() === session && !signal.aborted) void saveList(owner, "liked", { version: null, total: fresh.total, items: fresh.items, playlist: null });
	return fresh;
}

async function loadMyPlaylists(scope: Scope, { client, signal }: QueryFunctionContext): Promise<Playlist[]> {
	const session = currentSession();
	const account = cacheAccount(scope, client);
	const kept = account ? await readList(account, "playlists") : undefined;
	if (kept && currentSession() === session) showKept(client, [scope, "playlists"], kept.items, kept.savedAt);
	const playlists = await api.getMyPlaylists({ signal });
	const owner = cacheAccount(scope, client);
	if (owner && currentSession() === session && !signal.aborted) void saveList(owner, "playlists", { version: null, total: playlists.length, items: playlists, playlist: null });
	return playlists;
}

export function useMyPlaylists(wanted = true) {
	const { scope, enabled } = useSession();
	return useQuery({ queryKey: [scope, "playlists"], queryFn: (ctx) => loadMyPlaylists(scope, ctx), enabled: enabled && wanted });
}

export function usePlaylist(id: string | undefined) {
	const { scope, enabled } = useSession();
	const client = useQueryClient();
	return useQuery<Playlist>({
		queryKey: [scope, "playlist", id],
		queryFn: id ? ({ client }) => playlistMeta(scope, id, client) : skipToken,
		enabled,
		placeholderData: () => client.getQueryData<Playlist[]>([scope, "playlists"])?.find((p) => p.id === id),
	});
}

interface LoadProgress<R> {
	loaded: number;
	total: number | null;
	/** The rows so far, while nothing else is showing. */
	rows: R[];
}

const NOT_STARTED: LoadProgress<never> = { loaded: 0, total: null, rows: [] };

/** Progress of a paged load, starting over when `key` changes. */
function useLoadProgress<R>(key: string): [LoadProgress<R>, api.OnProgress<R>] {
	const [state, setState] = useState<LoadProgress<R> & { key: string }>({ key, ...NOT_STARTED });
	return [state.key === key ? state : NOT_STARTED, (loaded, total, rows) => setState({ key, loaded, total, rows })];
}

export function usePlaylistItems(id: string | undefined) {
	const { scope, enabled } = useSession();
	const [progress, onProgress] = useLoadProgress<PlaylistItem>(`${scope}:${id}`);
	const query = useQuery({
		queryKey: [scope, "playlist-items", id],
		queryFn: id ? (ctx) => loadPlaylistItems(scope, id, ctx, onProgress) : skipToken,
		enabled,
		gcTime: 5 * 60_000,
	});
	return { ...query, progress };
}

export function useSavedTracks(wanted = true) {
	const { scope, enabled } = useSession();
	const [progress, onProgress] = useLoadProgress<SavedTrack>(scope);
	const query = useQuery({ queryKey: [scope, "saved-tracks"], queryFn: (ctx) => loadLikedSongs(scope, ctx, onProgress), enabled: enabled && wanted });
	return { ...query, progress };
}

export const likedKey = (scope: Scope, uri: string | null) => [scope, "liked", uri] as const;

/** Whether a song is in Liked Songs. `null` keeps it idle: idle callers share one cache entry, so a long list makes no more. */
export function useIsLiked(uri: string | null) {
	const { scope, enabled } = useSession();
	return useQuery({
		queryKey: likedKey(scope, uri),
		queryFn: uri ? async () => (await api.libraryContains([uri]))[0] : skipToken,
		enabled,
		// A like in the Spotify app shows up within a minute.
		staleTime: 60_000,
	});
}

export function useSavedAlbums() {
	const { scope, enabled } = useSession();
	return useQuery({ queryKey: [scope, "saved-albums"], queryFn: api.getSavedAlbums, enabled });
}

export function useFollowedArtists() {
	const { scope, enabled } = useSession();
	return useQuery({ queryKey: [scope, "followed"], queryFn: api.getFollowedArtists, enabled });
}

/** The answers in the cache for every query whose key starts with `name` (top artists: each period's). */
const cached = <T>(client: QueryClient, scope: Scope, name: string): T[] =>
	client.getQueriesData<T>({ queryKey: [scope, name] }).flatMap(([, data]) => (data === undefined ? [] : [data]));

export function useArtist(id: string | undefined) {
	const { scope, enabled } = useSession();
	const client = useQueryClient();
	return useQuery<Artist>({
		queryKey: [scope, "artist", id],
		queryFn: id ? () => api.getArtist(id) : skipToken,
		enabled,
		placeholderData: () =>
			[
				...cached<Artist[]>(client, scope, "top-artists").flat(),
				...cached<Artist[]>(client, scope, "followed").flat(),
				...cached<SearchResults>(client, scope, "search").flatMap((found) => found.artists),
			].find((a) => a.id === id),
	});
}

export function useArtistAlbums(id: string | undefined) {
	const { scope, enabled } = useSession();
	return useQuery({ queryKey: [scope, "artist-albums", id], queryFn: id ? () => api.getArtistAlbums(id) : skipToken, enabled });
}

/** The songs of a playlist or album in their own order, if they're already loaded. */
export function cachedOrder(contextUri: string): string[] {
	const [, type, id] = contextUri.split(":");
	const scope = scopeOf(useAuth.getState().status);
	if (type === "album") return queryClient.getQueryData<Album>([scope, "album", id])?.tracks.map((t) => t.uri) ?? [];
	if (type === "playlist") return queryClient.getQueryData<PlaylistItem[]>([scope, "playlist-items", id])?.map((i) => i.track.uri) ?? [];
	return [];
}

/** An album as a list in the cache gives it, for its page to show while its songs load. */
export function useListedAlbum(id: string | undefined): AlbumRef | undefined {
	const { scope } = useSession();
	const client = useQueryClient();
	return useMemo(
		() =>
			[
				...cached<AlbumRef[]>(client, scope, "artist-albums").flat(),
				...cached<SavedAlbum[]>(client, scope, "saved-albums").flatMap((saved) => saved.map((s) => s.album)),
				...cached<SearchResults>(client, scope, "search").flatMap((found) => [...found.albums, ...found.tracks.map((t) => t.album)]),
				...cached<Track[]>(client, scope, "top-tracks").flatMap((tracks) => tracks.map((t) => t.album)),
				...cached<RecentPlay[]>(client, scope, "recent").flatMap((plays) => plays.map((p) => p.track.album)),
			].find((al) => al.id === id),
		[client, scope, id],
	);
}

export function useAlbum(id: string | undefined) {
	const { scope, enabled } = useSession();
	return useQuery({ queryKey: [scope, "album", id], queryFn: id ? () => api.getAlbum(id) : skipToken, enabled });
}

export function useSearch(q: string) {
	const { scope, enabled } = useSession();
	const term = q.trim();
	return useQuery({
		queryKey: [scope, "search", term],
		queryFn: ({ signal }) => api.search(term, signal),
		enabled: enabled && term.length >= 2,
		staleTime: 10 * 60_000,
		placeholderData: (prev) => prev,
	});
}

export const queueKey = () => [sessionScope(), "queue"] as const;

/** `playing` asks again now and then, for songs queued on another device. */
export function useQueue(wanted: boolean, playing: boolean) {
	const { scope, enabled } = useSession();
	return useQuery({ queryKey: [scope, "queue"], queryFn: api.getQueue, enabled: enabled && wanted, staleTime: 5_000, refetchInterval: playing && 30_000, refetchOnWindowFocus: true });
}

export function useDevices(wanted: boolean) {
	const { scope, enabled } = useSession();
	return useQuery({ queryKey: [scope, "devices"], queryFn: api.getDevices, enabled: enabled && wanted, staleTime: 5_000 });
}
