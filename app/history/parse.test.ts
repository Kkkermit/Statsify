import { describe, expect, it } from "vitest";
import { podcastSummary, rangePresets } from "../analytics/history";
import { emptyDataset, FLAG, hasImportedHistory, hasListening } from "./dataset";
import { exportedPlay, webTrack } from "./dataset.testdata";
import { DatasetBuilder } from "./datasetBuilder";
import { generateDemoDataset } from "./demo";
import { detectKind, importSources, ingestRecords, isHistoryFile, normalizePlatform, parseAccountTime, sourceSummary } from "./parse";
import { mergeRecentPlays } from "./sync";

describe("reading an export", () => {
	it("detects the export format", () => {
		expect(detectKind([exportedPlay("2024-01-01T10:00:00Z", "A", "B", 1000)])).toBe("extended");
		expect(detectKind([{ endTime: "2024-01-01 10:00", artistName: "B", trackName: "A", msPlayed: 1 }])).toBe("account");
		expect(detectKind([{ foo: 1 }])).toBe("unknown");
		expect(detectKind({})).toBe("unknown");
	});

	it("picks history files out of an export", () => {
		expect(isHistoryFile("Spotify Extended Streaming History/Streaming_History_Audio_2019-2021_0.json")).toBe(true);
		expect(isHistoryFile("MyData/StreamingHistory_music_0.json")).toBe(true);
		expect(isHistoryFile("MyData/StreamingHistory0.json")).toBe(true);
		expect(isHistoryFile("Streaming_History_Video_2020.json")).toBe(true);
		expect(isHistoryFile("MyData/YourLibrary.json")).toBe(false);
	});

	it("normalises platform strings", () => {
		expect(normalizePlatform("Windows 10 (10.0.19045; x64)")).toBe("Windows");
		expect(normalizePlatform("Android OS 13 API 33 (Google, Pixel 7)")).toBe("Android");
		expect(normalizePlatform("iOS 17.1 (iPhone15,2)")).toBe("iOS");
		expect(normalizePlatform("web_player windows 10;chrome 120.0.0.0;desktop")).toBe("Web player");
		expect(normalizePlatform("Partner sonos_speaker")).toBe("Speaker / Cast");
		expect(normalizePlatform(null)).toBeNull();
	});

	it("parses account-data timestamps as UTC", () => {
		for (const time of ["2024-03-05 14:07", "2024-03-05 14:07:33", "2024-03-05T14:07:33Z", "2024-03-05T14:07:33.120Z"])
			expect(new Date(parseAccountTime(time)).toISOString()).toBe("2024-03-05T14:07:00.000Z");
		for (const time of ["", "2024-03-05", "2024-13-05 14:07", "2024-03-05 14:07 and more"]) expect(parseAccountTime(time)).toBeNaN();
	});

	it("reads extended history with skips, shuffle and podcasts", () => {
		const b = new DatasetBuilder(emptyDataset("me"));
		const res = ingestRecords("x.json", [
			exportedPlay("2024-01-01T10:00:00Z", "Song A", "Band", 200_000),
			exportedPlay("2024-01-01T10:04:00Z", "Song B", "Band", 5_000, { skipped: true, reason_end: "fwdbtn", shuffle: true }),
			{ ts: "2024-01-01T11:00:00Z", ms_played: 600_000, master_metadata_track_name: null, episode_name: "Ep 1", spotify_episode_uri: "spotify:episode:1" },
		], b);
		const ds = b.finish();
		expect(res).toMatchObject({ kind: "extended", added: 2, podcasts: 1 });
		expect(ds.podcastMs).toBe(600_000);
		expect(ds.flags[1] & FLAG.skipped).toBeTruthy();
		expect(ds.flags[1] & FLAG.shuffle).toBeTruthy();
		expect(ds.flags[0] & FLAG.completed).toBeTruthy();
		expect(ds.platforms).toEqual(["Windows"]);
		expect(ds.countries).toEqual(["GB"]);
	});

	it("logs podcasts and audiobooks per show, and importing them again changes nothing", () => {
		const records = [
			{ ts: "2024-02-01T08:00:00Z", ms_played: 1_200_000, master_metadata_track_name: null, episode_name: "Ep 1", episode_show_name: "The Show", spotify_episode_uri: "spotify:episode:1" },
			{ ts: "2024-02-02T08:00:00Z", ms_played: 900_000, master_metadata_track_name: null, episode_name: "Ep 2", episode_show_name: "The Show", spotify_episode_uri: "spotify:episode:2" },
			{ ts: "2024-02-03T21:00:00Z", ms_played: 1_800_000, master_metadata_track_name: null, audiobook_title: "A Long Book", audiobook_chapter_title: "Chapter 1", audiobook_uri: "spotify:audiobook:1" },
		];
		const b = new DatasetBuilder(emptyDataset("me"));
		expect(ingestRecords("Streaming_History_Video_2024.json", records, b)).toMatchObject({ podcasts: 3, duplicates: 0 });
		const ds = b.finish();
		expect(ds.podcastMs).toBe(3_900_000);
		expect(ds.podcastPlays).toBe(3);
		expect(ds.podcasts!.shows).toEqual([
			{ n: "The Show", k: "podcast" },
			{ n: "A Long Book", k: "audiobook" },
		]);
		const summary = podcastSummary(ds)!;
		expect(summary.shows.map((sh) => [sh.name, sh.plays])).toEqual([["The Show", 2], ["A Long Book", 1]]);
		expect(summary.audiobookMs).toBe(1_800_000);
		expect(podcastSummary(ds, { from: Date.UTC(2024, 1, 3) })!.plays).toBe(1);

		const again = new DatasetBuilder(ds);
		expect(ingestRecords("Streaming_History_Video_2024.json", records, again)).toMatchObject({ podcasts: 0, duplicates: 3 });
		const twice = again.finish();
		expect(twice.podcastMs).toBe(3_900_000);
		expect(twice.podcasts!.plays).toHaveLength(3);

		const acc = new DatasetBuilder(emptyDataset("me"));
		ingestRecords("StreamingHistory_podcast_0.json", [{ endTime: "2024-02-01 08:00", podcastName: "The Show", episodeName: "Ep 1", msPlayed: 60_000 }], acc);
		expect(acc.finish().podcasts!.shows[0]).toEqual({ n: "The Show", k: "podcast" });
	});

	it("counts a history of only podcasts as listening, with its years to pick from", () => {
		const b = new DatasetBuilder(emptyDataset("me"));
		ingestRecords("Streaming_History_Video_2022.json", [
			{ ts: "2022-06-01T08:00:00Z", ms_played: 1_200_000, master_metadata_track_name: null, episode_name: "Ep 1", episode_show_name: "The Show" },
			{ ts: "2024-02-01T08:00:00Z", ms_played: 1_200_000, master_metadata_track_name: null, episode_name: "Ep 2", episode_show_name: "The Show" },
		], b);
		const ds = b.finish();
		expect(ds.ts.length).toBe(0);
		expect(hasListening(ds)).toBe(true);
		expect(hasListening(emptyDataset("me"))).toBe(false);
		expect(rangePresets(ds).map((p) => p.label)).toEqual(["All time", "Last 30 days", "Last 90 days", "Last 12 months", "2024", "2022"]);
	});

	it("counts plays it can't use as ignored", () => {
		const b = new DatasetBuilder(emptyDataset("me"));
		const res = ingestRecords("x.json", [exportedPlay("2024-01-01T10:00:00Z", "A", "B", 1000), exportedPlay("not a time", "C", "B", 1000), { ...exportedPlay("", "D", "B", 1000), ts: undefined }], b);
		expect(res).toMatchObject({ added: 1, ignored: 2 });
	});

	it("skips Account data's stand-in for a play without a song, not a song of that name", () => {
		const b = new DatasetBuilder(emptyDataset("me"));
		const at = (minute: number, artistName: string, trackName: string) => ({ endTime: `2024-01-01 10:0${minute}`, artistName, trackName, msPlayed: 60_000 });
		const res = ingestRecords("StreamingHistory_music_0.json", [at(1, "Unknown Artist", "Unknown Track"), at(2, "The Example Band", "Unknown Track"), at(3, "Unknown Artist", "Paper Lantern")], b);
		expect(res).toMatchObject({ added: 2, ignored: 1 });
	});

	it("counts an export imported twice once, dated by the latest import", () => {
		const sources = sourceSummary([
			{ kind: "api", label: "Tracked by this app", plays: 50, importedAt: 5 },
			{ kind: "extended", label: "Extended streaming history", plays: 1200, importedAt: 10 },
			{ kind: "extended", label: "Extended streaming history", plays: 0, importedAt: 20 },
		]);
		expect(sources).toEqual([
			{ kind: "api", label: "Tracked by this app", plays: 50, importedAt: 5 },
			{ kind: "extended", label: "Extended streaming history", plays: 1200, importedAt: 20 },
		]);
	});

	it("knows plays saved from recently played aren't an imported history", () => {
		const track = webTrack("Song A", "Band", 200_000);
		const synced = mergeRecentPlays(emptyDataset("me"), [{ playedAt: "2024-05-01T12:00:00Z", track }]).dataset;
		expect(synced.ts.length).toBe(1);
		expect(hasImportedHistory(synced)).toBe(false);
		expect(hasImportedHistory(null)).toBe(false);
		const b = new DatasetBuilder(synced);
		const results = [ingestRecords("Streaming_History_Audio_2024.json", [exportedPlay("2024-05-02T12:00:00Z", "Song B", "Band", 200_000)], b)];
		for (const source of importSources(results, 0)) b.addSource(source);
		expect(hasImportedHistory(b.finish())).toBe(true);
		expect(hasImportedHistory(generateDemoDataset())).toBe(true);
	});

	it("credits an export with the synced plays it upgrades", () => {
		const track = webTrack("Song A", "Band", 200_000);
		const synced = mergeRecentPlays(emptyDataset("me"), [{ playedAt: "2024-05-01T12:00:00Z", track }]).dataset;
		const b = new DatasetBuilder(synced);
		const results = [ingestRecords("Streaming_History_Audio_2024.json", [exportedPlay("2024-05-01T12:03:20Z", "Song A", "Band", 200_000), exportedPlay("2024-05-02T12:00:00Z", "Song B", "Band", 200_000)], b)];
		expect(results[0]).toMatchObject({ added: 1, upgraded: 1, duplicates: 1 });
		for (const source of importSources(results, 0)) b.addSource(source);
		const ds = b.finish();
		expect(ds.ts.length).toBe(2);
		expect(ds.sources.reduce((n, s) => n + s.plays, 0)).toBe(2);
	});
});
