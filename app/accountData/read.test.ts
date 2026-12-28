import { describe, expect, it } from "vitest";
import { accountDataFiles, exportSong, PRIVATE_FILES, SECRET } from "../../e2e/fake-export";
import { mulberry32 } from "../spotify/demo/data";
import { CAPS, sanitizeParts } from "./parts";
import {
	hasContent,
	interestName,
	parseTime,
	partFile,
	partFileByShape,
	PartsReader,
	privateKind,
	settledSearches,
	type PartFile,
} from "./read";
import type { Parts } from "./types";

/** Read files by name, each as if alone in a zip's folder. */
function read(files: Record<string, unknown>, ...more: Record<string, unknown>[]): Partial<Parts> {
	const reader = new PartsReader();
	[files, ...more].forEach((one, source) => {
		for (const [name, json] of Object.entries(one)) {
			const part = partFile(name);
			if (part) reader.read(part, name, json, source);
		}
	});
	return reader.finish();
}

describe("what a file is, by its name", () => {
	it.each<[string, PartFile | null]>([
		["Spotify Account Data/YourLibrary.json", "library"],
		["YourLibrary1.json", "library"],
		["yourlibrary (1).JSON", "library"],
		["MyData\\Playlist2.json", "playlists"],
		["Playlist1 (2).json", "playlists"],
		["Playlist1 - Copy.json", "playlists"],
		["PlaylistInABottle.json", null],
		["SearchQueries.json", "searches"],
		["Follow.json", "follow"],
		["Userdata.json", "user"],
		["Inferences.json", "inferences"],
		["Marquee.json", "marquee"],
		["YourSoundCapsule.json", "capsule"],
		["Wrapped2024.json", "wrapped"],
		["Taste_Profile.json", "taste"],
		["Prompts.json", "prompts"],
		["VoiceInput.json", "voice"],
		["PodcastInteractivityRatedShow.json", "podcasts"],
		["YourLibrary.pdf", null],
		["Something.json", null],
		// Beside each file a Mac zips, with nothing of the file in it.
		["__MACOSX/Spotify Account Data/._YourLibrary.json", null],
	])("%s: %s", (name, part) => {
		expect(partFile(name)).toBe(part);
	});

	it("knows a private file, in doubt too, and never takes it for a part", () => {
		for (const name of [
			...Object.keys(PRIVATE_FILES),
			"payments (3).json",
			"Payments.pdf",
			"PreciseLocationHistory2.json",
			"SpotifyForArtists/Wrapped of my family.json",
			"Messages/2024-01.json",
			"Playlist messages.json",
			"Zahlungen.json",
			"Identité.json",
		]) {
			expect(privateKind(`Spotify Account Data/${name}`), name).not.toBeNull();
			expect(partFile(name), name).toBeNull();
		}
		for (const name of Object.keys(accountDataFiles()))
			if (!(name in PRIVATE_FILES)) expect(privateKind(`Spotify Account Data/${name}`), name).toBeNull();
		// A folder's name says nothing of the known files in it, nor of what isn't data.
		expect(privateKind("family backup/YourLibrary.json")).toBeNull();
		expect(privateKind("family backup/ReadMeFirst.pdf")).toBeNull();
	});
});

describe("times", () => {
	const at = Date.UTC(2023, 6, 12, 10, 17, 51, 274);
	it.each<[unknown, number | null]>([
		["2023-07-12T10:17:51.274Z[UTC]", at],
		["2023-07-12T10:17:51.274Z", at],
		["2023-07-12T10:17:51.274839Z", at],
		["2023-07-12T12:17:51.274+02:00[Europe/Paris]", at],
		["2023-07-12T06:47:51.274-0330", at],
		["2023-07-12T10:17:51", at - 274],
		["2023-07-12 10:17", Date.UTC(2023, 6, 12, 10, 17)],
		// A day is that day wherever it is shown.
		["2023-07-12", Date.UTC(2023, 6, 12, 12)],
		[at, at],
		[String(at), at],
		[1_689_157_071, 1_689_157_071_000],
		["2023-02-31", null],
		["2023-13-01", null],
		["yesterday", null],
		["1970-01-01T00:00:00Z", null],
		[12, null],
		[Number.NaN, null],
		[null, null],
		[{}, null],
	])("%j", (written, expected) => {
		expect(parseTime(written)).toBe(expected);
	});
});

