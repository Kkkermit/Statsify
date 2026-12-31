import { strToU8, zipSync } from "fflate";
import { describe, expect, it, vi } from "vitest";
import {
	accountDataFiles,
	accountDataZip,
	exportSong,
	extendedHistoryZip,
	fullExportZip,
	newerAccountDataZip,
	PRIVATE_FILES,
	SECRET,
	zipExport,
} from "../../e2e/fake-export";
import { PART_IDS } from "../accountData/types";
import { emptyDataset, type Dataset } from "./dataset";
import type { ImportMessage } from "./import.worker";
import { LIMITS } from "./importLimits";
import { baseName } from "./parse";
import * as zipReader from "./zip";

/** Runs the worker's message handler in this thread and returns everything it posted. */
async function runImport(files: File[], base = emptyDataset("me")): Promise<ImportMessage[]> {
	const posted: ImportMessage[] = [];
	vi.spyOn(window, "postMessage").mockImplementation((msg: unknown) => posted.push(msg as ImportMessage));
	await import("./import.worker");
	await self.onmessage?.call(window, new MessageEvent("message", { data: { files, base } }));
	return posted;
}

const play = (ts: string, track: string) => ({
	ts,
	ms_played: 200_000,
	master_metadata_track_name: track,
	master_metadata_album_artist_name: "Band",
	master_metadata_album_album_name: "LP",
	reason_end: "trackdone",
});

