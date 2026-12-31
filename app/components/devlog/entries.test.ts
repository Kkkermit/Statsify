import { describe, expect, it } from "vitest";
import type { LogEntry } from "../../lib/devlog";
import {
	attemptsIn,
	filterFor,
	groupProblems,
	howLong,
	lineOf,
	noteOf,
	onTab,
	partsOf,
	statusInWords,
	textOf,
	titleOf,
	triesOf,
} from "./entries";

let id = 0;
const T = Date.UTC(2026, 11, 31, 9);
const entry = (e: Partial<LogEntry>): LogEntry => ({
	id: ++id,
	t: T,
	kind: "info",
	source: "test",
	message: "x",
	...e,
});
const URL_TOP = "https://api.spotify.com/v1/me/top/tracks?limit=50";
const call = (
	status: number | string,
	at: number,
	more: Partial<LogEntry> = {},
	response: Record<string, unknown> = {},
): LogEntry =>
	entry({
		kind: "api",
		source: "spotify",
		method: "GET",
		url: URL_TOP,
		message: `GET ${URL_TOP} → ${status}`,
		status,
		ok: status === 200,
		ms: 100,
		t: T + at,
		data: { request: { authorization: "•••" }, response: { status, ...response } },
		...more,
	});
const refusal = { body: { error: { status: 429, message: "API rate limit exceeded" } }, retryAfter: "5" };

describe("a request's story", () => {
	const story = [
		call(200, 0),
		call(500, 1_000, { count: 2, last: T + 1_700 }),
		call(429, 3_000, {}, refusal),
		entry({ message: "between" }),
		call(200, 8_200),
		call(200, 13_000),
	];

	it("says which try got through, and what the others were told", () => {
		const attempts = attemptsIn(story);
		expect(story.map((e) => noteOf(e, attempts.get(e.id)))).toEqual([
			"",
			"",
			"Too many requests: asked to wait 5 s · Tried again 1.2 s after 2 failed tries",
			"",
			"Worked after 3 failed tries",
			"",
		]);
		expect(statusInWords(story[2])).toBe("Too many requests: asked to wait 5 s");
	});

	it("counts the tries that share an entry, whose latest is the one shown", () => {
		const other = `${URL_TOP}&time_range=medium_term`;
		const tries = [
			call(500, 0),
			call(500, 50, { url: other }),
			call(500, 900, { count: 2, last: T + 2_500 }),
			call(200, 5_000),
		];
		const attempts = attemptsIn(tries);
		expect(tries.map((e) => noteOf(e, attempts.get(e.id)))).toEqual([
			"",
			"",
			"Tried again after 2 failed tries",
			"Worked after 3 failed tries",
		]);
	});

	it("lists every try of it, not the calls before and after", () => {
		for (const e of [story[1], story[2], story[4]]) expect(triesOf(story, e)).toEqual([story[1], story[2], story[4]]);
		expect(triesOf(story, story[5])).toEqual([story[5]]);
		expect(triesOf(story, story[3])).toEqual([story[3]]);
	});

	it("takes a call long after a failure for a new one, and one the app cancelled for none", () => {
		const late = [call(500, 0), call("cancelled", 1_000), call(200, 120_000)];
		expect(attemptsIn(late).size).toBe(0);
	});

	it("gives the wait as a time, or not at all when Spotify gave none", () => {
		expect(statusInWords(call(429, 0, {}, { retryAfter: new Date(T + 90_000).toUTCString() }))).toBe(
			"Too many requests: asked to wait 1.5 min",
		);
		expect(statusInWords(call(429, 0))).toBe("Too many requests");
		expect(statusInWords(call(429, 0, {}, { retryAfter: "soon" }))).toBe("Too many requests");
	});

	it("names it by its path, with why it failed", () => {
		expect(titleOf(story[0])).toBe("GET /v1/me/top/tracks?limit=50");
		expect(
			noteOf(call(400, 0, {}, { body: { error: "invalid_grant", error_description: "Refresh token revoked" } })),
		).toBe("Refresh token revoked · invalid_grant");
		expect(
			noteOf(
				call("network error", 0, { data: { error: { name: "TypeError", message: "Failed to fetch", stack: "" } } }),
			),
		).toBe("Failed to fetch");
	});
});

