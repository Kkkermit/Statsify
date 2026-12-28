import { describe, expect, it } from "vitest";
import { demoCatalog } from "../spotify/demo/data";
import { demoLyrics, demoLyricsKind } from "./demo";
import { buildLyrics } from "./timeline";

describe("demo lyrics", () => {
	const tracks = Array.from({ length: 200 }, (_, i) => ({ id: `demo-track-${i}`, name: `Song ${i}`, durationMs: 150_000 + i * 500 }));

	it("covers every lyrics state", () => {
		expect(new Set(tracks.map(demoLyricsKind))).toEqual(new Set(["word", "line", "plain", "instrumental", "missing"]));
	});

	it("produces lyrics that fit the track and parse", () => {
		for (const t of tracks) {
			const lyrics = buildLyrics(demoLyrics(t), t.durationMs);
			const kind = demoLyricsKind(t);
			if (kind === "word" || kind === "line") {
				expect(lyrics).toMatchObject({ kind: "synced", wordSynced: kind === "word" });
				if (lyrics.kind !== "synced") continue;
				const last = lyrics.items[lyrics.items.length - 1];
				expect(last.end).toBeLessThanOrEqual(t.durationMs);
				expect(lyrics.items.filter((i) => i.kind === "line").length).toBeGreaterThan(10);
			} else {
				expect(lyrics.kind).toBe(kind);
			}
		}
	});

	it("starts the demo on a word-synced song", () => {
		const first = demoCatalog().tracks.find((t: { id: string }) => t.id === demoCatalog().top.short_term.tracks[0]);
		expect(demoLyricsKind(first)).toBe("word");
		expect(buildLyrics(demoLyrics({ id: first.id, name: first.name, durationMs: first.duration_ms }), first.duration_ms)).toMatchObject({ kind: "synced", wordSynced: true });
	});

	it("is the same every time for a track", () => {
		expect(demoLyrics(tracks[5])).toEqual(demoLyrics(tracks[5]));
	});
});
