import { afterEach, describe, expect, it } from "vitest";
import { queryClient, queueKey } from "../spotify/queries";
import type { PlaybackState, Queue } from "../spotify/types";
import { endWithList, goesRound, listPlayed, nextSong, resetQueue, songAdded } from "./queue";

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
		// One queued on a phone comes first, which Statsify doesn't know of.
		expect(after("d", "zxabcdab", { queued: "x" })).toBe("zx");
	});

	it("leaves an answer that isn't the list again as it is", () => {
		expect(after("b", "cd")).toBe("cd");
		expect(after("b", "cdpqr")).toBe("cdpqr");
		expect(after("d", "abcx")).toBe("abcx");
		expect(after("b", "cdabcd", { order: "" })).toBe("cdabcd");
		expect(after("o", "pqr")).toBe("pqr");
		expect(after("d", "")).toBe("");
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

describe("the song Next plays, from the queue on hand", () => {
	afterEach(() => {
		resetQueue();
		queryClient.clear();
	});
	const next = (playing: string, over: Partial<PlaybackState> = {}) =>
		nextSong({ item: { uri: playing }, context: null, repeat: "off", shuffle: false, ...over } as PlaybackState)?.uri ?? null;
	const onHand = (currentUri: string | null, upcoming: string) =>
		queryClient.setQueryData(queueKey(), { currentUri, upcoming: list(upcoming), full: true } as Queue);

	it("is the first in it, or the one after the song playing where it is a few songs behind", () => {
		onHand("a", "bcdefg");
		expect(["a", "b", "c", "d", "e", "x"].map((playing) => next(playing))).toEqual(["b", "c", "d", "e", null, null]);
		// It names no song: what it follows can't be told.
		onHand(null, "bcdefg");
		expect(next("a")).toBeNull();
	});

	it("isn't known at the end of a list, unless the list repeats", () => {
		listPlayed([..."abc"]);
		onHand("c", "abcabc");
		expect(next("c")).toBeNull();
		expect(next("c", { repeat: "context" })).toBe("a");
		expect(next("c", { repeat: "track" })).toBeNull();
		// Shuffled, or in a list whose songs aren't known, where the end comes can't be told.
		expect(next("c", { shuffle: true })).toBeNull();
		onHand("b", "cabcab");
		expect(next("b")).toBe("c");
		expect(next("b", { context: { type: "playlist", uri: "spotify:playlist:p" } })).toBeNull();
	});

	it("isn't known until the queue has the song just added", () => {
		onHand("a", "bcdefg");
		songAdded("x", 1);
		expect(next("a")).toBeNull();
		onHand("a", "xbcdef");
		expect(next("a")).toBe("x");
	});
});
