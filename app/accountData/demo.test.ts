import { describe, expect, it } from "vitest";
import { generateDemoDataset } from "../history/demo";
import { adInterests } from "./adInterests";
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
		const { months, weeks, moments, wrapped } = parts.recaps!;
		expect([months.length, weeks.length, moments.length]).toEqual([12, 5, 9]);
		// Codes alone, as in a real export: the genres shown are its artists'.
		expect(wrapped[0].topGenres).toEqual([]);
		expect(adInterests(parts.interests).groups.map((g) => g.id)).toEqual([
			"interests",
			"music",
			"buying",
			"events",
			"advertisers",
			"habits",
		]);
	});

	it("goes with the demo's listening history", () => {
		const { parts } = demoAccountData();
		const ds = generateDemoDataset();
		expect(coverageOf(ds, Date.now())).toMatchObject({ to: null, full: true });
		const { never, lapsed } = notPlayed(ds, parts, Date.now());
		expect(never.length).toBeGreaterThan(20);
		expect(lapsed.length).toBeGreaterThan(5);
		const names = recapNames(ds, parts);
		for (const { year, ms, topSongs, topArtists, topAlbums } of parts.recaps!.wrapped) {
			expect(yearInHistory(ds, year)!.ms).toBeGreaterThan(ms!);
			for (const entry of [...topSongs, ...topArtists, ...topAlbums])
				expect(withName(entry, names).name).not.toBeNull();
		}
	});
});
