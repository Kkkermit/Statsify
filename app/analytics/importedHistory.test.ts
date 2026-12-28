import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { emptyDataset } from "../history/dataset";
import { datasetFromExport, exportedPlay } from "../history/dataset.testdata";
import { DatasetBuilder } from "../history/datasetBuilder";
import { generateDemoDataset } from "../history/demo";
import { ingestRecords } from "../history/parse";
import * as H from "./history";

describe("figures from an imported export", () => {
	// The plays below are written in UTC and the expected days and streaks follow from that.
	beforeAll(() => {
		vi.stubEnv("TZ", "UTC");
	});
	afterAll(() => {
		vi.unstubAllEnvs();
	});
	const ds = datasetFromExport([
		exportedPlay("2024-01-01T10:03:00Z", "Alpha", "Band", 180_000),
		exportedPlay("2024-01-01T10:06:00Z", "Alpha", "Band", 180_000),
		exportedPlay("2024-01-01T10:10:00Z", "Beta", "Band", 10_000, { skipped: true, reason_end: "fwdbtn" }),
		exportedPlay("2024-01-02T20:00:00Z", "Gamma", "Solo", 240_000, { platform: "Android OS 13", conn_country: "ES" }),
		exportedPlay("2024-01-03T20:00:00Z", "Gamma", "Solo", 240_000),
		exportedPlay("2024-01-05T09:00:00Z", "Delta", "Solo", 100_000),
	]);

	it("summarises totals, streams, streaks and skip rate", () => {
		const s = H.summary(ds, {}, Date.parse("2024-01-05T12:00:00Z"));
		expect(s.totalMs).toBe(180_000 * 2 + 10_000 + 240_000 * 2 + 100_000);
		expect(s.plays).toBe(6);
		expect(s.streams).toBe(5); // the 10 s skip is not a stream
		expect(s.uniqueTracks).toBe(4);
		expect(s.uniqueArtists).toBe(2);
		expect(s.activeDays).toBe(4);
		expect(s.longestStreak.days).toBe(3);
		expect(s.currentStreak).toBe(1);
		expect(s.skipRate).toBeCloseTo(1 / 6);
	});

	it("doesn't count the placeholder for a missing album as an album", () => {
		const b = new DatasetBuilder(emptyDataset("me"));
		ingestRecords("ext.json", [exportedPlay("2024-01-01T10:00:00Z", "A", "Band", 200_000)], b);
		ingestRecords("acct.json", [{ endTime: "2024-01-02 10:00", artistName: "Other", trackName: "B", msPlayed: 200_000 }], b);
		expect(H.summary(b.finish())).toMatchObject({ uniqueTracks: 2, uniqueAlbums: 1 });
	});

	it("ranks by time or by plays", () => {
		expect(H.topTracks(ds, {}, "ms")[0].name).toBe("Gamma");
		expect(H.topTracks(ds, {}, "plays").slice(0, 2).map((t) => t.name).sort()).toEqual(["Alpha", "Gamma"]);
		const artists = H.topArtists(ds);
		expect(artists[0]).toMatchObject({ name: "Solo", plays: 3 });
	});

	it("fills empty days in a time series", () => {
		const series = H.timeSeries(ds, {}, "day");
		expect(series.length).toBeGreaterThanOrEqual(5);
		expect(series.some((p) => p.ms === 0)).toBe(true);
	});

	it("places listening on the right weekday/hour cell", () => {
		const grid = H.heatmapDetail(ds).ms;
		const total = grid.flat().reduce((a, b) => a + b, 0);
		expect(total).toBe(H.summary(ds).totalMs);
		expect(grid).toHaveLength(7);
		expect(grid[0]).toHaveLength(24);
	});

	it("finds devices, countries, one-play tracks and skips", () => {
		expect(H.platforms(ds).map((p) => p.name)).toEqual(["Windows", "Android"]);
		expect(H.countries(ds).map((c) => c.name).sort()).toEqual(["ES", "GB"]);
		// Beta's only play was a 10 s skip: never streamed, so not "played once".
		expect(H.leastPlayed(ds).map((t) => t.name).sort()).toEqual(["Delta"]);
		expect(H.mostSkipped(ds, {}, 1)[0]).toMatchObject({ name: "Beta", rate: 1 });
	});

	it("computes records and sessions", () => {
		const r = H.records(ds);
		expect(r.sessions).toBe(4);
		expect(r.obsession).toMatchObject({ name: "Alpha", plays: 2 });
		expect(r.biggestDay?.ms).toBe(370_000);
	});

	it("tracks discovery and per-artist history", () => {
		const d = H.discovery(ds);
		expect(d.reduce((n, p) => n + p.newArtists, 0)).toBe(2);
		const solo = H.artistHistory(ds, "solo")!;
		expect(solo.plays).toBe(3);
		expect(solo.rank).toBe(1);
		expect(H.artistHistory(ds, "nobody")).toBeNull();
	});

	it("offers year presets from the data", () => {
		const presets = H.rangePresets(ds, Date.parse("2024-06-01T00:00:00Z"));
		expect(presets.map((p) => p.id)).toContain("y2024");
	});

	it("runs full-history analytics fast", () => {
		const big = generateDemoDataset(Date.UTC(2026, 10, 27));
		const t0 = performance.now();
		H.summary(big);
		H.topTracks(big);
		H.topArtists(big);
		H.heatmapDetail(big);
		H.timeSeries(big, {}, "month");
		H.records(big);
		expect(performance.now() - t0).toBeLessThan(1500);
	});
});
