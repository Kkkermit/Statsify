import { describe, expect, it, vi } from "vitest";
import { summary } from "../analytics/history";
import { emptyDataset, FLAG, PODCAST_CAPS, sanitizePodcasts, type Dataset } from "./dataset";
import { datasetFromExport, exportedPlay, trackUri, webTrack } from "./dataset.testdata";
import { DatasetBuilder } from "./datasetBuilder";
import { importSources, ingestRecords, sourceSummary } from "./parse";
import { mergeRecentPlays } from "./sync";

describe("what the export's library and playlists know of the songs played", () => {
	const account = [
		{ endTime: "2024-01-01 10:00", artistName: "Band", trackName: "Song A", msPlayed: 200_000 },
		{ endTime: "2024-01-01 10:04", artistName: "Band", trackName: "Song B", msPlayed: 200_000 },
	];
	const link = (id: string) => `spotify:track:${id.padEnd(22, "0")}`;

	it("gives them the link and the album Account data's plays don't have, and nothing else", () => {
		const b = new DatasetBuilder(emptyDataset("me"));
		ingestRecords("acct.json", account, b);
		b.fillIn([
			{ name: "song a", artist: "BAND", album: "Tides", uri: link("a") },
			{ name: "Song B", artist: "Band", album: null, uri: "https://example.com/b" },
			{ name: "Never played", artist: "Band", album: "Tides", uri: link("c") },
		]);
		expect(b.filledIn).toBe(1);
		const ds = b.finish();
		expect(ds.tracks.map((t) => [t.n, t.u ?? null, ds.albums[t.al]])).toEqual([
			["Song A", link("a"), "Tides"],
			["Song B", null, "Unknown album"],
		]);
		const again = new DatasetBuilder(ds);
		again.fillIn([{ name: "Song A", artist: "Band", album: "Tides", uri: link("a") }]);
		expect(again.filledIn).toBe(0);
	});

	it("never replaces a link or an album the history has", () => {
		const b = new DatasetBuilder(emptyDataset("me"));
		ingestRecords("ext.json", [exportedPlay("2024-01-01T10:00:41Z", "Song A", "Band", 200_000)], b);
		const before = structuredClone(b.finish().tracks[0]);
		b.fillIn([{ name: "Song A", artist: "Band", album: "A compilation", uri: link("other") }]);
		expect(b.filledIn).toBe(0);
		expect(b.finish().tracks[0]).toEqual(before);
	});

	it("takes the release that was played from the extended history, over the one that was saved", () => {
		const b = new DatasetBuilder(emptyDataset("me"));
		ingestRecords("acct.json", account, b);
		b.fillIn([{ name: "Song A", artist: "Band", album: "Single", uri: link("Single") }]);
		const later = new DatasetBuilder(b.finish());
		const played = (at: string, album: string, uri: string) =>
			({ ...exportedPlay(at, "Song A", "Band", 200_000), master_metadata_album_album_name: album, spotify_track_uri: uri });
		ingestRecords("ext.json", [
			played("2024-01-01T10:00:41Z", "Tides", link("Album")),
			played("2024-02-01T10:00:41Z", "Live", link("Live")),
		], later);
		const ds = later.finish();
		expect(ds.tracks[0].u).toBe(link("Album"));
		expect(ds.albums[ds.tracks[0].al]).toBe("Tides");
		// The same play from the Web API, which names everyone on the song.
		const synced = new DatasetBuilder(ds);
		const play = { ts: Date.parse("2024-01-01T10:00:41Z"), ms: 200_000, track: "Song A", artist: "Band feat. Someone", album: "Tides" };
		expect(synced.add({ ...play, uri: link("Album"), flags: FLAG.estimated, platform: null, country: null })).toBe(false);
	});

	it("never puts one release's album with another's link", () => {
		const b = new DatasetBuilder(emptyDataset("me"));
		ingestRecords("acct.json", account, b);
		b.fillIn([
			{ name: "Song A", artist: "Band", album: null, uri: link("Album") },
			{ name: "Song A", artist: "Band", album: "Live at the Harbour", uri: link("Live") },
		]);
		const ds = b.finish();
		expect(ds.tracks[0].u).toBe(link("Album"));
		expect(ds.albums[ds.tracks[0].al]).toBe("Unknown album");
	});

	it("knows a play by the link it was given, when another export has it under the album's artist", () => {
		const b = new DatasetBuilder(emptyDataset("me"));
		ingestRecords("acct.json", account.slice(0, 1), b);
		b.fillIn([{ name: "Song A", artist: "Band", album: "Tides", uri: link("SongA") }]);
		const later = new DatasetBuilder(b.finish());
		const compilation = exportedPlay("2024-01-01T10:00:41Z", "Song A", "Various Artists", 200_000);
		expect(ingestRecords("ext.json", [compilation], later)).toMatchObject({ added: 0, duplicates: 1 });
	});
});

