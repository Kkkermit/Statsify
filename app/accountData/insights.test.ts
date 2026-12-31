import { afterEach, describe, expect, it, vi } from "vitest";
import { emptyDataset, FLAG, type Dataset, type SourceKind } from "../history/dataset";
import { DatasetBuilder } from "../history/datasetBuilder";
import {
	artistNotes,
	audienceGroups,
	coverageOf,
	madeAt,
	nameFinder,
	notPlayed,
	playlistInsights,
	recapNames,
	searchInsights,
	searchTerms,
	withName,
	yearInHistory,
} from "./insights";
import type { LibraryPart, PastSearch, RecapEntry, SavedSong, Wrapped } from "./types";

const NOW = new Date(2026, 5, 15, 12).getTime();
const DAY = 86_400_000;
const link = (id: string, kind = "track") => `spotify:${kind}:${id.padEnd(22, "0")}`;

type Play = [ts: number, track: string, artist: string, uri?: string | null, ms?: number];
function history(plays: Play[], kind: SourceKind = "extended"): Dataset {
	const b = new DatasetBuilder(emptyDataset("me"));
	for (const [ts, track, artist, uri = null, ms = 200_000] of plays)
		b.add({ ts, ms, track, artist, album: "Tides", uri, flags: 0, platform: null, country: null });
	const ds = b.finish();
	return { ...ds, sources: [{ kind, label: "test", plays: plays.length, importedAt: NOW }] };
}

const song = (name: string, artist = "Mara Vale", uri: string | null = null): SavedSong => ({
	name,
	artist,
	album: null,
	uri,
});
const library = (part: Partial<LibraryPart>): LibraryPart => ({
	songs: [],
	albums: [],
	artists: [],
	shows: [],
	episodes: [],
	hiddenSongs: [],
	hiddenArtists: [],
	...part,
});
const list = (name: string, songs: number[], over = {}) => ({
	name,
	changedAt: null,
	followers: 0,
	songs,
	others: 0,
	...over,
});
const search = (query: string, at = NOW, opened: string[] = []): PastSearch => ({ at, query, opened });
const entry = (over: Partial<RecapEntry>): RecapEntry => ({
	name: null,
	artist: null,
	uri: null,
	streams: null,
	ms: null,
	...over,
});
const names = (rows: { song: SavedSong }[]) => rows.map((r) => r.song.name);

describe("what the history can answer for", () => {
	it("is everything once the extended history is in, a year with Account data, and nothing from saved plays alone", () => {
		const play: Play[] = [
			[NOW - 400 * DAY, "Harbour", "Mara Vale"],
			[NOW - DAY, "Harbour", "Mara Vale"],
		];
		const from = NOW - 400 * DAY;
		expect(coverageOf(history(play), NOW)).toEqual({ from, to: null, full: true, gap: false });
		expect(coverageOf(history(play, "account"), NOW)).toEqual({ from, to: null, full: false, gap: false });
		expect(coverageOf(history(play, "api"), NOW)).toBeNull();
		expect(coverageOf(emptyDataset("me"), NOW)).toBeNull();
		expect(coverageOf(null, NOW)).toBeNull();
	});

	it("is the imported plays: before and after them there are only those Statsify saw", () => {
		const ds = history([700, 400, 90, 1].map((days) => [NOW - days * DAY, "Harbour", "Mara Vale"]));
		ds.flags[0] = ds.flags[3] = FLAG.estimated;
		expect(coverageOf(ds, NOW)).toEqual({ from: NOW - 400 * DAY, to: NOW - 90 * DAY, full: true, gap: false });
		ds.flags.fill(FLAG.estimated);
		expect(coverageOf(ds, NOW)).toBeNull();
	});

	it("lacks the months between an extended history and the year of Account data that came later", () => {
		const played = (...days: number[]) => {
			const ds = history(days.map((d) => [NOW - d * DAY, "Harbour", "Mara Vale"]));
			// The first two are from the extended history, which knows the device.
			ds.platform.fill(0, 0, 2);
			return coverageOf(ds, NOW)!.gap;
		};
		expect(played(1500, 700, 360, 1)).toBe(true);
		expect(played(1500, 370, 360, 1)).toBe(false);
		expect(played(1500, 1)).toBe(false);
	});
});