describe("finding entries", () => {
	it("puts failed requests and commands with the errors, and each on its own tab", () => {
		const failed = call(500, 0);
		const command = entry({ kind: "ipc", source: "desktop", status: "error", ok: false });
		const logged = entry({ kind: "error", source: "console" });
		const thrown = entry({ kind: "error", source: "uncaught" });
		const toast = entry({ kind: "error", source: "toast" });
		const on = (tab: Parameters<typeof onTab>[1]) =>
			[failed, command, logged, thrown, toast].filter((e) => onTab(e, tab));
		expect(on("errors")).toHaveLength(5);
		expect(on("network")).toEqual([failed]);
		expect(on("desktop")).toEqual([command]);
		expect(on("console")).toEqual([logged, thrown]);
		expect(on("events")).toEqual([toast]);
		expect(onTab(call("cancelled", 0), "errors")).toBe(false);
	});

	it("filters by every word, in any order, and leaves out those with a minus", () => {
		const e = call(429, 0, {}, refusal);
		for (const query of ["", "429", "limit TOP/tracks 429", "-lrclib spotify", "rate"])
			expect(filterFor(query)(e), query).toBe(true);
		for (const query of ["429 lrclib", "-429", "tracks -spotify"]) expect(filterFor(query)(e), query).toBe(false);
	});

	it("counts a problem once, however far apart it came up", () => {
		const first = entry({ kind: "warn", message: "slow", t: T });
		const again = entry({ kind: "warn", message: "slow", t: T + 60_000, count: 3, last: T + 61_000 });
		const other = entry({ kind: "error", message: "broken", t: T + 30_000 });
		expect(groupProblems([again, other, first])).toEqual([
			{ ...again, id: first.id, t: T, last: T + 61_000, count: 4 },
			other,
		]);
	});
});

describe("reading an entry", () => {
	it("shows an error as its stack with the lines apart, and what caused it", () => {
		const error = {
			name: "TypeError",
			message: "x is undefined",
			stack: "TypeError: x is undefined\n    at draw (app.js:1:2)",
			status: 500,
			cause: { name: "Error", message: "gone", stack: "read@app.js:3:4" },
		};
		expect(textOf(error)).toBe(
			'TypeError: x is undefined\n    at draw (app.js:1:2)\n{\n  "status": 500\n}\nCaused by: Error: gone\nread@app.js:3:4',
		);
		expect(partsOf(entry({ data: { file: "app.js", line: 1, error } })).map((p) => p.title)).toEqual(["Error", "Data"]);
	});

	it("splits a request into what was sent and what came back, without the empty parts", () => {
		expect(partsOf(call(200, 0, { data: { request: {}, response: { status: 200 } } }))).toEqual([
			{ title: "Answer", text: '{\n  "status": 200\n}' },
		]);
		expect(partsOf(entry({ data: undefined }))).toEqual([]);
		expect(partsOf(entry({ data: "plain" }))).toEqual([{ title: "Data", text: "plain" }]);
	});

	it("makes a line for a report", () => {
		expect(lineOf(call(429, 0, { count: 3, last: T + 2_000 }, refusal))).toBe(
			`2026-12-31T09:00:00.000Z ERROR spotify: GET ${URL_TOP} → 429 (100 ms, 3 times until 2026-12-31T09:00:02.000Z, Too many requests: asked to wait 5 s)`,
		);
		expect(howLong(1_000)).toBe("1 s");
		expect(howLong(5_400_000)).toBe("1.5 h");
	});
});