describe("telling one play from another", () => {
	it("de-duplicates the same play across account and extended exports", () => {
		const b = new DatasetBuilder(emptyDataset("me"));
		ingestRecords("ext.json", [exportedPlay("2024-01-01T10:00:41Z", "Song A", "Band", 200_000)], b);
		const second = ingestRecords("acct.json", [{ endTime: "2024-01-01 10:00", artistName: "Band", trackName: "Song A", msPlayed: 200_000 }], b);
		expect(second).toMatchObject({ added: 0, duplicates: 1 });
		const ds = b.finish();
		expect(ds.ts.length).toBe(1);
		expect(ds.tracks[0].u).toBe("spotify:track:SongA00000000000000000");
	});

	it("keeps the extended history's details when Account data was imported first", () => {
		const b = new DatasetBuilder(emptyDataset("me"));
		const account = ingestRecords("StreamingHistory_music_0.json", [
			{ endTime: "2024-01-01 10:00", artistName: "Band", trackName: "Song A", msPlayed: 200_000 },
			{ endTime: "2024-01-02 09:00", artistName: "Band", trackName: "Song B", msPlayed: 15_000 },
		], b);
		for (const source of importSources([account], 1)) b.addSource(source);
		const first = b.finish();
		const later = new DatasetBuilder(first);
		const extendedResult = ingestRecords("Streaming_History_Audio_2024.json", [
			exportedPlay("2024-01-01T10:00:41Z", "Song A", "Band", 200_000, { shuffle: true }),
			exportedPlay("2024-01-02T09:00:05Z", "Song B", "Band", 15_000, { reason_end: "fwdbtn", conn_country: "DE" }),
			exportedPlay("2024-01-03T09:00:05Z", "Song C", "Band", 180_000),
		], later);
		expect(extendedResult).toMatchObject({ added: 1, upgraded: 2, duplicates: 2 });
		for (const source of importSources([extendedResult], 2)) later.addSource(source);
		const ds = later.finish();
		expect(ds.ts.length).toBe(3);
		expect([...ds.platform].map((i) => ds.platforms[i])).toEqual(["Windows", "Windows", "Windows"]);
		expect(ds.countries[ds.country[1]]).toBe("DE");
		expect(ds.flags[0] & FLAG.shuffle).toBeTruthy();
		expect(ds.flags[1] & FLAG.skipped).toBeTruthy();
		expect(ds.tracks.map((t) => ds.albums[t.al])).toEqual(["Band LP", "Band LP", "Band LP"]);
		expect(sourceSummary(ds.sources).map((s) => [s.kind, s.plays])).toEqual([["account", 0], ["extended", 3]]);
		const again = new DatasetBuilder(ds);
		expect(ingestRecords("StreamingHistory_music_0.json", [{ endTime: "2024-01-01 10:00", artistName: "Band", trackName: "Song A", msPlayed: 200_000 }], again)).toMatchObject({ added: 0, duplicates: 1 });
		expect(again.finish().platform[0]).toBe(ds.platform[0]);
	});

	it("counts every play of a short song on repeat, and a skip before the whole song", () => {
		const plays = [
			// A 61 s loop four times, a 90 s song three times, then a song skipped at once and played again.
			...[0, 61, 122, 183].map((s) => exportedPlay(new Date(Date.UTC(2024, 0, 1, 10) + s * 1000).toISOString(), "Rain", "Noise", 61_000)),
			...[400, 490, 580].map((s) => exportedPlay(new Date(Date.UTC(2024, 0, 1, 10) + s * 1000).toISOString(), "Short", "Band", 90_000)),
			exportedPlay("2024-01-01T11:00:02Z", "Again", "Band", 2_000, { skipped: true }),
			exportedPlay("2024-01-01T11:00:50Z", "Again", "Band", 48_000),
		];
		const b = new DatasetBuilder(emptyDataset("me"));
		expect(ingestRecords("Streaming_History_Audio_2024.json", plays, b)).toMatchObject({ added: 9, duplicates: 0 });
		const ds = b.finish();
		expect(summary(ds)).toMatchObject({ plays: 9, streams: 8, totalMs: 4 * 61_000 + 3 * 90_000 + 50_000 });
		const again = new DatasetBuilder(ds);
		expect(ingestRecords("Streaming_History_Audio_2024.json", plays, again)).toMatchObject({ added: 0, duplicates: 9 });
		expect(again.finish().ts.length).toBe(9);
	});

	it("counts repeats once each across Account data and the extended history, in either order", () => {
		const start = Date.UTC(2024, 0, 1, 10);
		// [second it ended, ms played]: loops of a minute, and three endings of one song in a minute.
		const ends = [[0, 61_000], [61, 61_000], [122, 61_000], [600, 5_000], [610, 9_000], [655, 45_000]];
		const at = (s: number) => new Date(start + s * 1000).toISOString();
		const detailed = ends.map(([s, ms]) => exportedPlay(at(s), "Rain", "Noise", ms));
		const account = ends.map(([s, ms]) => ({ endTime: at(s).slice(0, 16).replace("T", " "), artistName: "Noise", trackName: "Rain", msPlayed: ms }));
		for (const order of [[account, detailed], [detailed, account]]) {
			let ds = emptyDataset("me");
			for (const records of [...order, ...order]) {
				const b = new DatasetBuilder(ds);
				ingestRecords("x.json", records, b);
				ds = b.finish();
				expect(ds.ts.length).toBe(6);
			}
			expect([...ds.ts]).toEqual(ends.map(([s]) => start + s * 1000));
			expect([...ds.ms]).toEqual(ends.map(([, ms]) => ms));
			expect([...ds.platform].every((i) => ds.platforms[i] === "Windows")).toBe(true);
		}
	});

	it("counts a play once when an export has the song under another artist: a compilation's, or a new name", () => {
		const at = "2024-05-01T12:03:20Z";
		const once = (first: Dataset, records: unknown[]) => {
			const b = new DatasetBuilder(first);
			ingestRecords("Streaming_History_Audio_2024.json", records, b);
			expect(b.finish().ts.length).toBe(1);
		};
		const synced = mergeRecentPlays(emptyDataset("me"), [{ playedAt: at, track: webTrack("Song A", "Band", 200_000) }]).dataset;
		once(synced, [exportedPlay(at, "Song A", "Various Artists", 200_000)]);
		const imported = datasetFromExport([exportedPlay(at, "Song A", "Various Artists", 200_000)]);
		expect(mergeRecentPlays(imported, [{ playedAt: at, track: webTrack("Song A", "Band", 200_000) }]).added).toBe(0);
		once(imported, [exportedPlay(at, "Song A", "Renamed", 200_000)]);
		// The same names under other links are other songs.
		const b = new DatasetBuilder(imported);
		expect(ingestRecords("x.json", [exportedPlay(at, "Song A", "Band", 200_000, { spotify_track_uri: trackUri("Other") })], b).added).toBe(1);
	});

	it("puts right a play that was counted twice once an export with its link is imported", () => {
		const at = "2024-05-01T12:03:20Z";
		const play = exportedPlay(at, "Song A", "Various Artists", 200_000);
		const synced = mergeRecentPlays(emptyDataset("me"), [{ playedAt: at, track: webTrack("Song A", "Band", 200_000) }]).dataset;
		for (const [records, change] of [
			// As versions up to 1.3.0 saved them, twice.
			[[{ ...play, spotify_track_uri: null }], { added: 0, upgraded: 0 }],
			// Account data, which has no links.
			[[{ endTime: "2024-05-01 12:03", artistName: "Various Artists", trackName: "Song A", msPlayed: 200_000 }], { added: 0, upgraded: 1 }],
		] as const) {
			const b = new DatasetBuilder(synced);
			ingestRecords("x.json", [...records], b);
			const twice = b.finish();
			expect(twice.ts.length).toBe(2);
			const again = new DatasetBuilder(twice);
			expect(ingestRecords("Streaming_History_Audio_2024.json", [play], again)).toMatchObject(change);
			const ds = again.finish();
			expect([ds.ts.length, ds.flags[0] & FLAG.estimated]).toEqual([1, 0]);
			expect(ds.sources.find((x) => x.kind === "api")?.plays).toBe(0);
		}
	});

	it("counts each play of a song under a minute on repeat in Account data, once per file", () => {
		// Ended at 10:00:05, 10:00:36, 10:01:07 and 10:01:38: twice the same record, twice.
		const loops = ["10:00", "10:00", "10:01", "10:01"].map((t) => ({ endTime: `2024-01-01 ${t}`, artistName: "Noise", trackName: "Rain", msPlayed: 31_000 }));
		const b = new DatasetBuilder(emptyDataset("me"));
		expect(ingestRecords("StreamingHistory_music_0.json", loops, b)).toMatchObject({ added: 4, duplicates: 0 });
		// The same file, again in this import and in a later one.
		expect(ingestRecords("StreamingHistory_music_0.json", loops, b)).toMatchObject({ added: 0, duplicates: 4 });
		const again = new DatasetBuilder(b.finish());
		expect(ingestRecords("StreamingHistory_music_0.json", loops, again)).toMatchObject({ added: 0, duplicates: 4 });
		// A song of a minute or more can't end twice in one: listed twice, it's one play.
		const twice = ["10:00", "10:00"].map((t) => ({ endTime: `2024-01-01 ${t}`, artistName: "Band", trackName: "Song", msPlayed: 60_000 }));
		expect(ingestRecords("StreamingHistory_music_1.json", twice, again)).toMatchObject({ added: 1, duplicates: 1 });
	});

	it("keeps a song skipped in the second the play before it ended, in either order", () => {
		const whole = exportedPlay("2024-01-01T10:00:41Z", "Song A", "Band", 200_000);
		const skip = exportedPlay("2024-01-01T10:00:41Z", "Song A", "Band", 700, { reason_end: "fwdbtn" });
		expect([...datasetFromExport([whole, skip]).ms]).toEqual([200_000, 700]);
		expect([...datasetFromExport([skip, whole, skip, whole]).ms]).toEqual([700, 200_000]);
		// Two this long can't both have ended then.
		expect([...datasetFromExport([whole, exportedPlay("2024-01-01T10:00:41Z", "Song A", "Band", 199_000)]).ms]).toEqual([200_000]);
	});

	it("keeps a synced play from after both exports were made, when it's the same song again", () => {
		const ends = ["2024-05-01T12:03:00Z", "2024-05-01T12:06:00Z", "2024-05-01T12:09:00Z"];
		let ds = mergeRecentPlays(emptyDataset("me"), ends.map((playedAt) => ({ playedAt, track: webTrack("Song A", "Band", 180_000) }))).dataset;
		const covered = ends.slice(0, 2);
		for (const records of [
			covered.map((t) => ({ endTime: t.slice(0, 16).replace("T", " "), artistName: "Band", trackName: "Song A", msPlayed: 180_000 })),
			covered.map((t) => exportedPlay(t, "Song A", "Band", 180_000)),
		]) {
			const b = new DatasetBuilder(ds);
			ingestRecords("x.json", records, b);
			ds = b.finish();
			expect(ds.ts.length).toBe(3);
		}
		expect([...ds.ts]).toEqual(ends.map((t) => Date.parse(t)));
	});

	it("takes plays that claim to have lasted for weeks in its stride", () => {
		const records = Array.from({ length: 5_000 }, (_, i) => exportedPlay(new Date(Date.UTC(2020, 0, 1) + i * 180_000).toISOString(), "Rain", "Noise", 0xffffffff));
		const t0 = performance.now();
		datasetFromExport(records);
		expect(performance.now() - t0).toBeLessThan(2_000);
	});

	it("compares a play with a few hundred others at most, though a file ends one song thousands of times a minute", () => {
		const records = Array.from({ length: 5_000 }, (_, i) => ({ endTime: "2024-01-01 10:00", artistName: "Noise", trackName: "Rain", msPlayed: i }));
		const res = ingestRecords("StreamingHistory0.json", records, new DatasetBuilder(emptyDataset("me")));
		// Each is compared with those added before it. Were they all added, a long file would take minutes.
		expect(res.added).toBeLessThan(500);
		expect(res.added + res.duplicates).toBe(5_000);
	});

	it("takes one song under thousands of names, each played for a day, in its stride", () => {
		const records = Array.from({ length: 10_000 }, (_, i) =>
			exportedPlay(new Date(Date.UTC(2020, 0, 1) + i * 600_000).toISOString(), `Rain ${i}`, "Noise", 86_400_000, { spotify_track_uri: trackUri("Rain") }),
		);
		const t0 = performance.now();
		const ds = datasetFromExport(records);
		expect(performance.now() - t0).toBeLessThan(2_000);
		expect(ds.ts.length).toBe(10_000);
		const again = new DatasetBuilder(ds);
		expect(ingestRecords("again.json", records, again)).toMatchObject({ added: 0, duplicates: 10_000 });
	});

	it("replaces a synced play with the exported one, which knows how long it lasted and that it was skipped", () => {
		const start = Date.UTC(2025, 5, 1, 9, 0, 0);
		const synced = mergeRecentPlays(emptyDataset("u"), [{ playedAt: new Date(start).toISOString(), track: webTrack("Song", "Artist", 180_000) }]).dataset;
		const b = new DatasetBuilder(synced);
		b.add({ ts: start + 170_000, ms: 170_000, track: "Song", artist: "Artist", album: "Album", uri: null, flags: FLAG.skipped, platform: "Windows", country: "GB" });
		const ds = b.finish();
		expect(ds.ts.length).toBe(1);
		expect(ds.ms[0]).toBe(170_000);
		expect(ds.flags[0] & FLAG.estimated).toBe(0);
		expect(b.netAdded).toBe(0);
	});
});

