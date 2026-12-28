import { describe, expect, it } from "vitest";
import { clearLyricsCache, isLyricsRecord, readCachedLyrics, writeCachedLyrics } from "./cache";
import type { LyricsRecord } from "./types";

describe("lyrics cache", () => {
	const rec: LyricsRecord = { id: 1, instrumental: false, plainLyrics: "a", syncedLyrics: null, lyricsfile: null, source: "lrclib" };

	it("stores answers, including 'none', and expires them", async () => {
		await clearLyricsCache();
		await writeCachedLyrics("t:a", rec);
		await writeCachedLyrics("t:none", null);
		expect(await readCachedLyrics("t:a")).toEqual({ record: rec });
		expect(await readCachedLyrics("t:none")).toEqual({ record: null });
		expect(await readCachedLyrics("t:missing")).toBeUndefined();
		const day = 86_400_000;
		expect(await readCachedLyrics("t:none", Date.now() + 4 * day)).toBeUndefined();
		expect(await readCachedLyrics("t:a", Date.now() + 4 * day)).toEqual({ record: rec });
		expect(await readCachedLyrics("t:a", Date.now() + 31 * day)).toBeUndefined();
		await clearLyricsCache();
		expect(await readCachedLyrics("t:a")).toBeUndefined();
	});

	it("rejects tampered entries", () => {
		expect(isLyricsRecord(rec)).toBe(true);
		expect(isLyricsRecord({ ...rec, syncedLyrics: 5 })).toBe(false);
		expect(isLyricsRecord({ ...rec, source: "evil" })).toBe(false);
		expect(isLyricsRecord(null)).toBe(false);
	});

	it("drops the oldest once there are more than 400", async () => {
		await clearLyricsCache();
		for (let i = 0; i < 450; i++) await writeCachedLyrics(`t:${i}`, null);
		let kept = 0;
		for (let i = 0; i < 450; i++) if (await readCachedLyrics(`t:${i}`)) kept++;
		expect(kept).toBeLessThanOrEqual(400);
		expect(await readCachedLyrics("t:449")).toBeDefined();
	});
});
