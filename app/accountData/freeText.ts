/**
 * Finds the user's words in files whose shape nobody has written down (taste profiles, prompts, voice
 * input, podcasts), by the names their keys are likely to have. Better none than the wrong ones, such as
 * Spotify's answers.
 */
import { isObj, letters, num, parseTime, str } from "./fields";
import { CAPS, text, type Obj } from "./parts";
import type { DatedText, PodcastsPart } from "./types";

/** How far into such a file to look, and at how many values. */
const DEPTH = 6;
const VISITS = 1_000_000;

export const PROMPT_KEYS = [
	"prompt",
	"userprompt",
	"prompttext",
	"input",
	"userinput",
	"inputtext",
	"query",
	"request",
	"text",
	"message",
	"content",
	"value",
];
export const VOICE_KEYS = [
	"utterance",
	"transcribedutterance",
	"transcript",
	"transcription",
	"transcribedtext",
	"recognizedtext",
	"command",
	"query",
	"text",
	"input",
	"content",
	"value",
];
export const TASTE_KEYS = [
	"summary",
	"tasteprofile",
	"profile",
	"description",
	"note",
	"usernote",
	"text",
	"content",
	"body",
	"message",
	"value",
];
const COMMENT_KEYS = [
	"comment",
	"commenttext",
	"reply",
	"answer",
	"response",
	"text",
	"body",
	"content",
	"message",
	"review",
	"selectedoption",
];
/** Keys that don't tell what they hold: a prompt's "text" is the prompt, its answer's isn't. */
const VAGUE = new Set([
	"text",
	"content",
	"value",
	"message",
	"body",
	"description",
	"profile",
	"query",
	"request",
	"command",
]);
/** Where a value is: under one of the keys looked for, in one of the file's records, or in some detail of a record. */
type Place = "words" | "record" | "detail";
const keysAt = (place: Place, keys: string[]) => (place === "detail" ? keys.filter((k) => !VAGUE.has(k)) : keys);

const TIME_KEYS = ["timestamp", "createdat", "creationtime", "creationdate", "created", "time", "date", "datetime"];

const keyNames = new Map<string, string>();
function keyName(k: string): string {
	let name = keyNames.get(k);
	if (name === undefined) {
		name = letters(k.slice(0, 60)).replace(/ies$/, "y").replace(/s$/, "");
		if (keyNames.size < 1_000) keyNames.set(k, name);
	}
	return name;
}

/** An object's values by their keys' letters, a plural as its singular. */
function byKey(x: Obj): Map<string, unknown> {
	const out = new Map<string, unknown>();
	for (const k of Object.keys(x)) if (!out.has(keyName(k))) out.set(keyName(k), x[k]);
	return out;
}

function timeIn(keys: Map<string, unknown>): number | null {
	for (const k of TIME_KEYS) {
		const at = parseTime(keys.get(k));
		if (at !== null) return at;
	}
	for (const [k, v] of keys) {
		const at = /(time|date|at|timestamp)$/.test(k) ? parseTime(v) : null;
		if (at !== null) return at;
	}
	return null;
}

/** The text in `v`, unless it's a link, an id, a date or a code. */
function readable(v: unknown): string | null {
	const s = text(v, CAPS.long);
	if (!s || !/\p{L}/u.test(s) || /^(spotify:|https?:)\S*$/i.test(s)) return null;
	if (/^[\w+/=-]{16,}$/.test(s) && /\d/.test(s)) return null;
	return parseTime(s) === null ? s : null;
}

/**
 * The texts under one of `keys` (likeliest first), with the time nearest to each. `onePerRecord`: a
 * request is one text, where a summary has notes too.
 */
export function findTexts(root: unknown, keys: string[], onePerRecord: boolean): DatedText[] {
	const found: DatedText[] = [];
	let visits = 0;
	const visit = (v: unknown, at: number | null, place: Place, depth: number): void => {
		if (depth > DEPTH || ++visits > VISITS) return;
		if (Array.isArray(v)) for (const x of v) visit(x, at, place, depth + 1);
		else if (!isObj(v)) {
			const words = place === "words" ? readable(v) : null;
			if (words) found.push({ text: words, at });
		} else {
			if (/^(assistant|system|model|bot|ai|dj|spotify)$/i.test(str(v, "role", "sender", "author") ?? "")) return;
			const own = byKey(v);
			let when = timeIn(own);
			if (when === null) for (const x of own.values()) if (when === null && isObj(x)) when = timeIn(byKey(x));
			when ??= at;
			const before = found.length;
			const known = keysAt(place, keys);
			for (const k of known) {
				if (own.has(k)) visit(own.get(k), when, "words", depth + 1);
				if (onePerRecord && found.length > before) return;
			}
			// The records are in the file's lists, unless it is one itself.
			const listed = depth === 0 && found.length === before ? "record" : "detail";
			for (const [k, x] of own)
				if (x !== null && typeof x === "object" && !known.includes(k))
					visit(x, when, Array.isArray(x) ? listed : "detail", depth + 1);
		}
	};
	visit(root, null, "words", 0);
	return found;
}

