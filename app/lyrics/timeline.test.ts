import { describe, expect, it } from "vitest";
import { activeIndex, buildLyrics, buildTimeline, parseLrc, plainLines, progressOf, tokenize } from "./timeline";
import { LIMITS, type LyricsRecord, type TimedLine } from "./types";

const record = (r: Partial<LyricsRecord>): LyricsRecord => ({ id: 1, instrumental: false, plainLyrics: null, syncedLyrics: null, lyricsfile: null, source: "lrclib", ...r });
const lines = (items: ReturnType<typeof buildTimeline>) => items.filter((i): i is TimedLine => i.kind === "line");

describe("parseLrc", () => {
	it("reads every timestamp format", () => {
		const raw = parseLrc("[00:01.5]tenths\n[00:02.25]hundredths\n[00:03.125]millis\n[00:04]whole\n[1:05:50]colon fraction\n[100:00.00]long");
		expect(raw.map((l) => [l.time, l.text])).toEqual([
			[1_500, "tenths"],
			[2_250, "hundredths"],
			[3_125, "millis"],
			[4_000, "whole"],
			[65_500, "colon fraction"],
			[6_000_000, "long"],
		]);
	});

	it("repeats lines with several timestamps and sorts them", () => {
		const raw = parseLrc("[00:30.00][00:10.00]chorus\n[00:20.00]verse");
		expect(raw.map((l) => [l.time, l.text])).toEqual([
			[10_000, "chorus"],
			[20_000, "verse"],
			[30_000, "chorus"],
		]);
	});

	it("ignores metadata, applies [offset] and keeps blank timed lines as breaks", () => {
		const raw = parseLrc("\uFEFF[ar:Someone]\n[ti:Song]\n[offset:+500]\r\n[00:10.00]first\r\n[00:14.00]\r\nnot timed\n[00:20.00] second ");
		expect(raw.map((l) => [l.time, l.text])).toEqual([
			[9_500, "first"],
			[13_500, ""],
			[19_500, "second"],
		]);
	});

	it("reads enhanced LRC word tags", () => {
		const [line] = parseLrc("[00:12.00]<00:12.00>Hello <00:12.50>wide <00:13.00>world<00:14.20>");
		expect(line.text).toBe("Hello wide world");
		expect(line.words).toEqual([
			{ text: "Hello", space: true, start: 12_000 },
			{ text: "wide", space: true, start: 12_500 },
			{ text: "world", space: false, start: 13_000 },
		]);
		expect(line.end).toBe(14_200);
	});

	it("survives garbage without throwing", () => {
		expect(parseLrc("")).toEqual([]);
		expect(parseLrc("[xx:yy]nope\n[00:aa.00]bad\n<<>>\n[]")).toEqual([]);
		expect(() => parseLrc("[00:01.00]".repeat(50_000))).not.toThrow();
	});
});

describe("tokenize", () => {
	it("splits on whitespace and keeps track of spaces", () => {
		expect(tokenize("  Hello,   world! ")).toEqual([
			{ text: "Hello,", space: true },
			{ text: "world!", space: false },
		]);
	});

	it("splits CJK text into characters", () => {
		expect(tokenize("夜に 駆ける").map((t) => t.text)).toEqual(["夜", "に", "駆", "け", "る"]);
		expect(tokenize("夜に 駆ける")[1].space).toBe(true);
	});

	it("caps very long lines", () => {
		expect(tokenize(Array.from({ length: 500 }, (_, i) => `w${i}`).join(" "))).toHaveLength(120);
	});
});

describe("buildTimeline", () => {
	it("spreads words across a line, longer words taking longer", () => {
		const [line] = lines(buildTimeline(parseLrc("[00:01.00]I remember everything\n[00:05.00]next"), 60_000));
		expect(line.words.map((w) => w.text)).toEqual(["I", "remember", "everything"]);
		expect(line.words[0].start).toBe(1_000);
		for (let i = 1; i < line.words.length; i++) expect(line.words[i].start).toBe(line.words[i - 1].end);
		const dur = (i: number) => line.words[i].end - line.words[i].start;
		expect(dur(1)).toBeGreaterThan(dur(0));
		// A breath before the next line.
		expect(line.end).toBeLessThan(5_000);
		expect(line.end).toBeGreaterThan(4_000);
	});

	it("doesn't stretch a line across a long instrumental break, and adds a gap there", () => {
		const items = buildTimeline(parseLrc("[00:01.00]short line\n[00:40.00]after the solo"), 200_000);
		const [first] = lines(items);
		expect(first.end - first.start).toBeLessThan(4_000);
		const gap = items.find((i) => i.kind === "gap" && i.start > 0)!;
		expect(gap).toMatchObject({ kind: "gap", end: 40_000 });
		expect(gap.start).toBeGreaterThan(first.end);
	});

	it("adds an intro gap only when the music runs a while before the first line", () => {
		expect(buildTimeline(parseLrc("[00:12.00]late start"), 100_000)[0]).toEqual({ kind: "gap", start: 0, end: 12_000 });
		expect(buildTimeline(parseLrc("[00:01.00]straight in"), 100_000)[0].kind).toBe("line");
	});

	it("treats a blank timed line as the end of the previous line", () => {
		const [first] = lines(buildTimeline(parseLrc("[00:10.00]held note\n[00:11.00]\n[00:30.00]back"), 100_000));
		expect(first.end).toBeLessThanOrEqual(11_000);
	});

	it("shows a second line with the same timestamp as a sub-line", () => {
		const items = lines(buildTimeline(parseLrc("[00:10.00]Bonjour\n[00:10.00](Hello)\n[00:14.00]next"), 100_000));
		expect(items).toHaveLength(2);
		expect(items[0]).toMatchObject({ text: "Bonjour", sub: "(Hello)" });
	});

	it("uses real word timing when the source has it", () => {
		const [line] = lines(buildTimeline(parseLrc("[00:12.00]<00:12.00>Hello <00:12.50>wide <00:13.00>world<00:14.20>\n[00:20.00]next"), 60_000));
		expect(line.words.map((w) => [w.start, w.end])).toEqual([
			[12_000, 12_500],
			[12_500, 13_000],
			[13_000, 14_200],
		]);
		expect(line.end).toBe(14_200);
	});

	it("keeps the last line within the song", () => {
		const [line] = lines(buildTimeline(parseLrc("[03:00.00]the end"), 182_000));
		expect(line.end).toBeLessThanOrEqual(182_000);
	});
});

