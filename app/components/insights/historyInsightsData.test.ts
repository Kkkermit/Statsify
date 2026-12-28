import { describe, expect, it, vi } from "vitest";
import * as H from "../../analytics/history";
import { generateDemoDataset } from "../../history/demo";
import { historyInsights } from "./historyInsightsData";

vi.mock("../../analytics/history", { spy: true });

describe("historyInsights", () => {
	it("works a figure out when a section first reads it, once, so a long history is never done in one go", () => {
		const data = historyInsights(generateDemoDataset(), {}, "ms", Date.now());
		expect(H.summary).not.toHaveBeenCalled();
		expect(data.summary.plays).toBeGreaterThan(0);
		expect(data.summary).toBe(data.summary);
		expect(H.summary).toHaveBeenCalledOnce();
		expect(H.records).not.toHaveBeenCalled();
		expect(data.playlists.skipped.length).toBeGreaterThanOrEqual(data.skips.length);
		expect(H.mostSkipped).toHaveBeenCalledOnce();
	});

	it("gives an instant playlist the songs its list shows, and more of them", () => {
		const ds = generateDemoDataset();
		const data = historyInsights(ds, {}, "ms", Date.now());
		expect(data.playlists.top.slice(0, 10)).toEqual(data.tracks.map((t) => t.uri));
		expect(data.playlists.top.length).toBeGreaterThan(10);
		expect(data.playlists.forgotten.slice(0, 10)).toEqual(data.forgotten.map((t) => t.uri));
	});
});