const SHOW_KEYS = ["show", "showname", "showtitle", "podcast", "podcastname", "podcasttitle"];
const EPISODE_KEYS = ["episode", "episodename", "episodetitle"];
const RATING_KEYS = ["rating", "star", "starrating", "ratingvalue", "score"];

/** The name under one of `keys`, or in the show or episode there. */
function nameIn(own: Map<string, unknown>, keys: string[]): string | null {
	for (const k of keys) {
		const v = own.get(k);
		const name = readable(isObj(v) ? str(v, "name", "title", "showName", "episodeName") : v);
		if (name) return name;
	}
	return null;
}

/** A rating, which may be in an object of its own. */
function starsIn(own: Map<string, unknown>): number | null {
	for (const k of RATING_KEYS) {
		const v = own.get(k);
		const stars = num(isObj(v) ? v : { value: v }, "value", "stars", "rating", "score");
		if (stars !== null) return stars;
	}
	return null;
}

/** The ratings, and what was written, wherever they are in a podcast interactivity file. */
export function readPodcasts(root: unknown): PodcastsPart {
	const out: PodcastsPart = { ratings: [], comments: [] };
	let visits = 0;
	type About = { show: string | null; episode: string | null; at: number | null };
	const visit = (v: unknown, about: About, place: Place, depth: number): void => {
		if (depth > DEPTH || ++visits > VISITS) return;
		if (Array.isArray(v)) for (const x of v) visit(x, about, place, depth + 1);
		else if (!isObj(v)) {
			const words = place === "words" ? readable(v) : null;
			if (words) out.comments.push({ text: words, ...about });
		} else {
			const own = byKey(v);
			const here: About = {
				show: nameIn(own, SHOW_KEYS) ?? about.show,
				episode: nameIn(own, EPISODE_KEYS) ?? about.episode,
				at: timeIn(own) ?? about.at,
			};
			const stars = starsIn(own);
			const rated = here.show ?? nameIn(own, ["name", "title"]);
			// 0.8 is on some other scale.
			if (stars && stars <= 5 && Number.isInteger(stars) && rated)
				out.ratings.push({ show: rated, stars, at: here.at });
			const known = keysAt(place, COMMENT_KEYS);
			const words = known.reduce<string | null>((w, k) => w ?? readable(own.get(k)), null);
			if (words) {
				// Any other words in the record are someone else's: the replies, a poll's other answers.
				out.comments.push({ text: words, ...here });
				return;
			}
			const listed = depth === 0 ? "record" : "detail";
			for (const [k, x] of own)
				if (x !== null && typeof x === "object")
					visit(x, here, known.includes(k) ? "words" : Array.isArray(x) ? listed : "detail", depth + 1);
		}
	};
	visit(root, { show: null, episode: null, at: null }, "record", 0);
	return out;
}

/** Written for a machine: "1P_Custom_Coffee Drinkers_UK_21Aug2023" or "Coffee_Drinkers", not "Coffee Drinkers". */
const CODED = /^[123]P[\s_]|_/i;
const CODE_START = /^(?:[123]P[\s_]+(?:Custom[\s_]+)?|Custom_+)/i;
const CODE_DATES = /(?:[\s_]+(?:\d{1,2}[A-Za-z]{3,9}\d{2,4}|Q[1-4][\s_]?\d{4}|\d{4}[_-]\d\d[_-]\d\d|20\d{6}))+[\s_]*$/;

/** "Coffee Drinkers UK" for "1P_Custom_Coffee Drinkers_UK_21Aug2023", or null for an id nobody can read. */
export function interestName(raw: unknown): string | null {
	let s = text(raw);
	if (!s) return null;
	if (CODED.test(s))
		s = s
			.replace(CODE_START, "")
			.replace(CODE_DATES, "")
			.replace(/[\s_]+/g, " ")
			.trim();
	return /\p{L}{3}/u.test(s) && readable(s) ? s : null;
}
