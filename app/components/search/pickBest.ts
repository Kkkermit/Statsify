import { foldText } from "../../lib/search";
import type { AlbumRef, ArtistRef, Playlist, SearchResults, SpotifyImage, Track } from "../../spotify/types";

/** What a search found, of which the artists on songs come without a picture. */
export type Found = Omit<SearchResults, "artists"> & { artists: (ArtistRef & { images?: SpotifyImage[] })[] };

export type Match =
	| { kind: "artist"; item: Found["artists"][number] }
	| { kind: "album"; item: AlbumRef }
	| { kind: "playlist"; item: Playlist }
	| { kind: "song"; item: Track };

/** Letters and digits only, so that "acdc" is AC/DC. A name of signs alone stays as it is. */
function plain(name: string): string {
	const folded = foldText(name).trim();
	return folded.replace(/[^\p{L}\p{M}\p{N}]+/gu, "") || folded;
}

/** "beatles" is The Beatles too. */
const spellings = (name: string) => [plain(name), plain(name.replace(/^the\s+/i, ""))];

/** In the order they count: of an artist and a playlist of theirs, both called what was typed, the artist. */
const listed = ({ artists, albums, playlists }: Found): Match[] =>
	[
		...artists.map((item): Match => ({ kind: "artist", item })),
		...albums.map((item): Match => ({ kind: "album", item })),
		...playlists.map((item): Match => ({ kind: "playlist", item })),
	].filter(({ item }) => item.id);

/**
 * The artist, album or playlist called what was typed, else the one whose name starts with it; failing both, a song.
 * Until Spotify has answered (`spotify` undefined), only one of the user's own called exactly that: nothing Spotify
 * could add would take its place.
 */
export function bestMatch(typed: string, own: Found, spotify: Found | undefined): Match | null {
	const wanted = plain(typed);
	const called = ({ item }: Match) => spellings(item.name).includes(wanted);
	const begins = ({ item }: Match) => spellings(item.name).some((name) => name.startsWith(wanted));
	const mine = listed(own);
	const sure = mine.find(called);
	if (sure || !spotify) return sure ?? null;
	const all = [...mine, ...listed(spotify)];
	const songs = [...own.tracks, ...spotify.tracks].map((item): Match => ({ kind: "song", item }));
	const first = spotify.tracks[0] ?? own.tracks[0];
	return all.find(called) ?? songs.find(called) ?? all.find(begins) ?? (first ? { kind: "song", item: first } : null);
}

/** The same song from another release has another id. */
export const songKey = (track: Track): string => `${plain(track.name)} ${track.artists[0]?.id ?? ""}`;
