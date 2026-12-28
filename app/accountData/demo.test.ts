import { describe, expect, it } from "vitest";
import { generateDemoDataset } from "../history/demo";
import { demoAccountData } from "./demo";
import { coverageOf, notPlayed, recapNames, withName, yearInHistory } from "./insights";
import { partSize } from "./parts";
import { PART_IDS } from "./types";

describe("the demo's export", () => {
	it("holds something for every part, all of it valid", () => {
		const { parts, importedAt } = demoAccountData();
		for (const id of PART_IDS) {
			expect(partSize(id, parts), id).toBeGreaterThan(0);
			expect(importedAt[id]).toBeGreaterThan(0);
		}
		expect(parts.playlists!.lists.every((p) => p.songs.length > 0)).toBe(true);
		expect(parts.recaps!.months).toHaveLength(12);
	});

	it("goes with the demo's listening history", () => {
		const { parts } = demoAccountData();
		const ds = generateDemoDataset();
		expect(coverageOf(ds, Date.now())).toMatchObject({ to: null, full: true });
		const { never, lapsed } = notPlayed(ds, parts, Date.now());
		expect(never.length).toBeGreaterThan(20);
		expect(lapsed.length).toBeGreaterThan(5);
		const names = recapNames(ds, parts);
		for (const { year, ms, topSongs, topArtists } of parts.recaps!.wrapped) {
			// Wrapped stops counting before the year ends: never more than the year's listening.
			expect(yearInHistory(ds, year)!.ms).toBeGreaterThan(ms!);
			for (const entry of [...topSongs, ...topArtists]) expect(withName(entry, names).name).not.toBeNull();
		}
	});
});