describe("saved but not played", () => {
	const ds = history([
		[NOW - 500 * DAY, "Harbour", "Mara Vale", link("harbour")],
		[NOW - 400 * DAY, "Undertow", "Mara Vale", link("undertow")],
		[NOW - 2 * DAY, "Ember", "Mara Vale", link("ember")],
		[NOW - DAY, "Skipped", "Mara Vale", link("skipped"), 4_000],
	]);

	it("finds the songs the history never saw, by link, then by name and artist", () => {
		const rows = notPlayed(
			ds,
			{
				library: library({
					songs: [
						song("Never", "Mara Vale", link("never")),
						song("Renamed since", "Mara Vale", link("ember")),
						song(" EMBER ", "mara vale", link("ember-single")),
						song("Ember", "Someone Else", link("other")),
						song("Skipped", "Mara Vale", link("skipped")),
						song("No link"),
					],
				}),
			},
			NOW,
		);
		expect(names(rows.never)).toEqual(["Never", "Ember", "No link"]);
		expect(rows.lapsed).toEqual([]);
	});

	it("tells songs not played for a year, the longest ago first, with when that was", () => {
		const rows = notPlayed(
			ds,
			{ library: library({ songs: [song("Undertow"), song("Harbour"), song("Ember")] }) },
			NOW,
		);
		expect(rows.lapsed.map((r) => [r.song.name, r.lastTs])).toEqual([
			["Harbour", NOW - 500 * DAY],
			["Undertow", NOW - 400 * DAY],
		]);
		expect(ds.tracks[rows.lapsed[0].track ?? -1].n).toBe("Harbour");
		expect(rows.saved).toBe(3);
	});

	it.each([
		["Ember - 2011 Remaster", "Mara Vale"],
		["Ember (Remastered 2009)", "Mara Vale"],
		["Ember (feat. Isla Moss)", "Mara Vale"],
		["Ember [ft. Isla Moss] - Remastered", "Mára Vale"],
	])("knows %s by %s for the song that was played", (name, artist) => {
		const saved = { library: library({ songs: [song(name, artist, link("another-release"))] }) };
		expect(notPlayed(ds, saved, NOW).never).toEqual([]);
	});

	it("knows a played song by a title spelt with other quotes", () => {
		const played = history([[NOW - DAY, "Don’t Look Down", "Mara Vale", link("one")]]);
		const saved = { library: library({ songs: [song("Don't look down", "Mara Vale", link("two"))] }) };
		expect(notPlayed(played, saved, NOW).never).toEqual([]);
	});

	it("tells recordings that are different songs apart: live, acoustic, a remix", () => {
		const songs = ["Ember - Live at the Harbour", "Ember (Acoustic)", "Ember - Isla Moss Remix"].map((n) => song(n));
		expect(notPlayed(ds, { library: library({ songs }) }, NOW).never).toHaveLength(3);
	});

	it("knows a song played by the link of any release it was saved from", () => {
		const songs = [song("New name", "Mara Vale", link("new")), song("New name", "Mara Vale", link("ember"))];
		expect(notPlayed(ds, { library: library({ songs }) }, NOW)).toEqual({ never: [], lapsed: [], saved: 1 });
	});

	it("counts a playlist once for a song it has from two releases", () => {
		const songs = [song("Twin", "A", link("single")), song("Twin", "A", link("album")), song("Other", "A", link("o"))];
		const lists = [list("Mix", [0, 1, 2]), list("Late", [1])];
		expect(notPlayed(ds, { playlists: { songs, lists } }, NOW).never.map((s) => [s.song.name, s.lists])).toEqual([
			["Twin", 2],
			["Other", 1],
		]);
		expect(playlistInsights({ songs, lists }, 5).shared).toEqual([{ song: songs[0], lists: 2 }]);
	});

	it("puts a song saved in the most places first, once however often it's saved, and leaves hidden ones out", () => {
		const songs = [
			song("One list", "A", link("a")),
			song("Three", "A", link("b")),
			song("Hidden", "A", link("c")),
			song("By a hidden artist", "Zed"),
		];
		const rows = notPlayed(
			ds,
			{
				library: library({
					songs: [song("Liked", "A", link("d")), song("three", "a", link("b-single"))],
					hiddenSongs: [song("Hidden", "A", link("c"))],
					hiddenArtists: [{ name: "zed", by: null, uri: null }],
				}),
				playlists: { songs, lists: [list("Mix", [0, 1, 2, 3, 1]), list("Late", [1])] },
			},
			NOW,
		);
		expect(rows.never.map((r) => [r.song.name, r.liked, r.lists])).toEqual([
			["three", true, 2],
			["Liked", true, 0],
			["One list", false, 1],
		]);
	});
});

