/** Which song "Add to playlist" is open for. Apart from the adding itself, which loads with the dialog. */
import { create } from "zustand";
import { PLAYLIST_SCOPE, PUBLIC_PLAYLIST_SCOPE, useAuth } from "../spotify/auth";
import { ensureScopes } from "../spotify/consent";
import type { Track } from "../spotify/types";

/** Which one a playlist needs depends on whether it's public, so both are asked for before the dialog opens. */
const ADD_SCOPES = [PLAYLIST_SCOPE, PUBLIC_PLAYLIST_SCOPE];

/** Songs and podcast episodes: local files have no Spotify URI to add. */
export const canAddToPlaylist = (track: Track | null | undefined): track is Track =>
	Boolean(track && !track.isLocal && /^spotify:(track|episode):[A-Za-z0-9]+$/.test(track.uri));

export const useAddToPlaylist = create<{ track: Track | null }>(() => ({ track: null }));

export function openAddToPlaylist(track: Track): void {
	if (!canAddToPlaylist(track) || !ensureScopes(ADD_SCOPES, "add")) return;
	useAddToPlaylist.setState({ track });
}

export function closeAddToPlaylist(): void {
	useAddToPlaylist.setState({ track: null });
}

useAuth.subscribe((state, previous) => {
	if (state.status !== previous.status || state.session !== previous.session) closeAddToPlaylist();
});