describe("import worker", () => {
	it("reads the history files out of a zip, skips the rest and reports each file", async () => {
		const zip = zipSync({
			"Spotify Extended Streaming History/Streaming_History_Audio_2024.json": strToU8(
				JSON.stringify([play("2024-01-01T10:00:00Z", "A"), play("2024-01-01T11:00:00Z", "B")]),
			),
			"Spotify Extended Streaming History/ReadMeFirst.pdf": strToU8("pdf"),
		});
		const posted = await runImport([
			new File([zip], "my_spotify_data.zip"),
			new File(["not json"], "Streaming_History_Audio_2025.json"),
		]);
		expect(posted.filter((m) => m.type === "progress").map((m) => m.type === "progress" && m.file)).toEqual([
			"Streaming_History_Audio_2024.json",
			"Streaming_History_Audio_2025.json",
		]);
		const done = posted.at(-1);
		if (done?.type !== "done" || !done.dataset) throw new Error(`expected done, got ${JSON.stringify(done)}`);
		expect(done.dataset.ts.length).toBe(2);
		expect(done.results.map((r) => [r.name, r.added, Boolean(r.error)])).toEqual([
			["Streaming_History_Audio_2024.json", 2, false],
			["Streaming_History_Audio_2025.json", 0, true],
		]);
		expect(done.dataset.sources).toMatchObject([{ kind: "extended", plays: 2 }]);
	});

	it("reads extended history before Account data chosen with it, so shared plays keep their details", async () => {
		const account = new File(
			[JSON.stringify([{ endTime: "2024-01-01 10:00", artistName: "Band", trackName: "A", msPlayed: 200_000 }])],
			"StreamingHistory_music_0.json",
		);
		const ext = new File(
			[JSON.stringify([{ ...play("2024-01-01T10:00:30Z", "A"), platform: "Android OS 14" }])],
			"Streaming_History_Audio_2024.json",
		);
		const posted = await runImport([account, ext]);
		const done = posted.at(-1);
		if (done?.type !== "done" || !done.dataset) throw new Error(`expected done, got ${JSON.stringify(done)}`);
		expect(done.results.map((r) => [r.name, r.added, r.duplicates])).toEqual([
			["Streaming_History_Audio_2024.json", 1, 0],
			["StreamingHistory_music_0.json", 0, 1],
		]);
		expect(done.dataset.platforms[done.dataset.platform[0]]).toBe("Android");
		expect(done.dataset.sources.map((s) => [s.kind, s.plays])).toEqual([
			["extended", 1],
			["account", 0],
		]);
	});

	it("refuses a zip whose directory claims billions of entries, at once, and imports the other files", async () => {
		// A ZIP64 end record claiming 4,294,967,295 entries, its locator and the end record.
		const crafted = new Uint8Array(98);
		const v = new DataView(crafted.buffer);
		v.setUint32(0, 0x06064b50, true);
		v.setUint32(32, 0xffffffff, true);
		v.setUint32(56, 0x07064b50, true);
		v.setUint32(76, 0x06054b50, true);
		v.setUint16(84, 1, true);
		const started = performance.now();
		const posted = await runImport([
			new File([crafted], "my_spotify_data.zip"),
			new File(["not a zip"], "other.zip"),
			new File([JSON.stringify([play("2024-01-01T10:00:00Z", "A")])], "Streaming_History_Audio_2024.json"),
		]);
		expect(performance.now() - started).toBeLessThan(2_000);
		const done = posted.at(-1);
		if (done?.type !== "done" || !done.dataset) throw new Error(`expected done, got ${JSON.stringify(done)}`);
		expect(done.results.map((r) => [r.name, r.added, r.error ?? null])).toEqual([
			["my_spotify_data.zip", 0, "Too many files inside to be a Spotify export"],
			["other.zip", 0, "Damaged or incomplete zip"],
			["Streaming_History_Audio_2024.json", 1, null],
		]);
	});

	it("refuses a plain zip whose end record claims more entries than an export has", async () => {
		// An end record alone, claiming 20,000 entries.
		const crafted = new Uint8Array(22);
		const v = new DataView(crafted.buffer);
		v.setUint32(0, 0x06054b50, true);
		v.setUint16(8, 20_000, true);
		v.setUint16(10, 20_000, true);
		const posted = await runImport([new File([crafted], "my_spotify_data.zip")]);
		expect(posted.at(-1)).toMatchObject({
			type: "error",
			message: "Nothing was imported. my_spotify_data.zip: Too many files inside to be a Spotify export.",
		});
	});

	it("counts the entries of all the zips together", async () => {
		vi.spyOn(LIMITS, "zipEntries", "get").mockReturnValue(5);
		const history = (n: number) =>
			strToU8(JSON.stringify([play(new Date(Date.UTC(2024, 0, 1, n)).toISOString(), `Song ${n}`)]));
		const zipOf = (n: number, ...others: string[]) =>
			new File(
				[
					zipSync({
						[`Streaming_History_Audio_${n}.json`]: history(n),
						...Object.fromEntries(others.map((name) => [name, strToU8("-")])),
					}),
				],
				`${n}.zip`,
			);
		const posted = await runImport([zipOf(0, "a.txt", "b.txt"), zipOf(1, "a.txt", "b.txt"), zipOf(2, "a.txt")]);
		const done = posted.at(-1);
		if (done?.type !== "done" || !done.dataset) throw new Error(`expected done, got ${JSON.stringify(done)}`);
		expect(done.results.map((r) => [r.name, r.added, r.error ?? null])).toEqual([
			["1.zip", 0, "Too many files inside to be a Spotify export"],
			["Streaming_History_Audio_0.json", 1, null],
			["Streaming_History_Audio_2.json", 1, null],
		]);
	});

	it("goes by an entry's real size when the zip claims it is tiny", async () => {
		vi.spyOn(LIMITS, "fileBytes", "get").mockReturnValue(1_000);
		const name = "Streaming_History_Audio_2024.json";
		const zip = zipSync(
			{ [name]: strToU8(JSON.stringify(Array.from({ length: 20 }, () => play("2024-01-01T10:00:00Z", "A")))) },
			{ level: 0 },
		);
		const v = new DataView(zip.buffer);
		// The uncompressed size in the directory's one entry.
		v.setUint32(v.getUint32(zip.length - 6, true) + 24, 1, true);
		const posted = await runImport([new File([zip], "my_spotify_data.zip")]);
		expect(posted).toMatchObject([{ type: "error", message: `Nothing was imported. ${name}: File is too large to import.` }]);
	});

	it("refuses a file that would take far more room read than it does as text", async () => {
		vi.spyOn(LIMITS, "values", "get").mockReturnValue(1_000);
		const parse = vi.spyOn(JSON, "parse");
		const posted = await runImport([
			new File([`[${"{},".repeat(1_000)}{}]`], "Streaming_History_Audio_0.json"),
			new File([JSON.stringify([play("2024-01-01T10:00:00Z", "A")])], "Streaming_History_Audio_1.json"),
		]);
		expect(parse).toHaveBeenCalledTimes(1);
		const done = posted.at(-1);
		if (done?.type !== "done") throw new Error(`expected done, got ${JSON.stringify(done)}`);
		expect(done.results).toMatchObject([
			{ name: "Streaming_History_Audio_0.json", error: "File is too large to import" },
			{ name: "Streaming_History_Audio_1.json", added: 1 },
		]);
	});

	it("shortens an absurdly long file name", async () => {
		const zip = zipSync({ [`endsong_${"W".repeat(60_000)}.json`]: strToU8("cut sho") });
		const [failed] = await runImport([new File([zip], "my_spotify_data.zip")]);
		expect(failed.type === "progress" && failed.file.length).toBeLessThan(400);
	});

	it("reads at most 500 history files in one import, and says how many it left", async () => {
		const entries: Record<string, Uint8Array> = {};
		for (let i = 0; i < 502; i++)
			entries[`Streaming_History_Audio_${i}.json`] = strToU8(
				JSON.stringify([play(new Date(Date.UTC(2024, 0, 1, 0, i)).toISOString(), `Song ${i}`)]),
			);
		const posted = await runImport([new File([zipSync(entries, { level: 0 })], "my_spotify_data.zip")]);
		const done = posted.at(-1);
		if (done?.type !== "done" || !done.dataset) throw new Error(`expected done, got ${JSON.stringify(done)}`);
		expect(done.dataset.ts.length).toBe(500);
		expect(done.results[0]).toMatchObject({
			name: "2 more files",
			added: 0,
			error: "Not imported: one import reads up to 500 files",
		});
	});

	it("says why when nothing could be read", async () => {
		const posted = await runImport([new File(["not a zip"], "my_spotify_data.zip")]);
		expect(posted).toEqual([
			{
				type: "error",
				message: "Nothing was imported. my_spotify_data.zip: Damaged or incomplete zip. Download it again from the link in Spotify's email.",
				logAs: "Nothing was imported: Damaged or incomplete zip",
			},
		]);
	});

	it("says a history file is damaged when it's the only one, rather than that it holds no history", async () => {
		const cut = JSON.stringify([play("2024-01-01T10:00:00Z", "A"), play("2024-01-01T11:00:00Z", "B")]).slice(0, 300);
		for (const contents of [cut, ""]) {
			const posted = await runImport([new File([contents], "Streaming_History_Audio_2024.json")]);
			expect(posted.at(-1)).toMatchObject({
				type: "error",
				message: "Nothing was imported. Streaming_History_Audio_2024.json: Damaged or incomplete file. Download it again from the link in Spotify's email.",
			});
		}
	});

	it("says so in plain words when a file inside a zip is damaged", async () => {
		const songs = Array.from({ length: 300 }, (_, i) =>
			play(new Date(Date.UTC(2024, 0, 1, i)).toISOString(), `Song ${i}`),
		);
		const bytes = zipSync({ "Streaming_History_Audio_2024.json": strToU8(JSON.stringify(songs)) });
		// In the middle of the compressed data: the zip itself still opens.
		for (let i = 200; i < 260; i++) bytes[i] ^= 0xff;
		const posted = await runImport([new File([bytes], "my_spotify_data.zip")]);
		expect(posted.at(-1)).toMatchObject({
			type: "error",
			message: "Nothing was imported. Streaming_History_Audio_2024.json: Damaged or incomplete file. Download it again from the link in Spotify's email.",
		});
	});

	it("tells a history file with no plays from one it can't read", async () => {
		const files = [
			new File(["[]"], "StreamingHistory_podcast_0.json"),
			new File(['[{"when":"2024-01-01","what":"A"}]'], "StreamingHistory_music_0.json"),
			new File([JSON.stringify([play("2024-01-01T10:00:00Z", "A")])], "Streaming_History_Audio_2024.json"),
		];
		const done = (await runImport(files)).at(-1);
		expect(done?.type === "done" && done.results.map((r) => [r.name, r.added, r.error])).toEqual([
			["Streaming_History_Audio_2024.json", 1, undefined],
			["StreamingHistory_podcast_0.json", 0, "No plays in it"],
			["StreamingHistory_music_0.json", 0, "Not in a form Statsify can read"],
		]);
	});

	it("says so when nothing in the selection is from an export", async () => {
		for (const file of [
			new File(["{}"], "YourLibrary.zip.txt"),
			new File([JSON.stringify({ tracks: [], albums: [] })], "YourLibrary.json"),
			new File(["{}"], "notes.json"),
		]) {
			const posted = await runImport([file]);
			expect(posted.at(-1)).toEqual({
				type: "error",
				message: expect.stringMatching(/^Nothing from a Spotify export was found\. Choose the \.zip/),
			});
		}
	});
});