describe("playlists", () => {
	const songs = [song("Everywhere"), song("Twice"), song("Once"), song("Repeated in one")];
	const part = {
		songs,
		lists: [
			list("New", [0, 1, 3, 3], { changedAt: NOW - DAY }),
			list("Old", [0], { changedAt: NOW - 900 * DAY, others: 9 }),
			list("Undated", [0, 1, 2]),
			list("Empty", [], { changedAt: NOW - 1000 * DAY }),
		],
	};

	it("says which songs are in the most, which haven't changed for longest and which are biggest", () => {
		const out = playlistInsights(part, 3);
		expect(out.shared.map((s) => [s.song.name, s.lists])).toEqual([
			["Everywhere", 3],
			["Twice", 2],
		]);
		expect(out.untouched.map((l) => l.name)).toEqual(["Empty", "Old", "New"]);
		// Episodes and local files count too.
		expect(out.biggest.map((l) => l.name)).toEqual(["Old", "New", "Undated"]);
	});
});

describe("searches", () => {
	it("groups a search however it was typed, shown as the last time, and leaves single letters out of the list", () => {
		const terms = searchTerms(
			[
				search("Beyoncé"),
				search("b"),
				search("the  beatles"),
				search(" beyonce "),
				search("BEYONCE"),
				search("Abba"),
				search("The Beatles"),
			],
			2,
		);
		expect(terms).toEqual([
			{ text: "Beyoncé", count: 3 },
			{ text: "the beatles", count: 2 },
		]);
	});

	it("counts what was typed on the way to a search only if it led somewhere", () => {
		const typed = (s: number, query: string, opened?: string[]) => search(query, NOW + s * 1_000, opened);
		const searches = [
			typed(300, "abba"),
			typed(200, "ab"),
			typed(12, "abba gold"),
			typed(9, "abba", [link("x")]),
			typed(5, "ab"),
			typed(0, "a"),
		];
		expect(searchTerms(searches, 5)).toEqual([
			{ text: "abba", count: 2 },
			// A minute and a half went by: it was looked at.
			{ text: "ab", count: 1 },
			{ text: "abba gold", count: 1 },
		]);
		expect(searchInsights({ searches }, 5)!.total).toBe(4);
	});

	it("counts them all, when in the day by the local clock, and how many led to something", () => {
		const at = (h: number) => new Date(2026, 6, 1, h, 30).getTime();
		const out = searchInsights(
			{
				searches: [
					search("a", at(23), [link("x")]),
					search("bb", at(9)),
					search("cc", at(9)),
					search("dd", at(0), [link("y")]),
				],
			},
			5,
		)!;
		expect(out.total).toBe(4);
		expect(out.opened).toBe(0.5);
		expect(out.since).toBe(at(0));
		expect([out.hours[0], out.hours[9], out.hours[23]]).toEqual([1, 2, 1]);
		expect(out.hours.reduce((a, b) => a + b)).toBe(4);
		expect(out.perDay).toBeCloseTo(4 / 7);
		const fortnight = [search("aa", NOW - 14 * DAY), ...Array.from({ length: 27 }, () => search("bb", NOW))];
		expect(searchInsights({ searches: fortnight }, 5)!.perDay).toBeCloseTo(2);
		expect(searchInsights({ searches: [] }, 5)).toBeNull();
	});
});