describe("searches", () => {
	const s = (seconds: number, query: string, ...opened: string[]) => ({
		at: Date.UTC(2024, 0, 1, 12, 0, seconds),
		query,
		opened,
	});
	it("typed letter by letter are one, with what was opened on the way", () => {
		expect(
			settledSearches([
				s(0, "b"),
				s(1, "Bea", "spotify:artist:a"),
				s(3, "beatlse"),
				s(4, "beatl"),
				s(6, "beatles", "spotify:artist:a", "spotify:album:b"),
				s(8, "abba"),
				s(40, "abba gold"),
			]).map((x) => [x.query, x.opened]),
		).toEqual([
			["abba gold", []],
			["abba", []],
			["beatles", ["spotify:artist:a", "spotify:album:b"]],
		]);
	});
});

describe("interests", () => {
	it.each([
		["1P_Custom_Coffee_Drinkers_UK", "Coffee Drinkers UK"],
		["3P_Commuters_US_21Aug2023", "Commuters US"],
		["Country Music Fans", "Country Music Fans"],
		["8f14e45fceea167a5a36dedd4bea2543", null],
		["a1b2c3d4-e5f6-7890-abcd-ef1234567890", null],
		["1234567", null],
		["1P_12345", null],
		["", null],
	])("%s: %s", (raw, name) => {
		expect(interestName(raw)).toBe(name);
	});
});

describe("a whole export", () => {
	const parts = read(accountDataFiles());

	it("gives every part, and nothing else of the person", () => {
		expect(parts.library!.songs).toHaveLength(40);
		expect(parts.library!.songs[1]).toEqual(exportSong(1));
		expect(parts.library!.albums[1]).toMatchObject({ name: "Quiet Streets 1", by: "The Example Band 1" });
		expect(parts.library!.shows).toMatchObject([{ name: "Harbour Stories", by: "Example Audio" }]);
		expect(parts.library!.episodes).toMatchObject([{ name: "The ferry", by: "Harbour Stories" }]);
		expect(parts.library!.hiddenSongs).toEqual([exportSong(90)]);
		expect(parts.library!.hiddenArtists).toMatchObject([{ name: "Loud Neighbours", by: null }]);

		const [morning, drives, empty] = ["Morning coffee", "Long drives", "Empty for now"].map((name) =>
			parts.playlists!.lists.find((p) => p.name === name)!,
		);
		// Each song is kept once: the longer playlist starts with the shorter one's.
		expect(parts.playlists!.songs).toHaveLength(30);
		expect(morning).toMatchObject({ followers: 3, others: 2, changedAt: Date.UTC(2024, 2, 1, 12) });
		expect(morning.songs.map((i) => parts.playlists!.songs[i])).toEqual(
			Array.from({ length: 12 }, (_, i) => exportSong(i)),
		);
		expect(drives.songs).toHaveLength(30);
		expect(empty.songs).toEqual([]);

		expect(parts.searches!.searches).toEqual([
			{ at: Date.UTC(2024, 1, 12, 10, 17, 52, 274), query: "paper lan", opened: [exportSong(1).uri] },
			{ at: Date.UTC(2024, 0, 3, 21), query: "harbour stories", opened: [] },
		]);
		expect(parts.profile).toEqual({ joinedAt: Date.UTC(2014, 2, 12, 12), followers: 12, following: 8, blocked: 1 });
		expect(parts.interests!.interests).toEqual(["Coffee Drinkers UK", "Commuters US", "Concert goers"]);
		expect(parts.taste!.audiences[1]).toEqual({ artist: "The Example Band 1", group: "Previously Active Listeners" });
		expect(parts.taste!.notes).toEqual([
			{ text: "Less drum and bass, please", at: Date.UTC(2024, 10, 3, 9) },
			{ text: "Warm guitars on weekday mornings, synths after dark.", at: Date.UTC(2024, 10, 2, 8) },
		]);
		expect(parts.requests!.requests).toEqual([
			{ kind: "prompt", text: "Slow songs for a long train ride", at: Date.UTC(2024, 9, 5, 17, 20) },
			{ kind: "voice", text: "play something calm", at: Date.UTC(2024, 8, 1, 7, 10) },
		]);
		expect(parts.podcasts).toEqual({
			ratings: [{ show: "Harbour Stories", stars: 5, at: Date.UTC(2024, 4, 2, 12) }],
			comments: [
				{
					text: "More about the lighthouse!",
					show: "Harbour Stories",
					episode: "The ferry",
					at: Date.UTC(2024, 4, 3, 12),
				},
			],
		});
		expect(JSON.stringify(parts)).not.toContain(SECRET);
	});

	it("gives Spotify's recaps, naming what they list as links from the rest of the export", () => {
		const { wrapped, months } = parts.recaps!;
		expect(wrapped).toMatchObject([
			{
				year: 2024,
				ms: 1_482_000_000,
				songs: 412,
				artists: 63,
				genres: 18,
				topGenres: ["indie folk", "ambient"],
				topDay: { day: "2024-06-21", ms: 24_150_000 },
			},
		]);
		expect(wrapped[0].topSongs[1]).toEqual({
			name: "Paper Lantern 1",
			artist: "The Example Band 1",
			uri: exportSong(1).uri,
			streams: 89,
			ms: 17_999_999,
		});
		expect(wrapped[0].topArtists.map((a) => a.name)).toEqual([
			"The Example Band 0",
			"The Example Band 1",
			"The Example Band 2",
		]);
		expect(months.map((m) => [m.month, m.streams, m.ms])).toEqual([
			["2024-08", 420, 86_000_000],
			["2024-07", 360, 77_000_000],
		]);
		expect(months[0].topSongs[0]).toMatchObject({ name: "Paper Lantern 0", streams: 30, ms: 6_000_000 });
		expect(months[0].topGenres).toMatchObject([{ name: "indie folk", streams: 90 }]);
	});
});

