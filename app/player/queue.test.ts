import { describe, expect, it } from "vitest";
import type { Queue } from "../spotify/types";
import { endWithList, goesRound } from "./queue";

const list = (uris: string) => [...uris].map((uri) => ({ uri }));
/** What Up next shows of `upcoming` after `current`, on the album `abcd` unless `order` says otherwise. */
const after = (current: string, upcoming: string, { order = "abcd", queued = "", full = true } = {}) =>
	endWithList(list(upcoming), { current, order: [...order], queued: [...queued], full })
		.map((t) => t.uri)
		.join("");

describe("where Up next ends", () => {
	it("is after the last song when Spotify's answer goes round the list again", () => {
		expect(after("b", "cdabcdabcd")).toBe("cd");
		// Its last song over and over, or from the start.
		expect(after("b", "cdddddd")).toBe("cd");
		expect(after("d", "abcdabcd")).toBe("");
		expect(after("a", "aaaa", { order: "a" })).toBe("");
	});

	it("is never before a song queued by hand, from the same album even", () => {
		expect(after("b", "xycdabcd", { queued: "xy" })).toBe("xycd");
		expect(after("d", "xyabcd", { queued: "xy" })).toBe("xy");
		expect(after("d", "abcdabcdab", { queued: "abcd" })).toBe("abcd");
		expect(after("b", "abcdabcdcdabcdab", { queued: "abcdabcd" })).toBe("abcdabcdcd");
		expect(after("a", "aaaaaa", { order: "a", queued: "a" })).toBe("a");
		// One queued on a phone comes first: Statsify doesn't know of it, only of its own after it.
		expect(after("d", "zxabcdab", { queued: "x" })).toBe("zx");
	});

	it("leaves an answer that isn't the list again as it is", () => {
		expect(after("b", "cd")).toBe("cd");
		// Spotify's own suggestions after the last song, or songs queued elsewhere.
		expect(after("b", "cdpqr")).toBe("cdpqr");
		expect(after("d", "abcx")).toBe("abcx");
		expect(after("b", "cdabcd", { order: "" })).toBe("cdabcd");
		expect(after("o", "pqr")).toBe("pqr");
		expect(after("d", "")).toBe("");
		// Shorter than Spotify's answers get: all of it is to play.
		expect(after("d", "abcd", { full: false })).toBe("abcd");
	});
});

describe("an answer that goes round a short list", () => {
	const round = (currentUri: string, upcoming: string) => goesRound({ currentUri, upcoming: list(upcoming), full: true } as Queue);

	it("is told by the song playing coming back with the same songs after it", () => {
		expect(round("b", "cdabcdab")).toBe(true);
		expect(round("a", "aaaa")).toBe(true);
		// The song is in the list twice, or it comes once more at the end.
		expect(round("b", "cbdefg")).toBe(false);
		expect(round("b", "cdab")).toBe(false);
		expect(round("b", "cdefgh")).toBe(false);
	});
});