describe("Spotify's recaps next to the history", () => {
	it("adds up the calendar year in local time, and says when the history starts after January", () => {
		const eve = new Date(2025, 11, 31, 23, 58).getTime();
		const ds = history([
			[new Date(2025, 2, 3).getTime(), "Harbour", "Mara Vale", null, 100_000],
			[eve, "Harbour", "Mara Vale", null, 200_000],
			[eve + 5 * 60_000, "Harbour", "Mara Vale", null, 300_000],
		]);
		expect(yearInHistory(ds, 2025)).toEqual({ ms: 300_000, from: new Date(2025, 2, 3).getTime() });
		expect(yearInHistory(ds, 2026)).toEqual({ ms: 300_000, from: null });
		expect(yearInHistory(ds, 2024)).toBeNull();
		expect(yearInHistory(null, 2025)).toBeNull();
		// Too little of the year to put beside Spotify's figure for all of it.
		expect(yearInHistory(history([[eve, "Harbour", "Mara Vale"]]), 2025)).toBeNull();
	});

	it("names what comes as a link alone from the history, the library, or another recap", () => {
		const ds = history([[NOW, "Harbour", "Mara Vale", link("harbour")]]);
		const wrapped = {
			year: 2025,
			topSongs: [entry({ uri: link("harbour") }), entry({ uri: link("saved") }), entry({ uri: link("unknown") })],
			topArtists: [entry({ uri: link("mara", "artist") }), entry({ uri: link("isla", "artist") })],
			topAlbums: [entry({ uri: link("tides", "album") })],
			more: { artists: [], race: [{ uri: link("race", "artist"), ranks: [1] }] },
		} as unknown as Wrapped;
		const known = recapNames(ds, {
			recaps: {
				wrapped: [wrapped],
				months: [
					{
						month: "2026-05",
						streams: 1,
						ms: 1,
						topSongs: [],
						topArtists: [entry({ uri: link("isla", "artist"), name: "Isla Moss" })],
						topGenres: [],
					},
				],
				weeks: [],
				moments: [],
			},
			library: library({
				songs: [song("Saved", "Someone", link("saved"))],
				albums: [{ name: "Tides", by: "Mara Vale", uri: link("tides", "album") }],
				artists: [
					{ name: "Mara Vale", by: null, uri: link("mara", "artist") },
					{ name: "Noor Quinn", by: null, uri: link("race", "artist") },
				],
			}),
		});
		expect(wrapped.topSongs.map((e) => withName(e, known)).map((e) => [e.name, e.artist])).toEqual([
			["Harbour", "Mara Vale"],
			["Saved", "Someone"],
			[null, null],
		]);
		expect(wrapped.topArtists.map((e) => withName(e, known).name)).toEqual(["Mara Vale", "Isla Moss"]);
		expect(withName(wrapped.topAlbums[0], known)).toMatchObject({ name: "Tides", artist: "Mara Vale" });
		expect(known.get(link("race", "artist"))?.name).toBe("Noor Quinn");
	});
});

describe("what Sound Capsule gives a name alone for", () => {
	it("is the one played in that week, or else ever, and of two with one name the one played the longest", () => {
		const week = { from: NOW - 7 * DAY, to: NOW };
		const ds = history([
			[NOW - 60 * DAY, "Harbour", "Isla Moss", link("isla"), 900_000],
			[NOW - 60 * DAY, "Tern", "Noor Quinn", link("tern")],
			[NOW - 2 * DAY, "Harbour", "Mara Vale", link("mara"), 200_000],
			[NOW - DAY, "Harbour", "Someone", link("some"), 100_000],
		]);
		const find = nameFinder(ds);
		expect(find("HARBOUR", ["artist", "track"], week)).toMatchObject({ uri: link("mara"), artist: "Mara Vale" });
		expect(find("Harbour", ["track"], {})).toMatchObject({ uri: link("isla") });
		expect(find("Tern", ["track"], week)).toMatchObject({ uri: link("tern") });
		expect(find("Harbour", ["track"], week, "someone")).toMatchObject({ uri: link("some") });
		expect(find("Harbour", ["track"], week, "Nobody")).toBeNull();
		expect(find("Tides", ["album"], week)?.name).toBe("Tides");
		expect(find("Long drives", [], week)).toBeNull();
		expect(nameFinder(null)("Tern", ["track"], week)).toBeNull();
	});
});

describe("when an export was made", () => {
	const monday = NOW - 10 * DAY;
	const lastPlay = (at: number) => history([[at, "Tern", "Noor Quinn"]]);

	it("is about its last play or search, however late it was imported", () => {
		expect(madeAt(NOW, monday, lastPlay(monday + 2 * DAY))).toBe(monday + 3 * DAY);
		const searches = { searches: [search("aa", monday + 3 * DAY)] };
		expect(madeAt(NOW, monday, lastPlay(monday + 2 * DAY), searches)).toBe(monday + 4 * DAY);
		expect(madeAt(monday + 2 * DAY, monday, lastPlay(monday + 2 * DAY))).toBe(monday + 2 * DAY);
	});

	it("is when it was imported if nothing else in it is as recent as its recaps", () => {
		expect(madeAt(NOW, monday, null)).toBe(NOW);
		expect(madeAt(NOW, monday, lastPlay(monday - DAY))).toBe(NOW);
	});
});

