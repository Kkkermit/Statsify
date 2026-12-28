import { expect, it } from "vitest";
import { lowerBound, rangeIndices, sanitizePodcasts } from "./dataset";
import { datasetFromExport, exportedPlay } from "./dataset.testdata";
import { generateDemoDataset } from "./demo";

it("keeps plays sorted and supports range lookups", () => {
	const ds = datasetFromExport([
		exportedPlay("2024-01-03T10:00:00Z", "C", "X", 60_000),
		exportedPlay("2024-01-01T10:00:00Z", "A", "X", 60_000),
		exportedPlay("2024-01-02T10:00:00Z", "B", "Y", 60_000),
	]);
	expect([...ds.ts]).toEqual([...ds.ts].sort((a, b) => a - b));
	expect(lowerBound(ds.ts, Date.parse("2024-01-02T00:00:00Z"))).toBe(1);
	expect(rangeIndices(ds, Date.parse("2024-01-02T00:00:00Z"), Date.parse("2024-01-03T00:00:00Z"))).toEqual([1, 2]);
});

it("drops malformed podcast logs from storage", () => {
	expect(sanitizePodcasts(null)).toBeNull();
	expect(sanitizePodcasts({ shows: "x", plays: [] })).toBeNull();
	const clean = sanitizePodcasts({ shows: [{ n: "S", k: "weird" }], plays: [[2, 5, 0], [1, 5, 7], ["a", 1, 0], [1, -5, 0], [0, 99e9, 0]] })!;
	expect(clean.shows).toEqual([{ n: "S", k: "podcast" }]);
	expect(clean.plays).toEqual([[0, 86_400_000, 0], [2, 5, 0]]);
});

it("stores a large history compactly", () => {
	const ds = generateDemoDataset(Date.UTC(2026, 10, 27));
	expect(ds.ts.length).toBeGreaterThan(15_000);
	const bytesPerPlay = (ds.ts.byteLength + ds.ms.byteLength + ds.track.byteLength + ds.flags.byteLength + ds.platform.byteLength + ds.country.byteLength) / ds.ts.length;
	expect(bytesPerPlay).toBeLessThanOrEqual(19);
});