describe("adding plays", () => {
	it("rejects corrupt plays and clips absurd strings", () => {
		const b = new DatasetBuilder(emptyDataset("u"));
		const play = { ms: 1, track: "x", artist: "a", album: "", uri: null, flags: 0, platform: null, country: null };
		for (const ts of [Number.NaN, Date.UTC(1990, 0, 1), Date.UTC(3000, 0, 1)]) expect(b.add({ ...play, ts })).toBe(false);
		expect(b.add({ ...play, ts: Date.UTC(2020, 0, 1), ms: -5, track: "y".repeat(100_000) })).toBe(true);
		const ds = b.finish();
		expect(ds.tracks[0].n.length).toBe(300);
		expect(ds.ms[0]).toBe(0);
	});

	it("adds no more podcast plays or shows than a saved history keeps", () => {
		vi.spyOn(PODCAST_CAPS, "shows", "get").mockReturnValue(2);
		vi.spyOn(PODCAST_CAPS, "plays", "get").mockReturnValue(3);
		const b = new DatasetBuilder(emptyDataset("u"));
		const at = (day: number, show: string) => b.addPodcast(60_000, Date.UTC(2024, 0, day), show);
		expect([at(1, "A"), at(2, "B"), at(3, "C"), at(4, "A"), at(5, "A")]).toEqual([true, true, false, true, false]);
		expect(b.rejected).toBe(2);
		const { podcasts } = b.finish();
		expect(podcasts).toEqual(sanitizePodcasts(podcasts));
	});
});
