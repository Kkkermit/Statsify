/** Which artists New releases checks, ranked by how much they seem to matter to the user. */
import { isItemId } from "../settings/layout";
import type { ArtistRef, PlaylistItem } from "../spotify/types";

/** At two requests an artist, half the daily allowance (DAILY_REQUESTS). */
const MAX_ARTISTS = 150;

/** An artist and how many of a playlist's songs they're on. */
export type ArtistCount = [id: string, name: string, songs: number];

interface ArtistSources {
	playlists: readonly (readonly ArtistCount[])[];
	followed: readonly Pick<ArtistRef, "id" | "name">[];
	/** Over any time range: an artist in two counts once. */
	top: readonly Pick<ArtistRef, "id" | "name">[];
}

export interface RankedArtist {
	id: string;
	name: string;
	score: number;
}

/** Points for an artist followed and for a top artist; a song in a playlist is one. */
const FOLLOWED = 10;
const TOP = 5;

export function artistsOf(items: readonly PlaylistItem[]): ArtistCount[] {
	const counts = new Map<string, ArtistCount>();
	for (const { track } of items) {
		for (const a of track.artists) {
			// Local files have no artist id.
			if (!isItemId(a.id)) continue;
			const entry = counts.get(a.id);
			if (entry) entry[2] += 1;
			else counts.set(a.id, [a.id, a.name, 1]);
		}
	}
	return [...counts.values()];
}

/** The artists to check, most relevant first. */
export function rankArtists(sources: ArtistSources): RankedArtist[] {
	const scores = new Map<string, RankedArtist>();
	const add = (id: string, name: string, points: number) => {
		if (!isItemId(id) || !(points > 0)) return;
		const entry = scores.get(id);
		if (entry) entry.score += points;
		else scores.set(id, { id, name: name || "Unknown artist", score: points });
	};
	for (const playlist of sources.playlists) for (const [id, name, songs] of playlist) add(id, name, songs);
	for (const a of new Map(sources.followed.map((a) => [a.id, a])).values()) add(a.id, a.name, FOLLOWED);
	for (const a of new Map(sources.top.map((a) => [a.id, a])).values()) add(a.id, a.name, TOP);
	return [...scores.values()]
		.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1))
		.slice(0, MAX_ARTISTS);
}