describe("other shapes", () => {
	it("reads older playlists, whose songs are straight in the list", () => {
		const { playlists } = read({
			"Playlist.json": {
				playlists: [
					{
						name: "Old",
						lastModifiedDate: "2019-01-02",
						tracks: [{ trackName: "A", artistName: "B", albumName: "C" }],
					},
				],
			},
		});
		expect(playlists!.songs).toEqual([{ name: "A", artist: "B", album: "C", uri: null }]);
		expect(playlists!.lists).toMatchObject([{ name: "Old", songs: [0], followers: null }]);
	});

	it("keeps two playlists of one name, but one of the same playlist in two exports: the later", () => {
		const list = (name: string, lastModifiedDate: string, n: number) => ({
			name,
			lastModifiedDate,
			items: [{ track: { trackName: `Song ${n}`, artistName: "B" } }],
		});
		const march = {
			playlists: [list("Mix", "2024-03-01", 1), list("Mix", "2023-01-01", 2), list("Gone since", "2022-01-01", 3)],
		};
		const may = { playlists: [list("Mix", "2024-05-01", 4), list("Mix", "2023-01-01", 2)] };
		const names = (parts: Partial<Parts>) =>
			parts.playlists!.lists.map((p) => `${p.name} ${parts.playlists!.songs[p.songs[0]].name}`);
		const both = ["Mix Song 4", "Mix Song 2", "Gone since Song 3"];
		expect(names(read({ "Playlist1.json": march }, { "Playlist1.json": may }))).toEqual(both);
		expect(names(read({ "Playlist1.json": may }, { "Playlist1.json": march }))).toEqual(both);
		expect(names(read({ "Playlist1.json": may, "Playlist1 (1).json": may }))).toHaveLength(2);
	});

	it("counts followers from lists of names, without the names", () => {
		const parts = read({ "Follow.json": { userIsFollowing: ["x", "y"], userIsFollowedBy: ["z"], userIsBlocking: [] } });
		expect(parts).toEqual({ profile: { joinedAt: null, followers: 1, following: 2, blocked: 0 } });
	});

	it("keeps each Wrapped year, the fuller of two copies, and takes a year from inside when the name has none", () => {
		const year = (uris: string[], mostListenedDay?: string) => ({
			topTracks: { topTracks: uris },
			topArtists: {},
			yearlyMetrics: { totalMsListened: 1, mostListenedDay },
		});
		const [a, b] = [exportSong(1).uri, exportSong(2).uri];
		const { recaps } = read(
			{ "Wrapped2024.json": year([a]), "Wrapped2023.json": year([a, b]), "Wrapped.json": year([a], "2022-05-01") },
			{ "Wrapped2024.json": year([a, b]), "YourWrapped_2023 (1).json": year([]) },
		);
		expect(recaps!.wrapped.map((w) => [w.year, w.topSongs.length])).toEqual([
			[2024, 2],
			[2023, 2],
			[2022, 1],
		]);
		expect(new PartsReader().read("wrapped", "Wrapped.json", year([a]))).toBe(false);
	});

	it.each<[string, PartFile, unknown, unknown]>([
		["prompts by key", "prompts", { prompts: ["Rainy day jazz", "spotify:track:abc"] }, ["Rainy day jazz"]],
		[
			"the prompt, not its details",
			"prompts",
			{ items: [{ id: "x", input: { text: "Rainy day jazz", type: "TEXT" }, model: { description: "A model" } }] },
			["Rainy day jazz"],
		],
		[
			"what was asked, not what was answered",
			"prompts",
			[
				{
					messages: [
						{ role: "user", content: "Rainy day jazz" },
						{ role: "assistant", content: "Here you go" },
					],
				},
			],
			["Rainy day jazz"],
		],
		["utterances", "voice", [{ command: "PLAY", transcript: "play jazz", language: "en" }], ["play jazz"]],
	])("finds %s", (_, file, json, texts) => {
		const reader = new PartsReader();
		expect(reader.read(file, "x.json", json)).toBe(true);
		expect(reader.finish().requests!.requests.map((r) => r.text)).toEqual(texts);
	});

	it("dates a request by the time nearest to it", () => {
		const reader = new PartsReader();
		reader.read("prompts", "Prompts.json", {
			exportedAt: "2025-01-01",
			prompts: [
				{ prompt: "One", metadata: { created_at: 1_728_148_800 } },
				{ prompt: "Two", requestTimestamp: "2024-02-01T00:00:00Z" },
				{ prompt: "Three" },
			],
		});
		expect(reader.finish().requests!.requests.map((r) => [r.text, r.at])).toEqual([
			["Three", Date.UTC(2025, 0, 1, 12)],
			["One", 1_728_148_800_000],
			["Two", Date.UTC(2024, 1, 1)],
		]);
	});

	it("reads ratings and comments nested under their show", () => {
		const reader = new PartsReader();
		reader.read("podcasts", "PodcastInteractivity.json", {
			shows: [
				{
					show: { name: "Harbour Stories" },
					rating: { value: 4 },
					comments: [{ body: "Lovely", date: "2024-01-05" }, { body: null }],
				},
				{ title: "Another one", stars: "3" },
				{ title: "Not a rating", stars: 40 },
			],
		});
		expect(reader.finish().podcasts).toEqual({
			ratings: [
				{ show: "Harbour Stories", stars: 4, at: null },
				{ show: "Another one", stars: 3, at: null },
			],
			comments: [{ text: "Lovely", show: "Harbour Stories", episode: null, at: Date.UTC(2024, 0, 5, 12) }],
		});
	});

	it("says when it recognises nothing, and tells an empty file from one it can't read", () => {
		for (const file of [
			"library",
			"playlists",
			"searches",
			"inferences",
			"marquee",
			"capsule",
			"taste",
			"prompts",
			"voice",
			"podcasts",
		] as const) {
			for (const json of [[], {}, { list: [] }, null]) {
				expect(new PartsReader().read(file, "x.json", json), file).toBe(false);
				expect(hasContent(json)).toBe(false);
			}
			expect(new PartsReader().read(file, "x.json", { list: [{ version: 3 }] }), file).toBe(false);
		}
		expect(hasContent({ list: [{ version: 3 }] })).toBe(true);
	});

	/** What is read of `json`, and what the reader says of it. */
	const readAs = (file: PartFile, json: unknown, name = "x.json") => {
		const reader = new PartsReader();
		return [reader.read(file, name, json), reader.finish()] as const;
	};

	it.each<[string, PartFile, unknown]>([
		[
			"a recap a week, which isn't the month's",
			"capsule",
			{
				stats: ["05", "12", "19"].map((day) => ({ date: `2024-08-${day}`, streamCount: 40, secondsPlayed: 9_000 })),
			},
		],
		["recaps with none of their figures", "capsule", { stats: [{ date: "2024-08-01", listening: { total: 40 } }] }],
		[
			"playlists whose songs are written another way, which would all look empty",
			"playlists",
			{
				playlists: [
					{ name: "Mix", items: [{ song: { label: "A" }, addedDate: "2024-01-01" }] },
					{ name: "Empty", items: [] },
				],
			},
		],
		["playlists without their songs", "playlists", { playlists: [{ name: "Mix", entries: [{ trackName: "A" }] }] }],
		["songs without their names", "library", { tracks: [{ song: "A", by: "B" }], artists: [] }],
		["an account without the day it was made", "user", { username: SECRET, since: "2014-03-12" }],
		["ratings on another scale", "podcasts", [{ showName: "Harbour Stories", rating: 0.8 }]],
	])("doesn't show %s", (_, file, json) => {
		expect(readAs(file, json)).toEqual([false, {}]);
	});

	it("says when it could read only some of the library", () => {
		const json = { tracks: [{ song: "A", by: "B" }], albums: [{ album: "Quiet Streets", artist: "B" }] };
		const [read, { library }] = readAs("library", json);
		expect(read).toBe("partly");
		expect(library!.albums).toHaveLength(1);
		expect(readAs("library", { ...json, tracks: [{ track: "A", artist: "B" }], shows: [] })[0]).toBe(true);
	});

	it.each<[string, PartFile, unknown]>([
		["the answer", "prompts", [{ whatWasAsked: "Rainy day jazz", response: { text: "Here you go" } }]],
		[
			"the device and the language",
			"voice",
			[{ said: "play jazz", device: { value: "iPhone" }, locale: { value: "en-GB" } }],
		],
		["what is said of its results", "prompts", { items: [{ asked: "x", results: [{ text: "Smoky and slow" }] }] }],
	])("doesn't take %s for what was asked", (_, file, json) => {
		expect(readAs(file, json)).toEqual([false, {}]);
	});

	it("tells the user's words from the ones beside them", () => {
		const [, { podcasts }] = readAs("podcasts", {
			interactions: [
				{ showName: "A", comment: "Lovely", replies: [{ author: "The host", text: "Thank you!" }] },
				{
					showName: "B",
					question: { text: "Which one?" },
					options: [{ text: "This" }, { text: "That" }],
					answer: "That",
				},
				{ showName: "C", poll: { options: [{ text: "This" }, { text: "That" }] }, answer: { text: "This" } },
				{ showName: "D", text: "Straight in the record" },
			],
		});
		expect(podcasts!.comments.map((c) => [c.show, c.text])).toEqual([
			["A", "Lovely"],
			["B", "That"],
			["C", "This"],
			["D", "Straight in the record"],
		]);
		const [, { taste }] = readAs("taste", {
			tasteProfile: {
				description: "Slow mornings",
				status: { value: "Active" },
				artists: [{ name: "B", description: "A rock band" }],
			},
		});
		expect(taste!.notes.map((n) => n.text)).toEqual(["Slow mornings"]);
	});

	it("tells a renamed file by its shape, only where nothing else has it", () => {
		const files = accountDataFiles();
		for (const [name, part] of [
			["YourLibrary.json", "library"],
			["Playlist1.json", "playlists"],
			["SearchQueries.json", "searches"],
			["Follow.json", "follow"],
			["Inferences.json", "inferences"],
			["Marquee.json", "marquee"],
			["YourSoundCapsule.json", "capsule"],
			["Wrapped2024.json", "wrapped"],
		] as const)
			expect(partFileByShape(files[name]), name).toBe(part);
		for (const name of ["Userdata.json", "Prompts.json", "TasteProfile.json", ...Object.keys(PRIVATE_FILES)])
			expect(partFileByShape(files[name]), name).toBeNull();
		for (const json of [null, 5, "x", [], {}, [[]], [null, 3]]) expect(partFileByShape(json)).toBeNull();
	});
});

