import type { Track } from "../spotify/types";

/**
 * The marks people leave out when they type: accents, Hebrew points, Arabic vowel signs. Not those
 * of Thai, Hindi or Japanese, without which "ดี" and "ดู" would be the same word.
 */
const LEFT_OUT = /(?=\p{M})[\u0300-\u036f\u0591-\u05c7\u0610-\u061a\u064b-\u065f\u0670\ufe0f]/gu;

/** Without case or accents, so "beyonce" finds "Beyoncé". */
export function foldText(s: string): string {
	return s.normalize("NFKD").replace(LEFT_OUT, "").toLowerCase();
}

/** Whether any of `texts` holds `query`. An empty query matches everything. */
export function matchesText(query: string, ...texts: string[]): boolean {
	const q = foldText(query.trim());
	return !q || texts.some((text) => foldText(text).includes(q));
}

export const matchesTrack = (t: Track, query: string): boolean =>
	matchesText(query, t.name, t.album.name, ...t.artists.map((a) => a.name));

/** The order of names in a list: accents and case aside, and "Mix 2" before "Mix 10". */
export const compareNames = new Intl.Collator(undefined, { sensitivity: "base", numeric: true }).compare;