describe("an Account data export", () => {
	const PLAYS = [
		"StreamingHistory_music_0.json",
		"StreamingHistory_podcast_0.json",
		"StreamingHistory_audiobook_0.json",
	];
	const PRIVATE_KINDS = ["address", "creator", "identity", "location", "messages", "payments", "support"];
	const without = (...names: string[]) =>
		Object.fromEntries(Object.entries(accountDataFiles()).filter(([name]) => !names.includes(name)));
	const zip = (bytes: Uint8Array<ArrayBuffer>, name = "my_spotify_data.zip") => new File([bytes], name);
	async function importDone(files: File[], base?: Dataset) {
		const done = (await runImport(files, base)).at(-1);
		if (done?.type !== "done") throw new Error(`expected done, got ${JSON.stringify(done)}`);
		return done;
	}

	it("gives its plays and every part in one pass, counting every file it reads", async () => {
		const posted = await runImport([zip(fullExportZip())]);
		const read = posted.filter((m) => m.type === "progress");
		expect(read.map((m) => m.file).slice(0, 4)).toEqual(["Streaming_History_Audio_2023-2024_0.json", ...PLAYS]);
		expect(read).toHaveLength(1 + Object.keys(accountDataFiles()).length - Object.keys(PRIVATE_FILES).length);
		expect(new Set(read.map((m) => m.count))).toEqual(new Set([read.length]));
		const done = posted.at(-1);
		if (done?.type !== "done" || !done.dataset || !done.found) throw new Error("expected plays and parts");
		expect(done.results.map((r) => [r.kind, r.added, r.podcasts, r.error])).toEqual([
			["extended", 60, 0, undefined],
			["account", 2, 0, undefined],
			["account", 0, 1, undefined],
			["account", 0, 1, undefined],
		]);
		expect(done.dataset.podcasts?.shows).toEqual([
			{ n: "Harbour Stories", k: "podcast" },
			{ n: "A Made-up Voyage", k: "audiobook" },
		]);
		expect(Object.keys(done.found.parts).sort()).toEqual([...PART_IDS].sort());
		expect([...done.found.leftAlone].sort()).toEqual(PRIVATE_KINDS);
		expect(done.found.unread).toEqual([]);
	});

	it("reads every file of an export of late 2026, and gives its songs the links the library has", async () => {
		const done = await importDone([zip(newerAccountDataZip())]);
		expect(done.found!.unread).toEqual([]);
		expect(done.found!.parts.recaps!.weeks).toHaveLength(3);
		expect(done.dataset!.tracks.map((t) => t.u)).toEqual([exportSong(1).uri, exportSong(2).uri]);
		expect(JSON.stringify(done)).not.toContain(SECRET);
	});

	it("keeps the links for songs the history has, when the export has no plays", async () => {
		const plays = await importDone([zip(zipExport({ [PLAYS[0]]: accountDataFiles()[PLAYS[0]] }))]);
		expect(plays.dataset!.tracks[0].u).toBeNull();
		const rest = [zip(zipExport(without(...PLAYS)))];
		const done = await importDone(rest, plays.dataset!);
		expect(done.dataset!.ts).toHaveLength(2);
		expect(done.dataset!.tracks[0].u).toBe(exportSong(1).uri);
		// Nothing left to add.
		expect((await importDone(rest, done.dataset!)).dataset).toBeNull();
	});

	it("never opens a private file, in a zip or on its own", async () => {
		const opened = vi.spyOn(zipReader, "readZipEntry");
		const text = vi.spyOn(File.prototype, "text");
		const loose = Object.entries(PRIVATE_FILES).map(([name, json]) => new File([JSON.stringify(json)], name));
		const posted = await runImport([zip(accountDataZip()), ...loose]);
		expect(opened).toHaveBeenCalled();
		for (const [, name] of opened.mock.calls) expect(Object.keys(PRIVATE_FILES)).not.toContain(baseName(name));
		expect(text).not.toHaveBeenCalled();
		const all = JSON.stringify(posted);
		expect(all).not.toContain(SECRET);
		for (const name of Object.keys(PRIVATE_FILES)) expect(all).not.toContain(name);

		expect(await runImport(loose)).toEqual([
			{
				type: "error",
				message: "Nothing was imported. What you chose holds personal details, which Statsify never opens.",
			},
		]);
	});

	it("with no plays is still an import, which leaves the history alone", async () => {
		const done = await importDone([zip(zipExport(without(...PLAYS)))]);
		expect(done.dataset).toBeNull();
		expect(done.results).toEqual([]);
		expect(Object.keys(done.found!.parts)).toHaveLength(PART_IDS.length);
	});

	it("with nothing but plays has no parts to offer", async () => {
		const done = await importDone([zip(extendedHistoryZip())]);
		expect(done.dataset?.ts.length).toBe(60);
		expect(done.found).toBeNull();
	});

	it("reads the other files when some are damaged, unfamiliar or too large, and says which", async () => {
		vi.spyOn(LIMITS, "partBytes", "get").mockReturnValue(30_000);
		const done = await importDone([
			zip(
				zipExport({
					...without("Follow.json", "Userdata.json"),
					"YourLibrary.json": JSON.stringify(accountDataFiles()["YourLibrary.json"]).slice(0, 500),
					"Marquee.json": [{ who: "The Example Band", how: "often" }],
					"YourLibrary2.json": { tracks: [{ song: "A" }], artists: [{ name: "The Example Band" }] },
					"SearchQueries.json": " ".repeat(30_001),
					"Inferences.json": { inferences: [] },
				}),
			),
		]);
		expect(done.dataset?.ts.length).toBe(2);
		expect(done.found!.unread.sort((a, b) => (a.name < b.name ? -1 : 1))).toEqual([
			{ name: "Marquee.json", error: "Not in a form Statsify can read" },
			{ name: "SearchQueries.json", error: "File is too large to import" },
			{ name: "YourLibrary.json", error: "Damaged or incomplete file" },
			{ name: "YourLibrary2.json", error: "Some of it isn't in a form Statsify can read" },
		]);
		expect(Object.keys(done.found!.parts).sort()).toEqual([
			"library",
			"playlists",
			"podcasts",
			"recaps",
			"requests",
			"taste",
		]);
	});

	it("reads loose files, renamed ones by what is in them, and adds them to a zip's", async () => {
		const files = accountDataFiles();
		const loose = (name: string, as = name) => new File([JSON.stringify(files[name])], as);
		const done = await importDone([
			loose("YourLibrary.json", "my songs.json"),
			loose("StreamingHistory_music_0.json", "Playlist1.json"),
			loose("Follow.json"),
			loose("Prompts.json", "whatever.json"),
			zip(zipExport({ "Wrapped2024.json": files["Wrapped2024.json"] })),
		]);
		expect(done.dataset?.ts.length).toBe(2);
		expect(Object.keys(done.found!.parts).sort()).toEqual(["library", "profile", "recaps"]);
		// A prompt file is known by its name alone.
		expect(done.results.map((r) => [r.name, r.kind])).toEqual([
			["whatever.json", "unknown"],
			["Playlist1.json", "account"],
		]);
	});

	it("takes each dropped folder for an export of its own, and its name for its files' privacy", async () => {
		const text = vi.spyOn(File.prototype, "text");
		const playlists = (name: string, day: string) =>
			JSON.stringify({ playlists: [{ name, lastModifiedDate: day, items: [], numberOfFollowers: day.length }] });
		const done = await importDone([
			new File([playlists("Mix", "2023-01-01")], "January/Playlist1.json"),
			new File([playlists("Mix", "2024-01-01")], "June/Playlist1.json"),
			new File([SECRET], "June/Messages/2024.json"),
			new File([SECRET], "June/broken.zip"),
		]);
		expect(done.found!.parts.playlists!.lists.map((l) => [l.name, l.changedAt])).toEqual([
			["Mix", Date.UTC(2024, 0, 1, 12)],
		]);
		expect(done.found!.leftAlone).toEqual(["messages"]);
		expect(text).toHaveBeenCalledTimes(2);
		expect(done.results).toMatchObject([{ name: "broken.zip", error: "Damaged or incomplete zip" }]);
	});

	it("names a Wrapped's songs from the listening history when the library isn't there", async () => {
		const wrapped = zip(zipExport({ "Wrapped2024.json": accountDataFiles()["Wrapped2024.json"] }));
		const done = await importDone([wrapped, zip(extendedHistoryZip(), "extended.zip")]);
		expect(done.found!.parts.recaps!.wrapped[0].topSongs[1]).toMatchObject({
			name: exportSong(1).name,
			artist: exportSong(1).artist,
		});
	});

	it("says why when its only file is damaged", async () => {
		const posted = await runImport([zip(zipExport({ "YourLibrary.json": '{"tracks":[' }))]);
		expect(posted.at(-1)).toMatchObject({
			type: "error",
			message: "Nothing was imported. YourLibrary.json: Damaged or incomplete file. Download it again from the link in Spotify's email.",
		});
	});

	it("reads at most 200 of its files, after all the plays", async () => {
		const follow = Object.fromEntries(Array.from({ length: 203 }, (_, i) => [`Follow${i}.json`, { followerCount: i }]));
		const done = await importDone([zip(zipExport({ ...follow, ...without() }))]);
		expect(done.dataset?.ts.length).toBe(2);
		expect(done.found!.unread).toEqual([
			{ name: expect.stringMatching(/^\d+ more files$/), error: "Not imported: one import reads up to 200 files" },
		]);
	});

	it("refuses an entry that claims to be huge without making room for it", async () => {
		const bytes = zipExport({
			"SearchQueries.json": "x".repeat(400_000) + "\n".repeat(8_000_000),
			...without("SearchQueries.json"),
		});
		const opened = vi.spyOn(zipReader, "readZipEntry");
		vi.spyOn(LIMITS, "partBytes", "get").mockReturnValue(1_000_000);
		const done = await importDone([zip(bytes)]);
		expect(opened.mock.calls.some(([, name]) => name.endsWith("SearchQueries.json"))).toBe(false);
		expect(done.found!.unread).toEqual([{ name: "SearchQueries.json", error: "File is too large to import" }]);
	});

	it("reads 50,000 searches and 50,000 songs in a couple of seconds", async () => {
		const n = 50_000;
		const song = (i: number) => {
			const { name, ...rest } = exportSong(i);
			return { ...rest, track: name };
		};
		const bytes = zipExport({
			"YourLibrary.json": { tracks: Array.from({ length: n }, (_, i) => song(i)) },
			"SearchQueries.json": Array.from({ length: n }, (_, i) => ({
				platform: "IPHONE",
				searchTime: `${new Date(Date.UTC(2024, 0, 1) + i * 7_000).toISOString()}[UTC]`,
				searchQuery: `song ${i}`,
				searchInteractionURIs: [exportSong(i).uri],
			})),
		});
		const started = performance.now();
		const done = await importDone([zip(bytes)]);
		expect(performance.now() - started).toBeLessThan(5_000);
		expect(done.found!.parts.library!.songs).toHaveLength(n);
		expect(done.found!.parts.searches!.searches).toHaveLength(n);
	});
});