describe("activeIndex and progressOf", () => {
	const items = buildTimeline(parseLrc("[00:05.00]one\n[00:08.00]two\n[00:11.00]three"), 30_000);
	it("finds the line playing now", () => {
		expect(items[0].kind).toBe("gap"); // 5 s intro
		expect(activeIndex(items, 0)).toBe(0);
		expect(activeIndex(items, 4_999)).toBe(0);
		expect(activeIndex(items, 5_000)).toBe(1);
		expect(activeIndex(items, 9_000)).toBe(2);
		expect(activeIndex(items, 999_999)).toBe(3);
		expect(activeIndex([], 1_000)).toBe(-1);
		expect(activeIndex(buildTimeline(parseLrc("[00:02.00]x"), 9_000), 1_000)).toBe(-1);
	});
	it("measures progress through a span", () => {
		expect(progressOf({ start: 100, end: 200 }, 50)).toBe(0);
		expect(progressOf({ start: 100, end: 200 }, 150)).toBe(0.5);
		expect(progressOf({ start: 100, end: 200 }, 250)).toBe(1);
		expect(progressOf({ start: 100, end: 100 }, 100)).toBe(0);
		expect(progressOf({ start: 100, end: 100 }, 101)).toBe(1);
	});
});

describe("buildLyrics", () => {
	it("prefers word timing, then line timing, then plain text", () => {
		const lyricsfile = "lines:\n  - text: Hi\n    start_ms: 1000\n    words:\n      - text: 'Hi'\n        start_ms: 1000\n";
		expect(buildLyrics(record({ lyricsfile, syncedLyrics: "[00:01.00]Hi" }), 10_000)).toMatchObject({ kind: "synced", wordSynced: true });
		expect(buildLyrics(record({ syncedLyrics: "[00:01.00]Hi", plainLyrics: "Hi" }), 10_000)).toMatchObject({ kind: "synced", wordSynced: false });
		expect(buildLyrics(record({ syncedLyrics: "not lrc", plainLyrics: "Hi\nthere" }), 10_000)).toEqual({ kind: "plain", lines: ["Hi", "there"], source: "lrclib" });
		expect(buildLyrics(record({ instrumental: true }), 10_000)).toEqual({ kind: "instrumental", source: "lrclib" });
		expect(buildLyrics(record({}), 10_000)).toEqual({ kind: "missing" });
		expect(buildLyrics(null, 10_000)).toEqual({ kind: "missing" });
	});

	it("falls back to the LRC when the Lyricsfile can't be read", () => {
		expect(buildLyrics(record({ lyricsfile: "lines: [broken", syncedLyrics: "[00:01.00]Hi" }), 10_000)).toMatchObject({ kind: "synced", wordSynced: false });
	});

	it("tidies plain lyrics into stanzas", () => {
		expect(plainLines("\n\nVerse one\r\nline two\n\n\n\nChorus\n\n")).toEqual(["Verse one", "line two", "", "Chorus"]);
	});
});

it("lays out no more text than a file can hold, however often its lines repeat", () => {
	const text = "la ".repeat(500);
	const length = (syncedLyrics: string) => {
		const lyrics = buildLyrics(record({ syncedLyrics }), 200_000);
		if (lyrics.kind !== "synced") throw new Error(lyrics.kind);
		return lines(lyrics.items).reduce((n, l) => n + l.text.length + (l.sub?.length ?? 0), 0);
	};
	const stamps = Array.from({ length: 1_000 }, (_, i) => `[${Math.floor(i / 60)}:${i % 60}]`).join("");
	for (const crafted of [stamps + text, `[0:01]first\n${"[0:01]".repeat(1_000)}${text}`]) {
		expect(length(crafted)).toBeGreaterThan(text.length);
		expect(length(crafted)).toBeLessThan(LIMITS.chars * 1.01);
	}
});

// A case takes a few hundred milliseconds at most; a parser that backtracks would take minutes.
it("stays fast on crafted input", { timeout: 30_000 }, () => {
	const cases = [
		() => parseLrc(`${"[00:01.00]".repeat(10_000)}${"<00:01.00>x ".repeat(10_000)}`),
		() => parseLrc(`[ar:${" ".repeat(150_000)}`),
		() => buildLyrics(record({ syncedLyrics: `[00:01.00]${"w ".repeat(99_000)}` }), 60_000),
	];
	for (const run of cases) {
		const started = performance.now();
		expect(() => run()).not.toThrow();
		expect(performance.now() - started).toBeLessThan(3_000);
	}
});
