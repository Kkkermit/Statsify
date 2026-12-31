import { describe, expect, it, vi } from "vitest";
import * as H from "../../analytics/history";
import { emptyDataset, FLAG } from "../../history/dataset";
import { DatasetBuilder } from "../../history/datasetBuilder";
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

describe("how plays ended", () => {
	it("tells songs played to the end from ones stopped partway, and counts every detailed play once", () => {
		const b = new DatasetBuilder(emptyDataset("me"));
		const end = (minute: number, flags: number, platform: string | null = "iOS") =>
			b.add({ ts: Date.UTC(2026, 0, 1, 10, minute), ms: 60_000, track: `Song ${minute}`, artist: "A", album: "B", uri: null, flags, platform, country: null });
		end(1, FLAG.completed);
		end(2, FLAG.completed);
		end(3, 0);
		// An export can say both of one play: it is a skip, as the skip rate counts it.
		end(4, FLAG.skipped | FLAG.completed);
		// Recently played and Account data don't say how a play ended.
		end(5, FLAG.estimated);
		end(6, 0, null);
		expect(historyInsights(b.finish(), {}, "ms", Date.UTC(2026, 0, 2)).habits).toMatchObject({ toEnd: 2, partway: 1, skipped: 1, detailed: 4 });
	});
});
