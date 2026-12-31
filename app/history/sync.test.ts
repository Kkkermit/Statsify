import { describe, expect, it, vi } from "vitest";
import type { RecentPlay } from "../spotify/types";
import { emptyDataset, FLAG } from "./dataset";
import { datasetFromExport, exportedPlay, webTrack } from "./dataset.testdata";
import { DatasetBuilder } from "./datasetBuilder";
import { ingestRecords } from "./parse";
import { mergeRecentPlays } from "./sync";

describe("mergeRecentPlays", () => {
	it("merges recently played without double counting exported plays", () => {
		const base = datasetFromExport([exportedPlay("2024-05-01T12:03:20Z", "Song A", "Band", 200_000)]);
		const track = webTrack("Song A", "Band", 200_000);
		const plays: RecentPlay[] = [
			{ playedAt: "2024-05-01T12:00:00Z", track }, // the same play, by when it started
			{ playedAt: "2024-05-01T13:00:00Z", track },
		];
		const { dataset, added } = mergeRecentPlays(base, plays);
		expect(added).toBe(1);
		expect(dataset.ts.length).toBe(2);
		expect(dataset.flags[1] & FLAG.estimated).toBeTruthy();
		expect(dataset.sources.find((s) => s.kind === "api")?.plays).toBe(1);
		expect(mergeRecentPlays(dataset, plays).added).toBe(0);
	});

	it("leaves the history alone when it has every play already, and merges when one is new", () => {
		const plays: RecentPlay[] = [0, 1, 2].map((i) => ({
			playedAt: new Date(Date.UTC(2024, 4, 1, 12 + i)).toISOString(),
			track: webTrack(`Song ${i}`, "Band", 200_000),
		}));
		const { dataset } = mergeRecentPlays(emptyDataset("me"), plays);
		const copying = vi.spyOn(dataset.tracks, "map");
		expect(mergeRecentPlays(dataset, plays)).toEqual({ dataset, added: 0 });
		expect(copying).not.toHaveBeenCalled();

		// Another song that ended in the same millisecond, on another device.
		const other = { playedAt: plays[1].playedAt, track: webTrack("Song 9", "Band", 200_000) };
		expect(mergeRecentPlays(dataset, [...plays, other]).added).toBe(1);
	});

	it("saves every play of a short song on repeat from recently played, once", () => {
		const track = webTrack("Rain", "Noise", 61_000);
		const plays: RecentPlay[] = [0, 61, 122, 183].map((s) => ({ playedAt: new Date(Date.UTC(2024, 4, 1, 12) + s * 1000).toISOString(), track }));
		const { dataset, added } = mergeRecentPlays(emptyDataset("me"), plays);
		expect(added).toBe(4);
		// Asked again, with a time a moment out.
		const later = plays.map((p) => ({ ...p, playedAt: new Date(Date.parse(p.playedAt) + 900).toISOString() }));
		expect(mergeRecentPlays(dataset, later).added).toBe(0);
		const b = new DatasetBuilder(dataset);
		ingestRecords("Streaming_History_Audio_2024.json", plays.map((p) => exportedPlay(p.playedAt, "Rain", "Noise", 61_000)), b);
		expect(b.finish().ts.length).toBe(4);
	});

	it("saves a song whose artist has no name once, however often it's synced", () => {
		const plays: RecentPlay[] = [{ playedAt: "2024-05-01T12:00:00Z", track: { ...webTrack("Demo tape", "", 200_000), uri: "" } }];
		const { dataset, added } = mergeRecentPlays(emptyDataset("me"), plays);
		expect(added).toBe(1);
		expect(dataset.artists).toEqual(["Unknown artist"]);
		expect(mergeRecentPlays(dataset, plays).added).toBe(0);
	});

	it("knows a song by its name as the desktop database keeps it: 300 bytes, not characters", () => {
		// 390 bytes: the database gives back the first 100 characters.
		const name = "長い題名の歌".repeat(22).slice(0, 130);
		// No link, which would say which song it is whatever its name.
		const track = { ...webTrack(name, "Band", 200_000), uri: "" };
		const plays: RecentPlay[] = [{ playedAt: "2024-05-01T12:00:00Z", track }];
		const { dataset } = mergeRecentPlays(emptyDataset("me"), plays);
		expect(new TextEncoder().encode(dataset.tracks[0].n).length).toBeLessThanOrEqual(300);
		const readBack = { ...dataset, tracks: [{ ...dataset.tracks[0], n: name.slice(0, 100) }] };
		expect(mergeRecentPlays(readBack, plays).added).toBe(0);
		// As an older version kept it in the browser: whole.
		expect(mergeRecentPlays({ ...dataset, tracks: [{ ...dataset.tracks[0], n: name }] }, plays).added).toBe(0);
		// An emoji across the limit is left out whole.
		const emoji = mergeRecentPlays(emptyDataset("me"), [{ playedAt: "2024-05-01T12:00:00Z", track: { ...track, name: `${"a".repeat(299)}🎵` } }]);
		expect(emoji.dataset.tracks[0].n).toBe("a".repeat(299));
	});

	it("keeps every play of a song on repeat", () => {
		const start = Date.UTC(2026, 0, 1, 12);
		const track = webTrack("Loop", "Artist", 180_000);
		const plays = [0, 1, 2, 3, 4, 5].map((k) => ({ playedAt: new Date(start + k * 180_000).toISOString(), track }));
		const { dataset, added } = mergeRecentPlays(emptyDataset("u"), plays);
		expect(added).toBe(6);
		expect(mergeRecentPlays(dataset, plays).added).toBe(0);
	});
});
