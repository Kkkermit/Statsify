import type { Track } from "../spotify/types";

/** Text as a filter compares it: without case or accents, so "beyonce" finds "Beyoncé". */
export function foldText(s: string): string {
	return s
		.normalize("NFKD")
		.replace(/\p{M}/gu, "")
		.toLowerCase();
}

/** Whether any of `texts` holds `query`, compared as filters do (nothing typed matches everything). */
export function matchesText(query: string, ...texts: string[]): boolean {
	const q = foldText(query.trim());
	return !q || texts.some((text) => foldText(text).includes(q));
}

/** `matchesText` on a song's title, album and artists. */
export const matchesTrack = (t: Track, query: string): boolean =>
	matchesText(query, t.name, t.album.name, ...t.artists.map((a) => a.name));