describe("in the listener's own time zone", () => {
	afterEach(() => vi.unstubAllEnvs());

	// One instant: still 31 December in Los Angeles, already 1 January in Auckland.
	const instant = Date.UTC(2026, 0, 1, 3, 30);
	it.each([
		["America/Los_Angeles", 19, 200_001, undefined],
		["Pacific/Auckland", 16, 1, 200_000],
	])("%s: hours of the day and years are the local ones", (zone, hour, ms2025, ms2026) => {
		vi.stubEnv("TZ", zone);
		expect(searchInsights({ searches: [search("aa", instant)] }, 5)?.hours.indexOf(1)).toBe(hour);
		const ds = history([
			[Date.UTC(2025, 2, 1), "Harbour", "Mara Vale", null, 1],
			[instant, "Harbour", "Mara Vale"],
		]);
		expect(yearInHistory(ds, 2025)?.ms).toBe(ms2025);
		expect(yearInHistory(ds, 2026)?.ms).toBe(ms2026);
	});
});

describe("how Spotify sorts listeners", () => {
	const taste = {
		notes: [],
		audiences: [
			{ artist: "Zed", group: "Light Listeners" },
			{ artist: "Isla Moss", group: "Super Listeners" },
			{ artist: "Ana", group: "Night Owls" },
			{ artist: "Bo", group: "Light listeners" },
			{ artist: "Mara Vale", group: "Previously Active Listeners" },
		],
	};

	it("groups the artists, the closest listeners first, and keeps a group it doesn't know under Spotify's name", () => {
		expect(audienceGroups(taste, null).map((g) => [g.id ?? g.name, g.artists])).toEqual([
			["super", ["Isla Moss"]],
			["light", ["Bo", "Zed"]],
			["previous", ["Mara Vale"]],
			["Night Owls", ["Ana"]],
		]);
	});

	it("puts the artists played the longest first in each group, then the rest by name", () => {
		const audiences = ["Ana", "Isla Moss", "Bo", "Zed"].map((artist) => ({ artist, group: "Super Listeners" }));
		const ds = history([
			[NOW, "Harbour", "Zed", null, 400_000],
			[NOW - DAY, "Tern", "Isla Moss", null, 100_000],
		]);
		expect(audienceGroups({ notes: [], audiences }, ds)[0].artists).toEqual(["Zed", "Isla Moss", "Ana", "Bo"]);
	});

	it("knows one artist's group, and each search that was for them once", () => {
		const uri = link("isla", "artist");
		const searches = {
			searches: [search("isla moss"), search("isl", NOW, [uri]), search("Isla Moss", NOW, [uri]), search("moss")],
		};
		expect(artistNotes({ taste, searches }, { name: "Isla Moss", uri })).toEqual({ group: "super", searches: 3 });
		expect(artistNotes({ taste }, { name: "Nobody", uri: link("nobody", "artist") })).toEqual({
			group: null,
			searches: 0,
		});
		expect(artistNotes({ taste }, { name: "Ana", uri: link("ana", "artist") }).group).toBeNull();
	});
});

describe("on a large account", () => {
	it("works out 50,000 saved songs and 50,000 searches against 300,000 plays in well under a second", () => {
		const songs = Array.from({ length: 50_000 }, (_, i) =>
			song(`Song ${i}`, `Artist ${i % 4_000}`, link(String(i).padStart(22, "s"))),
		);
		const tracks = songs.slice(0, 30_000).map((s, i) => ({ n: s.name, a: i % 4_000, al: 0, u: s.uri }));
		const plays = 300_000;
		const ds: Dataset = {
			...history([[NOW, "x", "x"]]),
			tracks,
			artists: Array.from({ length: 4_000 }, (_, i) => `Artist ${i}`),
			ts: Float64Array.from({ length: plays }, (_, i) => NOW - (plays - i) * 600_000),
			ms: new Uint32Array(plays).fill(200_000),
			track: Uint32Array.from({ length: plays }, (_, i) => (i * 7) % tracks.length),
		};
		const searches = Array.from({ length: 50_000 }, (_, i) => search(`Artist ${i % 900}`, NOW - i * 60_000));
		const started = performance.now();
		const rows = notPlayed(ds, { library: library({ songs }) }, NOW);
		const found = searchInsights({ searches }, 10)!;
		const took = performance.now() - started;
		expect(rows.never).toHaveLength(20_000);
		expect(found.terms).toHaveLength(10);
		expect(took).toBeLessThan(1_000);
	});
});
