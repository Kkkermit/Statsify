import { describe, expect, it } from "vitest";
import { parseLyricsfile, parseYamlSubset } from "./lyricsfile";
import { buildTimeline } from "./timeline";

describe("parseLyricsfile", () => {
	const doc = `version: '1.0'
metadata:
  title: Word Sync
  artist: "Test \\"Artist\\""
  instrumental: false
lines:
  - text: Hello world
    start_ms: 1000
    end_ms: 2600
    words:
      - text: 'Hello '
        start_ms: 1000
      - text: world
        start_ms: 1500
  - text: ignored when words exist
    start_ms: 3000
    words:
    - text: "beau"
      start_ms: 3000
    - text: "ti"
      start_ms: 3200
    - text: "ful "   # syllables of one word
      start_ms: 3400
    - text: day
      start_ms: 3800
  - text: no word timing here
    start_ms: 6000
plain: |
  Hello world
  beautiful day
`;

	it("reads the YAML subset LRCLIB writes", () => {
		const parsed = parseYamlSubset(doc) as Record<string, unknown>;
		expect(parsed.version).toBe("1.0");
		expect((parsed.metadata as Record<string, unknown>).artist).toBe('Test "Artist"');
		expect(parsed.plain).toBe("Hello world\nbeautiful day\n");
		expect((parsed.lines as unknown[]).length).toBe(3);
	});

	it("turns words into timed lines, joining syllables without spaces", () => {
		const raw = parseLyricsfile(doc)!;
		expect(raw.map((l) => l.text)).toEqual(["Hello world", "beautiful day", "no word timing here"]);
		expect(raw[0].words).toEqual([
			{ text: "Hello", space: true, start: 1000 },
			{ text: "world", space: false, start: 1500 },
		]);
		expect(raw[0].end).toBe(2600);
		expect(raw[1].words!.map((w) => [w.text, w.space])).toEqual([
			["beau", false],
			["ti", false],
			["ful", true],
			["day", false],
		]);
		expect(raw[2].words).toBeNull();
		const items = buildTimeline(raw, 20_000).filter((i) => i.kind === "line");
		expect(items[0].words[1]).toMatchObject({ start: 1500, end: 2600 });
		expect(items[2].words).toHaveLength(4);
	});

	it("keeps word timing when the text holds a Unicode line or paragraph separator", () => {
		const src = "lines:\n  - start_ms: 1000\n    words:\n      - text: \"Hello \"\n        start_ms: 1000\n      - text: world again\n        start_ms: 1500\n";
		const raw = parseLyricsfile(src);
		expect(raw?.[0].words?.map((w) => w.start)).toEqual([1000, 1500]);
		expect(raw?.[0].text).toContain("world again");
	});

	it("gives up on anything outside the subset, or with bad timing", () => {
		const bad = [
			"lines: [1, 2]",
			"lines:\n  - &a text: x\n",
			"lines:\n  - text: !!str x\n",
			"lines:\n\t- text: x\n",
			"lines:\n  - text: 'unterminated\n    start_ms: 1\n",
			// Its words' times go backwards.
			"lines:\n  - start_ms: 1000\n    words:\n      - text: a\n        start_ms: 2000\n      - text: b\n        start_ms: 1500\n",
			// A word without a time.
			"lines:\n  - start_ms: 1000\n    words:\n      - text: a\n",
			// No word is timed: LRC is just as good.
			"lines:\n  - text: a\n    start_ms: 1000\n",
		];
		for (const src of bad) expect(parseLyricsfile(src), src).toBeNull();
		expect(parseLyricsfile("x".repeat(600_000))).toBeNull();
	});

	// A case takes a few hundred milliseconds at most; a parser that backtracks would take minutes.
	it("stays fast on crafted input", { timeout: 30_000 }, () => {
		const cases = [
			() => parseLyricsfile(`lines:\n  - text: a${" ".repeat(400_000)}b\n`),
			() => parseLyricsfile(`a${" ".repeat(400_000)}b`),
			() => parseLyricsfile("---\n\n".repeat(120_000)),
			() => parseLyricsfile(`${"\n ".repeat(200_000)}x`),
		];
		for (const run of cases) {
			const started = performance.now();
			expect(() => run()).not.toThrow();
			expect(performance.now() - started).toBeLessThan(3_000);
		}
	});

	it("can't be tricked into polluting prototypes", () => {
		const parsed = parseYamlSubset("__proto__:\n  polluted: yes\nlines: []\n") as Record<string, unknown>;
		expect(({} as Record<string, unknown>).polluted).toBeUndefined();
		expect(Object.getPrototypeOf(parsed)).toBeNull();
	});
});
