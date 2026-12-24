/**
 * Which artists New releases checks: those in the user's playlists, the artists they follow and
 * their top artists, ranked by how much they seem to matter to them. Pure; the scan gathers the
 * sources (`scan.ts`).
 */
import { isItemId } from "../settings/layout";
import type { ArtistRef, PlaylistItem } from "../spotify/types";

/** The most artists checked: about 300 requests a day at most, half the daily allowance. */
export const MAX_ARTISTS = 150;

/** An artist and how many of a playlist's songs they're on. */
export type ArtistCount = [id: string, name: string, songs: number];

export interface ArtistSources {
	/** Each playlist's artists. */
	playlists: readonly (readonly ArtistCount[])[];
	followed: readonly Pick<ArtistRef, "id" | "name">[];
	/** Top artists, over any time range (an artist in two counts once). */
	top: readonly Pick<ArtistRef, "id" | "name">[];
}

export interface RankedArtist {
	id: string;
	name: string;
	score: number;
}

const FOLLOWED = 10;
const TOP = 5;

/** The artists of a playlist's songs, each with the number of songs they're on (local files have no artist id). */
export function artistsOf(items: readonly PlaylistItem[]): ArtistCount[] {
	const counts = new Map<string, ArtistCount>();
	for (const { track } of items) {
		for (const a of track.artists) {
			if (!isItemId(a.id)) continue;
			const entry = counts.get(a.id);
			if (entry) entry[2] += 1;
			else counts.set(a.id, [a.id, a.name, 1]);
		}
	}
	return [...counts.values()];
}

/**
 * The artists to check, most relevant first, at most MAX_ARTISTS: one point per song in the
 * playlists, ten for an artist followed, five for a top artist.
 */
export function rankArtists(sources: ArtistSources, max = MAX_ARTISTS): RankedArtist[] {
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
		.slice(0, max);
}
