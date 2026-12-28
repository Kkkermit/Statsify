/**
 * An artist's songs, for their page. Development Mode has no artist's top tracks, so these are the
 * songs you've liked, as kept on this device, and what a search finds. Apart from `queries.ts`, which
 * loads at start-up.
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
 * An artist's songs in Liked Songs, already loaded or kept on this device. Never downloaded for this:
 * Spotify can only list them all. `ready` once it's known what there is.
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

/** Leaves room in Spotify's 250 characters for the rest of the search. */
const NAME_MAX = 200;

/** Up to ten songs by the artist. A name also finds its namesakes, whose songs are left out. */
async function searchSongs(artist: { id: string; name: string }, signal: AbortSignal): Promise<Track[]> {
	// A quote inside the quotes would end the name there.
	const name = artist.name.replace(/["“”„]/g, " ").replace(/\s+/g, " ").trim().slice(0, NAME_MAX);
	const data = await spotify<{ tracks?: { items?: unknown } }>("/search", { query: { q: `artist:"${name}"`, type: "track", limit: 10 }, signal });
	const items: unknown = data?.tracks?.items;
	const seen = new Set<string>();
	return (Array.isArray(items) ? items : []).flatMap((raw) => {
		const song = track(raw);
		if (!song || !isBy(artist.id)(song)) return [];
		// A song from its single and from its album counts once.
		const title = foldText(song.name);
		if (seen.has(title)) return [];
		seen.add(title);
		return song;
	});
}

export function useArtistSongs(artist: { id: string; name: string } | undefined, wanted: boolean) {
	const { scope, enabled } = useSession();
	return useQuery({
		queryKey: [scope, "artist-songs", artist?.id],
		queryFn: ({ signal }) => (artist ? searchSongs(artist, signal) : []),
		enabled: enabled && wanted && Boolean(artist),
		staleTime: 60 * 60_000,
	});
}
