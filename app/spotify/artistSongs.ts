/**
 * An artist's songs, for their page. Spotify gives apps like this one no artist's top tracks, so
 * these are the ones you've liked, as this device has them, and what Spotify's search finds. Apart
 * from `queries.ts`, which loads at start-up.
 */
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { foldText } from "../lib/search";
import { readList } from "../library/keptLists";
import { currentSession } from "./auth";
import { spotify } from "./client";
import { track } from "./normalize";
import { asSaved, cacheAccount, showKept, useSavedTracks, useSession } from "./queries";
import type { Track } from "./types";

const isBy = (artistId: string | undefined) => (t: Track) => t.artists.some((a) => a.id === artistId);

/**
 * Songs by an artist in Liked Songs as they are on this device: already loaded, or the copy kept
 * when they last were. Spotify isn't asked: it can only list them all. `ready` once that's known.
 */
export function useLikedHere(artistId: string | undefined): { songs: Track[]; ready: boolean } {
	const { scope, enabled } = useSession();
	// The demo keeps no copy, and asking for its songs costs nothing.
	const { data } = useSavedTracks(scope === "demo");
	const key = [scope, "saved-tracks"];
	const kept = useQuery({
		queryKey: [scope, "liked-here"],
		queryFn: async ({ client }) => {
			const session = currentSession();
			const account = client.getQueryData(key) === undefined ? cacheAccount(scope, client) : undefined;
			const list = account ? await readList(account, "liked") : undefined;
			if (list && currentSession() === session) showKept(client, key, { items: asSaved(list.items), total: list.total }, list.savedAt);
			return true;
		},
		enabled: enabled && scope !== "demo",
	});
	const songs = useMemo(() => (data?.items ?? []).map((s) => s.track).filter(isBy(artistId)), [data, artistId]);
	return { songs, ready: data !== undefined || (kept.isFetched && !kept.isFetching) };
}

/** Spotify refuses a search past 250 characters. */
const NAME_MAX = 200;

/** Up to ten songs Spotify's search finds by the artist: the name finds others who share it, so theirs are left out. */
async function searchSongs(artist: { id: string; name: string }, signal: AbortSignal): Promise<Track[]> {
	// A search has no way to write a quote inside quotes: it would end the name there.
	const name = artist.name.replace(/["“”„]/g, " ").replace(/\s+/g, " ").trim().slice(0, NAME_MAX);
	const data = await spotify<{ tracks?: { items?: unknown } }>("/search", { query: { q: `artist:"${name}"`, type: "track", limit: 10 }, signal });
	const items: unknown = data?.tracks?.items;
	const seen = new Set<string>();
	return (Array.isArray(items) ? items : []).flatMap((raw) => {
		const song = track(raw);
		if (!song || !isBy(artist.id)(song)) return [];
		// The same song from its single and from its album is one song here.
		const title = foldText(song.name);
		if (seen.has(title)) return [];
		seen.add(title);
		return song;
	});
}

/** Some of an artist's songs, asked for once `wanted`. */
export function useArtistSongs(artist: { id: string; name: string } | undefined, wanted: boolean) {
	const { scope, enabled } = useSession();
	return useQuery({
		queryKey: [scope, "artist-songs", artist?.id],
		queryFn: ({ signal }) => (artist ? searchSongs(artist, signal) : []),
		enabled: enabled && wanted && Boolean(artist),
		staleTime: 60 * 60_000,
	});
}
