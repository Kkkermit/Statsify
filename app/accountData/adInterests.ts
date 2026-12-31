/** What the names in `Inferences.json` mean: Spotify writes them for the machines that choose the ads. */
import { compareNames, foldText } from "../lib/search";
import type { InterestsPart } from "./types";

export type AdGroupId = "music" | "interests" | "buying" | "events" | "advertisers" | "habits";

interface AdInterest {
	group: AdGroupId;
	name: string;
}

/** At the end of a code: "_UK_21Aug2023", "_Q3 2024", "_20240131". */
const DATES = /(?:[\s_]+(?:\d{1,2}[A-Za-z]{3,9}\d{2,4}|Q[1-4][\s_]?\d{4}|\d{4}[_-]\d\d[_-]\d\d|20\d{6}))+[\s_]*$/;
/** "_d20187", "_aea11ff3-0090-417e-ba67-6fd56ffc37d5". Six letters without a digit are a word ("Decade"). */
const ID = /[\s_]+(?:(?=[a-f]*\d)[0-9a-f]{6}|[0-9a-f]{8}(?:-?[0-9a-f]{4}){3}-?[0-9a-f]{12}|\d{6,})$/i;

/** The words of `s`, or null for an id or a date nobody can read. */
function words(s: string): string | null {
	const plain = s
		.replace(DATES, "")
		.replace(ID, "")
		.replace(/\(\d+ days?\)|\((?:1P|2P|3P)\)|\[(?:advertiser-restricted|required)\]/gi, " ")
		.replace(/[\s_]+/g, " ")
		.trim();
	const letters = plain.match(/\p{L}/gu)?.length ?? 0;
	// Long, with digits and without a space: an id.
	return letters < 2 || (plain.length >= 16 && /\d/.test(plain) && !/\s/.test(plain)) ? null : plain;
}

/** Null for what only says something to Spotify: a code, an id, a test. */
export function adInterest(code: string): AdInterest | null {
	// One separator at a time: the patterns would try every way to split a long run of them.
	const raw = code.replace(/([\s_])[\s_]+/g, "$1");
	const found = (group: AdGroupId, s: string | undefined): AdInterest | null => {
		const name = s ? words(s) : null;
		return name ? { group, name } : null;
	};
	// "Interest | Music | Rock | Rock(1P)", "Purchase Intent* | Finance | Finance | Finance(1P)"
	const levels = raw.split("|").map((s) => s.trim());
	if (levels.length > 1) {
		if (/^purchase/i.test(levels[0])) return found("buying", levels.at(-1));
		return found(/^music$/i.test(levels[1]) ? "music" : "interests", levels.at(-1));
	}
	// Targets by id, and what Spotify's own systems go by.
	if (/^(anti-)?targeting:/i.test(raw) || /artist[\s_]?affinity|demographic[\s_]driver/i.test(raw)) return null;
	const company = /^custom[\s_]audience[\s_](.+)$/i.exec(raw);
	if (company) return found("advertisers", company[1].replace(/\s+business$/i, ""));
	const event = /event[\s_]?affinity[\s_]+(.+)$/i.exec(raw);
	if (event) return /^test\b|^test_/i.test(event[1]) ? null : found("events", event[1]);
	const genre = /^(?:[123]P[\s_]+)?(?:custom[\s_]+)?(.+?)[\s_]subgenre[\s_]targeting$/i.exec(raw);
	if (genre) return found("music", genre[1]);
	const playlist = /^algorithmic[\s_](?:\[\w+\][\s_])?(.+?)[\s_]sponsored[\s_]playlist/i.exec(raw);
	if (playlist) return found("habits", `Listens to ${playlist[1]}`);
	const likeness = /^2P[\s_]+(.+?)[\s_]lookalike$/i.exec(raw);
	if (likeness) return found("advertisers", likeness[1].replace(/^spotify[\s_]+/i, ""));
	const custom = /^[123]P[\s_]+(?:custom(?:[\s_]+|$))?(.*)$/i.exec(raw);
	return found(custom ? "habits" : "interests", custom?.[1] ?? raw);
}

const ORDER: AdGroupId[] = ["interests", "music", "buying", "events", "advertisers", "habits"];

/** The readable ones by what they are, each once and by name, and how many were codes. */
export function adInterests(part: InterestsPart | undefined): {
	groups: { id: AdGroupId; names: string[] }[];
	codes: number;
} {
	const groups = new Map(ORDER.map((id) => [id, new Map<string, string>()]));
	let codes = 0;
	for (const raw of part?.interests ?? []) {
		const read = adInterest(raw);
		if (!read) codes++;
		else {
			const names = groups.get(read.group)!;
			const key = foldText(read.name);
			if (!names.has(key)) names.set(key, read.name);
		}
	}
	return {
		groups: ORDER.map((id) => ({ id, names: [...groups.get(id)!.values()].sort(compareNames) })).filter(
			(g) => g.names.length,
		),
		codes: codes + (part?.codes ?? 0),
	};
}