describe("whatever a file holds", () => {
	const FILES: PartFile[] = [
		"library",
		"playlists",
		"searches",
		"follow",
		"user",
		"inferences",
		"marquee",
		"capsule",
		"wrapped",
		"taste",
		"prompts",
		"voice",
		"podcasts",
	];
	/** Every key and value of the fake export, to make up shapes that are nearly right. */
	const keys = new Set(["__proto__", "constructor", "toString", "length", "0", ""]);
	const values: unknown[] = [
		null,
		true,
		0,
		-1,
		1e308,
		2024,
		"",
		" ",
		"\ud83d",
		"é".repeat(5_000),
		"😀".repeat(200),
		"x".repeat(299) + " y",
	];
	(function collect(v: unknown) {
		if (v !== null && typeof v === "object") {
			if (!Array.isArray(v)) for (const k of Object.keys(v)) keys.add(k);
			Object.values(v).forEach(collect);
		} else values.push(v);
	})(accountDataFiles());
	const allKeys = [...keys];

	it("is read without a crash, within the limits, and comes out as storage takes it", () => {
		const rng = mulberry32(20_241);
		const pick = <T>(from: readonly T[]): T => from[Math.floor(rng() * from.length)];
		const make = (depth: number): unknown => {
			const r = rng();
			if (depth <= 0 || r < 0.35) return pick(values);
			const size = Math.floor(rng() * 6);
			if (r < 0.6) return Array.from({ length: size }, () => make(depth - 1));
			// Through JSON, as in a file: "__proto__" is then a key like any other.
			return JSON.parse(
				`{${Array.from({ length: size }, () => `${JSON.stringify(pick(allKeys))}:${JSON.stringify(make(depth - 1))}`).join()}}`,
			);
		};
		/** A real file with some of it swapped for something else. */
		const bend = (v: unknown): unknown => {
			if (rng() < 0.08) return make(2);
			if (Array.isArray(v)) return v.map(bend);
			if (v === null || typeof v !== "object") return v;
			return Object.fromEntries(Object.entries(v).map(([k, x]) => [rng() < 0.04 ? pick(allKeys) : k, bend(x)]));
		};
		const real = Object.entries(accountDataFiles());
		let kept = 0;
		for (let run = 0; run < 400; run++) {
			const reader = new PartsReader();
			for (const file of FILES) reader.read(file, `x${pick(["", "2024", "20999"])}.json`, make(5), run % 3);
			for (const [name, json] of real) {
				const file = partFile(name);
				if (file && rng() < 0.4) reader.read(file, name, bend(json), run % 3);
			}
			const parts = reader.finish();
			expect(sanitizeParts(structuredClone(parts))).toEqual(parts);
			kept += Object.keys(parts).length;
		}
		expect(kept).toBeGreaterThan(1_000);
		expect(Object.prototype).toEqual({});
	});

	it("stops at the limits", () => {
		const n = 60_000;
		const parts = read({
			"YourLibrary.json": { tracks: Array.from({ length: n }, (_, i) => ({ track: `Song ${i}`, artist: "A" })) },
			"SearchQueries.json": Array.from({ length: n }, (_, i) => ({
				searchQuery: `q${i}`,
				searchTime: Date.UTC(2024, 0, 1) + i * 60_000,
			})),
			"Playlist1.json": {
				playlists: [
					{ name: "Long", items: Array.from({ length: n }, (_, i) => ({ track: { trackName: `Song ${i}` } })) },
				],
			},
		});
		expect(parts.library!.songs).toHaveLength(CAPS.items);
		// The oldest searches go.
		expect(parts.searches!.searches).toHaveLength(CAPS.searches);
		expect(parts.searches!.searches[0].query).toBe(`q${n - 1}`);
		// What there's no room for still counts.
		expect(parts.playlists!.lists[0].songs).toHaveLength(CAPS.items);
		expect(parts.playlists!.lists[0].others).toBe(n - CAPS.items);
	});

	it("doesn't get lost in a file nested without end", () => {
		const deep: unknown = JSON.parse("[".repeat(200_000) + "]".repeat(200_000));
		const wide: unknown = JSON.parse('{"a":'.repeat(50_000) + "1" + "}".repeat(50_000));
		for (const file of FILES)
			for (const json of [deep, wide]) expect(() => new PartsReader().read(file, "x.json", json)).not.toThrow();
		expect(hasContent(wide)).toBe(false);
	});
});
