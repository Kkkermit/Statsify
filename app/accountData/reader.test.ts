import { describe, expect, it, vi } from "vitest";
import { accountDataFiles, exportSong, newerAccountDataFiles, SECRET } from "../../e2e/fake-export";
import { mulberry32 } from "../spotify/demo/data";
import { hasContent, partFile, type PartFile } from "./files";
import { CAPS, sanitizeParts } from "./parts";
import { PartsReader, settledSearches } from "./reader";
import type { Parts } from "./types";

/** The parts in one or more exports, each its files by name. */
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
		expect(parts.interests).toEqual({
			interests: ["1P_Custom_Coffee_Drinkers_UK", "3P_Commuters_US_21Aug2023", "Concert goers"],
			codes: 1,
		});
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

describe("an export of late 2026", () => {
	const files = newerAccountDataFiles();
	const parts = read(files);

	it("is read whole, by files of other names too", () => {
		for (const [name, json] of Object.entries(files)) {
			const part = partFile(name);
			if (part) expect(new PartsReader().read(part, name, json, 0), name).toBe(true);
		}
		expect(parts.profile!.joinedAt).toBe(Date.UTC(2014, 2, 12, 12));
		// 1970 is Spotify's "no time".
		expect(parts.requests!.requests).toEqual([{ kind: "prompt", text: "Slow songs for a long train ride", at: null }]);
		expect(parts.interests!.interests).toHaveLength(6);
		expect(parts.interests!.codes).toBe(2);
		expect(JSON.stringify(parts)).not.toContain(SECRET);
	});

	it("joins a playlist that goes on in the next file", () => {
		expect(parts.playlists!.lists.map((p) => [p.name, p.songs.length])).toEqual([
			["Quiet corner", 3],
			["Long drives", 35],
		]);
		expect(parts.playlists!.songs).toHaveLength(35);
	});

	it("reads Sound Capsule's weeks, whose plays Spotify doesn't count, and its months from the highlights", () => {
		const { weeks, months, moments } = parts.recaps!;
		expect(weeks.map((w) => [w.week, w.ms, w.streams, w.topSongs.length])).toEqual([
			["2026-12-14", 90_000_000, null, 8],
			["2026-12-07", 81_000_000, null, 8],
			["2026-11-30", 72_000_000, null, 8],
		]);
		expect(months.map((m) => [m.month, m.ms, m.topSongs.length])).toEqual([["2026-11", 390_000_000, 10]]);
		expect(moments.map((m) => [m.day, m.kind, m.value, m.about.length])).toEqual([
			["2026-12-13", "time", null, 2],
			["2026-12-13", "repeat", 19, 1],
			["2026-12-06", "milestone", 108_000_000, 4],
			["2026-12-06", "share", 42, 1],
			["2026-11-29", "early", 3204, 1],
			["2026-11-29", "streak", 7, 1],
			["2026-11-22", "pair", null, 2],
			["2026-11-22", "standout", 5_760_000, 1],
		]);
		expect(moments[0]).toMatchObject({ of: "album", about: [{ name: "Quiet Streets 1", ms: 7_860_000 }, {}] });
		expect(moments.at(-1)).toMatchObject({ usual: 431_500, country: "GB" });
	});

	it("reads Wrapped's links by name where the export has one, and leaves out genres that are only codes", () => {
		const [year] = parts.recaps!.wrapped;
		expect(year).toMatchObject({ year: 2026, songs: 2_310, artists: 912, genres: 118, topGenres: [], topDay: null });
		expect(year.topArtists[0]).toMatchObject({ name: "The Example Band 0", ms: 86_400_000 });
		expect(year.topAlbums.map((a) => a.name)).toEqual([0, 1, 2, 3, 4].map((n) => `Quiet Streets ${n}`));
		expect(year.more).toMatchObject({
			albumsFinished: 34,
			fanShare: 0.004,
			daysListened: 341,
			streak: 96,
			artistsDiscovered: 270,
			age: { age: 34, era: "late 2000s" },
			club: { name: "Night Bus Collective", role: "Scout" },
			moods: { night: 38, chill: 46, party: 18, happy: 29, explicit: 4 },
			tempo: 112,
			stories: [{ day: "2026-06-21", title: "The longest day, soundtracked" }],
		});
		expect(year.more!.artists).toHaveLength(7);
		expect(year.more!.race[1].ranks).toEqual([2, 3, 1, ...Array<null>(9).fill(null)]);
	});

	it.each([
		["weeks apart", ["2026-06-01", "2026-06-08"], false, "weeks"],
		["weeks with others between them", ["2026-06-01", "2026-07-13"], false, "weeks"],
		["one week that starts on the 1st, with highlights", ["2026-06-01"], true, "weeks"],
		["one month, whose 1st is a Monday", ["2026-06-01"], false, "months"],
		["months by their last day", ["2024-07-31", "2024-08-31"], false, "months"],
		["months without a day", ["2024-07", "2024-08"], false, "months"],
	] as const)("tells weeks from months: %s", (_, dates, withHighlights, kind) => {
		const reader = new PartsReader();
		const stats = dates.map((date) => ({ date, secondsPlayed: 60, topTracks: [{ name: "Tern" }] }));
		const { highlights } = files["YourSoundCapsule.json"] as { highlights: unknown[] };
		const json = withHighlights ? { stats, highlights: highlights.slice(0, 1) } : { stats };
		expect(reader.read("capsule", "YourSoundCapsule.json", json, 0)).toBe(true);
		const { weeks, months } = reader.finish().recaps!;
		expect({ weeks: weeks.length, months: months.length }).toEqual({ weeks: 0, months: 0, [kind]: dates.length });
	});

	it("leaves out a recap whose date is none, and still tells the others are weeks", () => {
		const reader = new PartsReader();
		const stats = ["2026-13-45", "2026-06-01", "2026-06-08"].map((date) => ({
			date,
			secondsPlayed: 60,
			topTracks: [{ name: "Tern" }],
		}));
		expect(reader.read("capsule", "YourSoundCapsule.json", { stats }, 0)).toBe(true);
		const { weeks, months } = reader.finish().recaps!;
		expect({ weeks: weeks.map((w) => w.week), months }).toEqual({ weeks: ["2026-06-08", "2026-06-01"], months: [] });
	});

	it("says when only some of Sound Capsule could be read, and keeps that", () => {
		const { stats, highlights } = files["YourSoundCapsule.json"] as { stats: unknown[]; highlights: unknown[] };
		const capsule = (json: unknown) => {
			const reader = new PartsReader();
			return [reader.read("capsule", "YourSoundCapsule.json", json, 0), reader.finish().recaps] as const;
		};
		const unknown = { date: "2026-12-13", highlightType: "SOMETHING_NEW", somethingNewHighlight: { entity: "x" } };
		const [some, kept] = capsule({ stats, highlights: [...highlights, unknown] });
		expect(some).toBe("partly");
		expect(kept!.moments).toHaveLength(8);
		expect(capsule({ stats: [{ date: "2026-12-14", listening: 5 }], highlights })[0]).toBe("partly");
		expect(capsule({ stats: [], highlights: [unknown] })[0]).toBe(false);
		expect(capsule({ stats, highlights: [] })[0]).toBe(true);
		const alone = { firstEntity: "Tern", secondEntity: null };
		const pair = { date: "2026-12-13", highlightType: "UNLIKE_COMBINATION", unlikeCombinationHighlight: alone };
		expect(capsule({ stats, highlights: [pair] })).toMatchObject(["partly", { moments: [] }]);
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

	const readAs = (file: PartFile, json: unknown, name = "x.json") => {
		const reader = new PartsReader();
		return [reader.read(file, name, json), reader.finish()] as const;
	};

	it.each<[string, PartFile, unknown]>([
		[
			"a recap a day, which is neither a week's nor a month's",
			"capsule",
			{
				stats: ["05", "06", "07"].map((day) => ({ date: `2024-08-${day}`, streamCount: 40, secondsPlayed: 9_000 })),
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
	// The fake export's own keys and values, to make up shapes that are nearly right.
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
	})({ ...accountDataFiles(), ...newerAccountDataFiles() });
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
		expect(parts.searches!.searches).toHaveLength(CAPS.searches);
		expect(parts.searches!.searches[0].query).toBe(`q${n - 1}`);
		expect(parts.playlists!.lists[0].songs).toHaveLength(CAPS.items);
		expect(parts.playlists!.lists[0].others).toBe(n - CAPS.items);
	});

	it("stops taking entries once a crafted export has filled a list, however many files follow", () => {
		vi.spyOn(CAPS, "items", "get").mockReturnValue(10);
		vi.spyOn(CAPS, "searchesRead", "get").mockReturnValue(10);
		vi.spyOn(CAPS, "playlists", "get").mockReturnValue(5);
		const reader = new PartsReader();
		for (let file = 0; file < 5; file++) {
			// Each file newer than the one before, and the newest are what is kept.
			const each = (make: (id: string, time: string) => unknown) =>
				Array.from({ length: 10 }, (_, i) => make(`File ${file} no ${i}`, `2024-0${file + 1}-01T10:00:0${i}Z`));
			reader.read(
				"searches",
				"a.json",
				each((id, time) => ({ searchQuery: id, searchTime: time })),
			);
			reader.read(
				"prompts",
				"b.json",
				each((id, time) => ({ prompt: id, timestamp: time })),
			);
			reader.read(
				"taste",
				"c.json",
				each((id, time) => ({ summary: id, timestamp: time })),
			);
			reader.read(
				"podcasts",
				"d.json",
				each((id, time) => ({ show: id, rating: 5, comment: id, timestamp: time })),
			);
			reader.read(
				"playlists",
				"e.json",
				each((id, time) => ({ name: id, items: [], lastModified: time })),
				file,
			);
		}
		const { searches, requests, taste, podcasts, playlists } = reader.finish();
		const first = (all: unknown[]) => all.length > 0 && !/File [1-4]/.test(JSON.stringify(all));
		expect(first(searches!.searches)).toBe(true);
		expect(first(requests!.requests)).toBe(true);
		expect(first(taste!.notes)).toBe(true);
		expect(first(podcasts!.ratings)).toBe(true);
		expect(first(podcasts!.comments)).toBe(true);
		expect(JSON.stringify(playlists!.lists)).not.toMatch(/File [2-4]/);
	});

	it("doesn't get lost in a file nested without end", () => {
		const deep: unknown = JSON.parse("[".repeat(200_000) + "]".repeat(200_000));
		const wide: unknown = JSON.parse('{"a":'.repeat(50_000) + "1" + "}".repeat(50_000));
		for (const file of FILES)
			for (const json of [deep, wide]) expect(() => new PartsReader().read(file, "x.json", json)).not.toThrow();
		expect(hasContent(wide)).toBe(false);
	});
});
