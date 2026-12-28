/** Adding a song to a playlist. Statsify only appends: it never removes, moves or renames anything in one. */
import { create } from "zustand";
import { currentSession, PLAYLIST_SCOPE, PUBLIC_PLAYLIST_SCOPE, useAuth } from "../spotify/auth";
import { ensureScopes } from "../spotify/consent";
import * as api from "../spotify/endpoints";
import { cacheAccount, queryClient, restartIfLoading, sessionScope } from "../spotify/queries";
import type { Playlist, PlaylistItem, Track, User } from "../spotify/types";
import { updateList } from "./keptLists";

/** Which one a playlist needs depends on whether it's public, so both are asked for before the dialog opens. */
const ADD_SCOPES = [PLAYLIST_SCOPE, PUBLIC_PLAYLIST_SCOPE];

/** Songs and podcast episodes: local files have no Spotify URI to add. */
export const canAddToPlaylist = (track: Track | null | undefined): track is Track =>
	Boolean(track && !track.isLocal && /^spotify:(track|episode):[A-Za-z0-9]+$/.test(track.uri));

/** The song the dialog is open for. */
export const useAddToPlaylist = create<{ track: Track | null }>(() => ({ track: null }));

export function openAddToPlaylist(track: Track): void {
	if (!canAddToPlaylist(track) || !ensureScopes(ADD_SCOPES, "add")) return;
	useAddToPlaylist.setState({ track });
}

export function closeAddToPlaylist(): void {
	useAddToPlaylist.setState({ track: null });
}

const songIn = (playlistId: string, uri: string) => `${playlistId} ${uri}`;
/** Songs added since the session began: a playlist whose songs aren't loaded can't say it has them. */
const addedSongs = new Set<string>();

useAuth.subscribe((state, previous) => {
	if (state.status === previous.status && state.session === previous.session) return;
	closeAddToPlaylist();
	addedSongs.clear();
});

const onTheirWay = new Map<string, Promise<unknown>>();

/** Asked again before Spotify has answered (from the dialog, closed and opened meanwhile), gives the answer still to come. */
function once<T>(what: string, send: () => Promise<T>): Promise<T> {
	const key = `${currentSession()} ${what}`;
	const answer = (onTheirWay.get(key) as Promise<T> | undefined) ?? send().finally(() => onTheirWay.delete(key));
	onTheirWay.set(key, answer);
	return answer;
}

/** The user's own playlists and collaborative ones: Spotify refuses additions to anyone else's. */
export function addablePlaylists(playlists: Playlist[], me: Pick<User, "id"> | null | undefined): Playlist[] {
	if (!me?.id) return [];
	return playlists.filter((p) => p.owner.id === me.id || p.collaborative);
}

/** Null when there's no telling: downloading all the playlist's songs just to check isn't worth it. */
export function knownToContain(playlistId: string, uri: string): boolean | null {
	const items = queryClient.getQueryData<PlaylistItem[]>([sessionScope(), "playlist-items", playlistId]);
	return items ? items.some((i) => i.track.uri === uri) : addedSongs.has(songIn(playlistId, uri)) || null;
}

type Scope = ReturnType<typeof sessionScope>;

/** Adds the song to the playlist, its songs and the playlist list, in memory and in the copies kept on this device. */
function noteAdded(scope: Scope, playlistId: string, track: Track) {
	addedSongs.add(songIn(playlistId, track.uri));
	const added: PlaylistItem = { addedAt: new Date().toISOString(), track };
	const bump = (p: Playlist): Playlist =>
		p.id === playlistId && p.trackCount !== null ? { ...p, trackCount: p.trackCount + 1 } : p;
	queryClient.setQueryData<PlaylistItem[]>([scope, "playlist-items", playlistId], (old) => (old ? [...old, added] : old));
	queryClient.setQueryData<Playlist>([scope, "playlist", playlistId], (old) => (old ? bump(old) : old));
	queryClient.setQueryData<Playlist[]>([scope, "playlists"], (old) => old?.map(bump));
	const account = cacheAccount(scope);
	if (account) {
		// Adding changed the playlist's snapshot, and someone else may have changed it too: without a
		// version, the next visit checks every song.
		void updateList(account, `playlist:${playlistId}`, (kept) => ({
			...kept,
			version: null,
			total: kept.total === null ? null : kept.total + 1,
			items: [...kept.items, added],
			playlist: kept.playlist && bump(kept.playlist),
		}));
		void updateList(account, "playlists", (kept) => ({ ...kept, items: kept.items.map(bump) }));
	}
	// Once the kept copy's change is queued, so the download that starts again reads it changed.
	restartIfLoading([scope, "playlist-items", playlistId]);
}

/** False if the session changed meanwhile: there's nobody left to tell. */
export function addToPlaylist(playlist: Playlist, track: Track): Promise<boolean> {
	return once(`add ${songIn(playlist.id, track.uri)}`, async () => {
		const session = currentSession();
		const scope = sessionScope();
		await api.addPlaylistItems(playlist.id, [track.uri]);
		if (currentSession() !== session) return false;
		noteAdded(scope, playlist.id, track);
		return true;
	});
}

export class PartlyCreatedError extends Error {
	constructor(
		public readonly playlist: Playlist,
		public readonly reason: unknown,
	) {
		super("The playlist was created, but the song couldn't be added");
		this.name = "PartlyCreatedError";
	}
}

/** Puts the new playlist first in the playlist list, in memory and on this device, until Spotify's list replaces it. */
function noteCreated(scope: Scope, made: Playlist) {
	const first = (list: Playlist[]) => [made, ...list.filter((p) => p.id !== made.id)];
	queryClient.setQueryData<Playlist[]>([scope, "playlists"], (old) => old && first(old));
	void queryClient.invalidateQueries({ queryKey: [scope, "playlists"] });
	const account = cacheAccount(scope);
	if (account) void updateList(account, "playlists", (kept) => ({ ...kept, items: first(kept.items) }));
}

/** A new private playlist holding the song. Null if the session changed meanwhile. */
export function createPlaylistWith(name: string, track: Track, meId: string): Promise<Playlist | null> {
	return once(`create ${track.uri} ${name.trim()}`, async () => {
		const session = currentSession();
		const scope = sessionScope();
		const created = await api.createPlaylist(name.trim(), "", meId);
		if (currentSession() !== session) return null;
		let made = created;
		try {
			await api.addPlaylistItems(created.id, [track.uri]);
			addedSongs.add(songIn(created.id, track.uri));
			made = { ...created, trackCount: 1 };
		} catch (err) {
			throw new PartlyCreatedError(created, err);
		} finally {
			if (currentSession() === session) noteCreated(scope, made);
		}
		return currentSession() === session ? made : null;
	});
}
