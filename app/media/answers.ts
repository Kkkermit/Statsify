/**
 * What Spotify has already said about songs, artists and albums: the answers TanStack Query holds,
 * so that `art.ts` doesn't look up one at a time what a page or a top list has brought along.
 */
import type { Album, AlbumRef, Artist, SavedAlbum, SearchResults, Track } from "../spotify/types";
import { queryClient, sessionScope } from "../spotify/queries";

type Songs = { track: Track }[];

function* answers(): Generator<[name: unknown, data: unknown]> {
	for (const [key, data] of queryClient.getQueriesData({ queryKey: [sessionScope()] })) if (data) yield [key[1], data];
}

function* songs(): Generator<Track> {
	for (const [name, data] of answers()) {
		if (name === "top-tracks") yield* data as Track[];
		else if (name === "recent" || name === "playlist-items") for (const { track } of data as Songs) yield track;
		else if (name === "saved-tracks") for (const { track } of (data as { items: Songs }).items) yield track;
		else if (name === "search") yield* (data as SearchResults).tracks;
		else if (name === "album") yield* (data as Album).tracks;
	}
}

/** The answers `artists()` reads. */
const HOLD_ARTISTS: ReadonlySet<unknown> = new Set(["top-artists", "followed", "artist", "search"]);

/** Hears when one of them arrives. */
export const onArtists = (listener: () => void) =>
	queryClient.getQueryCache().subscribe((event) => {
		if (event.type === "updated" && event.action.type === "success" && HOLD_ARTISTS.has(event.query.queryKey[1])) listener();
	});

function* artists(): Generator<Artist> {
	for (const [name, data] of answers()) {
		if (name === "top-artists" || name === "followed") yield* data as Artist[];
		else if (name === "artist") yield data as Artist;
		else if (name === "search") yield* (data as SearchResults).artists;
	}
}

function* albums(): Generator<AlbumRef> {
	for (const [name, data] of answers()) {
		if (name === "artist-albums") yield* data as AlbumRef[];
		else if (name === "album") yield data as Album;
		else if (name === "saved-albums") for (const { album } of data as SavedAlbum[]) yield album;
		else if (name === "search") yield* (data as SearchResults).albums;
	}
	for (const { album } of songs()) yield album;
}

function first<T>(all: Generator<T>, is: (one: T) => boolean): T | undefined {
	for (const one of all) if (is(one)) return one;
	return undefined;
}

/** By its link's id, also a copy Spotify gives this account in its place. */
export const answeredTrack = (id: string) => {
	const uri = `spotify:track:${id}`;
	return first(songs(), (t) => t.uri === uri || t.linkedFromUri === uri);
};
export const answeredAlbum = (id: string) => first(albums(), (a) => a.id === id);
export const answeredArtist = (is: (artist: Artist) => boolean) => first(artists(), is);

/** A page's own request for it that is still out. */
export function pageAsking<T>(name: "artist" | "album", id: string): Promise<T> | undefined {
	const query = queryClient.getQueryCache().find<T>({ queryKey: [sessionScope(), name, id] });
	return query?.state.fetchStatus === "fetching" ? query.promise : undefined;
}
