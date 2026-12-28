/**
 * A second, independent set of figures worked out by hand: one small week built through the
 * importer's own DatasetBuilder, at local times, so every expectation below holds in any time
 * zone (run with TZ=... to check), plus clock changes and offsets that aren't whole hours.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { DatasetBuilder, emptyDataset, FLAG, type Dataset, type RawPlay } from "../history/dataset";
import { localDay } from "./calendar";
import { entityDetail, entityRows, findEntity, sortEntities } from "./entities";
import * as H from "./history";
import { resolveWindow, streamSeries, windowTotals } from "./streams";
import { popularityExtremes, recentSummary, trackStats } from "./topLists";
import type { Track } from "../spotify/types";

const S = 1000;
const MIN = 60 * S;

/** Local time on a day of March 2025. */
const at = (day: number, h: number, m: number, s = 0) => new Date(2025, 2, day, h, m, s).getTime();
const midnight = (day: number) => new Date(2025, 2, day).getTime();

type P = Partial<RawPlay> & Pick<RawPlay, "ts" | "ms" | "track" | "artist">;
const play = (p: P): RawPlay => ({ album: "", uri: null, flags: 0, platform: null, country: null, ...p });

function build(plays: RawPlay[]): Dataset {
	const b = new DatasetBuilder(emptyDataset("me"));
	for (const p of plays) expect(b.add(p)).toBe(true);
	return b.finish();
}

/**
 * Monday 3 to Saturday 8 March 2025, no Wednesday:
 * - Mon 08:10-08:20 one session on Android (GB): Alpha 3:20, Beta skipped after 10 s, Gamma 3:00 on shuffle.
 * - Mon 21:00 Alpha 4:00 on Windows (GB).
 * - Tue just after midnight on Windows: Delta 2:00 (GB), Alpha exactly 30 s (ES), Gamma 29.999 s skipped (ES).
 * - Thu 12:00 Epsilon 5:00 from Account data (no device or country).
 * - Fri 12:00 Alpha 3:20 on Android (GB).
 * - Sat 12:00 Alpha 3:20 and 12:05 Beta 3:20 on Android (GB); 18:00 Zeta 3:00 saved by the app (estimated).
 * Gamma (Bob) and Delta (Cy) are on two different albums both called "Greatest Hits".
 */
function week(): Dataset {
	const gb = { platform: "Android", country: "GB" };
	const win = { platform: "Windows", country: "GB" };
	return build([
		play({ ts: at(3, 8, 10), ms: 200 * S, track: "Alpha", artist: "Ann", album: "First LP", ...gb }),
		play({ ts: at(3, 8, 14), ms: 10 * S, track: "Beta", artist: "Ann", album: "First LP", flags: FLAG.skipped, ...gb }),
		play({
			ts: at(3, 8, 20),
			ms: 180 * S,
			track: "Gamma",
			artist: "Bob",
			album: "Greatest Hits",
			flags: FLAG.shuffle,
			...gb,
		}),
		play({ ts: at(3, 21, 0), ms: 240 * S, track: "Alpha", artist: "Ann", album: "First LP", ...win }),
		play({ ts: at(4, 0, 5), ms: 120 * S, track: "Delta", artist: "Cy", album: "Greatest Hits", ...win }),
		play({
			ts: at(4, 0, 9),
			ms: 30 * S,
			track: "Alpha",
			artist: "Ann",
			album: "First LP",
			platform: "Windows",
			country: "ES",
		}),
		play({
			ts: at(4, 0, 12),
			ms: 29_999,
			track: "Gamma",
			artist: "Bob",
			album: "Greatest Hits",
			flags: FLAG.skipped,
			platform: "Windows",
			country: "ES",
		}),
		play({ ts: at(6, 12, 0), ms: 300 * S, track: "Epsilon", artist: "Dee", album: "Solo" }),
		play({ ts: at(7, 12, 0), ms: 200 * S, track: "Alpha", artist: "Ann", album: "First LP", ...gb }),
		play({ ts: at(8, 12, 0), ms: 200 * S, track: "Alpha", artist: "Ann", album: "First LP", ...gb }),
		play({ ts: at(8, 12, 5), ms: 200 * S, track: "Beta", artist: "Ann", album: "First LP", ...gb }),
		play({ ts: at(8, 18, 0), ms: 180 * S, track: "Zeta", artist: "Eve", album: "Recent", flags: FLAG.estimated }),
	]);
}

const TOTAL = 1_889_999;
const row = <T extends object>(list: T[], pick: (t: T) => unknown[]) => list.map(pick);

describe("a hand-made week, worked out by hand", () => {
	it("adds up the summary", () => {
		const s = H.summary(week(), {}, at(9, 10, 0));
		expect(s).toMatchObject({
			totalMs: TOTAL,
			plays: 12,
			streams: 10,
			uniqueTracks: 6,
			uniqueArtists: 5,
			// Bob's and Cy's "Greatest Hits" are two albums.
			uniqueAlbums: 5,
			activeDays: 5,
			avgMsPerActiveDay: TOTAL / 5,
			firstTs: at(3, 8, 10),
			lastTs: at(8, 18, 0),
			// 2 skips among the 10 plays that say (not Account data, not saved by the app).
			skipRate: 0.2,
			estimatedShare: 1 / 12,
			longestStreak: { days: 3, start: midnight(6), end: midnight(8) },
			currentStreak: 3,
		});
		// The streak ends once a whole day passes without listening.
		expect(H.summary(week(), {}, at(9, 23, 59)).currentStreak).toBe(3);
		expect(H.summary(week(), {}, at(10, 0, 0)).currentStreak).toBe(0);
	});

	it("sums only the plays in a range", () => {
		const s = H.summary(week(), { from: midnight(4), to: midnight(7) });
		expect(s).toMatchObject({
			plays: 4,
			streams: 3,
			totalMs: 479_999,
			uniqueTracks: 4,
			uniqueArtists: 4,
			uniqueAlbums: 4,
			activeDays: 2,
		});
		expect(s.longestStreak.days).toBe(1);
	});

	it("files each play under the local weekday and hour it ended, streams apart from time", () => {
		const h = H.heatmapDetail(week());
		const cells: [number, number, number, number][] = [];
		h.ms.forEach((r, d) => r.forEach((ms, hr) => ms && cells.push([d, hr, ms, h.plays[d][hr]])));
		expect(cells).toEqual([
			[0, 8, 390_000, 2],
			[0, 21, 240_000, 1],
			[1, 0, 179_999, 2],
			[3, 12, 300_000, 1],
			[4, 12, 200_000, 1],
			[5, 12, 400_000, 2],
			[5, 18, 180_000, 1],
		]);
		expect(h.weekdayCount).toEqual([1, 1, 1, 1, 1, 1, 0]);
		expect(H.hourly(week()).reduce((a, b) => a + b, 0)).toBe(TOTAL);
		expect(H.weekdays(week())).toEqual([630_000, 179_999, 0, 300_000, 200_000, 580_000, 0]);
	});

	it("lays out the calendar day by day, a quiet Wednesday as zero", () => {
		const c = H.calendarDays(week());
		expect(c?.firstDay).toBe(localDay(at(3, 12, 0)));
		expect([...(c?.ms ?? [])]).toEqual([630_000, 179_999, 0, 300_000, 200_000, 580_000]);
		expect([...(c?.plays ?? [])]).toEqual([3, 2, 0, 1, 1, 3]);
		// "From Monday on", seen on Wednesday 12 March: runs to that day.
		const open = H.calendarDays(week(), { from: midnight(3) }, at(12, 9, 0));
		expect(open?.ms.length).toBe(10);
	});

	it("finds the records and the sessions", () => {
		const r = H.records(week());
		expect(r.biggestDay).toEqual({ date: midnight(3), ms: 630_000 });
		// Sessions: Mon morning, Mon night, Tue after midnight, Thu, Fri, Sat noon, Sat evening.
		expect(r.sessions).toBe(7);
		expect(r.avgSessionMs).toBeCloseTo(TOTAL / 7, 6);
		// Saturday noon: Alpha started at 11:56:40, Beta ended at 12:05 (Monday morning's is 390,000).
		expect(r.longestSession).toEqual({ start: at(8, 11, 56, 40), end: at(8, 12, 5), ms: 400_000, plays: 2 });
		expect(r.obsession).toEqual({ track: 0, name: "Alpha", artist: "Ann", date: midnight(3), plays: 2 });
	});

	it("ranks songs and artists by time and by streams", () => {
		const ds = week();
		expect(row(H.topTracks(ds, {}, "ms"), (t) => [t.name, t.ms, t.plays])).toEqual([
			["Alpha", 870_000, 5],
			["Epsilon", 300_000, 1],
			["Beta", 210_000, 1],
			["Gamma", 209_999, 1],
			["Zeta", 180_000, 1],
			["Delta", 120_000, 1],
		]);
		expect(H.topTracks(ds, {}, "plays").map((t) => t.name)).toEqual([
			"Alpha",
			"Epsilon",
			"Beta",
			"Gamma",
			"Zeta",
			"Delta",
		]);
		expect(row(H.topArtists(ds, {}, "ms"), (a) => [a.name, a.ms, a.plays, a.tracks])).toEqual([
			["Ann", 1_080_000, 6, 2],
			["Dee", 300_000, 1, 1],
			["Bob", 209_999, 1, 1],
			["Eve", 180_000, 1, 1],
			["Cy", 120_000, 1, 1],
		]);
	});

	it("lists songs streamed once, latest first, and artists heard once", () => {
		const ds = week();
		expect(H.leastPlayed(ds).map((t) => t.name)).toEqual(["Zeta", "Beta", "Epsilon", "Gamma", "Delta"]);
		expect(H.oneHitArtistsCount(ds)).toBe(4);
		// Monday alone: Beta was only skipped, so it wasn't played once.
		expect(H.leastPlayed(ds, { from: midnight(3), to: midnight(4) }).map((t) => t.name)).toEqual(["Gamma"]);
	});

	it("splits devices and countries by time, counting streams", () => {
		const ds = week();
		expect(H.platforms(ds)).toEqual([
			{ name: "Android", ms: 990_000, plays: 5 },
			{ name: "Windows", ms: 419_999, plays: 3 },
		]);
		expect(H.countries(ds)).toEqual([
			{ name: "GB", ms: 1_350_000, plays: 7 },
			{ name: "ES", ms: 59_999, plays: 1 },
		]);
	});

	it("rates skips from the plays that say", () => {
		expect(H.mostSkipped(week(), {}, 2).map((r) => [r.name, r.plays, r.skips, r.rate])).toEqual([
			["Beta", 2, 1, 0.5],
			["Gamma", 2, 1, 0.5],
		]);
	});

	it("counts discoveries, and fills series with quiet buckets", () => {
		const ds = week();
		expect(H.discovery(ds)).toEqual([{ t: new Date(2025, 2, 1).getTime(), newArtists: 5, newTracks: 6 }]);
		// Nothing new after the first Monday.
		expect(H.discovery(ds, { from: midnight(5) })).toEqual([
			{ t: new Date(2025, 2, 1).getTime(), newArtists: 2, newTracks: 2 },
		]);
		expect(H.timeSeries(ds, {}, "day").map((p) => [p.t, p.ms, p.plays])).toEqual([
			[midnight(3), 630_000, 3],
			[midnight(4), 179_999, 2],
			[midnight(5), 0, 0],
			[midnight(6), 300_000, 1],
			[midnight(7), 200_000, 1],
			[midnight(8), 580_000, 3],
		]);
		expect(H.timeSeries(ds, {}, "week")).toEqual([{ t: midnight(3), ms: TOTAL, plays: 10 }]);
	});

	it("opens a song's and an album's details with the right figures", () => {
		const ds = week();
		const alpha = findEntity(ds, "track", "alpha", "ANN");
		expect(alpha).not.toBeNull();
		const d = entityDetail(ds, alpha!);
		expect(d?.all).toMatchObject({
			streams: 5,
			plays: 5,
			ms: 870_000,
			skips: 0,
			firstTs: at(3, 8, 10),
			lastTs: at(8, 12, 0),
		});
		expect(d?.rank).toEqual({ streams: 1, ms: 1, of: 6 });
		expect(d?.days).toBe(4);
		expect(d?.bestDay).toEqual({ t: midnight(3), streams: 2, ms: 440_000 });
		expect(d?.recent.map((p) => p.ts)).toEqual([at(8, 12, 0), at(7, 12, 0), at(4, 0, 9), at(3, 21, 0), at(3, 8, 10)]);
		expect(d?.skipRate).toBe(0);

		const albums = entityRows(ds, "album");
		expect(sortEntities(albums, "streams").map((a) => [a.name, a.artist, a.streams, a.plays, a.ms])).toEqual([
			["First LP", "Ann", 6, 7, 1_080_000],
			["Solo", "Dee", 1, 1, 300_000],
			["Greatest Hits", "Bob", 1, 2, 209_999],
			["Recent", "Eve", 1, 1, 180_000],
			["Greatest Hits", "Cy", 1, 1, 120_000],
		]);
		const bob = albums.find((a) => a.artist === "Bob");
		expect(entityDetail(ds, bob!.ref)?.skipRate).toBe(0.5);
		// Opened from Tuesday: the period's own figures.
		expect(entityDetail(ds, alpha!, { from: midnight(4), to: midnight(5) })?.inRange).toMatchObject({
			streams: 1,
			ms: 30_000,
		});
	});

	it("lists an artist's most played songs by plays, as the page labels them", () => {
		const ds = build([
			play({ ts: at(3, 9, 0), ms: 10 * MIN, track: "Long", artist: "Ann" }),
			...[10, 20, 30].map((m) => play({ ts: at(3, 10, m), ms: MIN, track: "Short", artist: "Ann" })),
			play({ ts: at(3, 11, 0), ms: 10 * S, track: "Skipped", artist: "Ann" }),
		]);
		expect(H.artistHistory(ds, "ann")?.tracks.map((t) => [t.name, t.plays])).toEqual([
			["Short", 3],
			["Long", 1],
		]);
	});

	it("answers the Streams page for a window", () => {
		const ds = week();
		const w = { from: midnight(3), to: midnight(5) };
		expect(windowTotals(ds, w)).toEqual({ plays: 7, streams: 5, ms: 809_999, songs: 4, artists: 3, skipped: 2 });
		const days = streamSeries(ds, w, "day");
		expect(days.map((p) => [p.t, p.end, p.streams, p.ms])).toEqual([
			[midnight(3), midnight(4), 3, 630_000],
			[midnight(4), midnight(5), 2, 179_999],
		]);
		// The last 24 hours up to Tuesday 00:30: from Monday's 00:00 bucket to Tuesday's, which holds two streams.
		const hours = streamSeries(ds, resolveWindow("24h", at(4, 0, 30)));
		expect(hours.length).toBe(25);
		expect(hours.reduce((n, p) => n + p.streams, 0)).toBe(5);
		expect(hours[hours.length - 1]).toMatchObject({ t: midnight(4), streams: 2, ms: 179_999 });
	});
});

describe("clock changes and odd offsets", () => {
	afterEach(() => {
		vi.unstubAllEnvs();
	});

	it("keeps London's two 1 AMs of 26 October 2025 on Sunday, and counts the day as 25 hours", () => {
		vi.stubEnv("TZ", "Europe/London");
		// 00:30 BST, 01:30 BST, 01:30 GMT (an hour later), 02:30 GMT.
		const ds = build(
			["2025-10-25T23:30:00Z", "2025-10-26T00:30:00Z", "2025-10-26T01:30:00Z", "2025-10-26T02:30:00Z"].map((iso, i) =>
				play({ ts: Date.parse(iso), ms: 60 * S, track: `Song ${i}`, artist: "A", platform: "Android" }),
			),
		);
		const h = H.heatmapDetail(ds);
		expect(h.ms[6].slice(0, 3)).toEqual([60_000, 120_000, 60_000]);
		expect(H.calendarDays(ds)?.ms.length).toBe(1);
		const day = streamSeries(
			ds,
			{ from: Date.parse("2025-10-25T23:00:00Z"), to: Date.parse("2025-10-27T00:00:00Z") },
			"day",
		);
		expect(day.map((p) => (p.end - p.t) / 3_600_000)).toEqual([25]);
		const hours = streamSeries(
			ds,
			{ from: Date.parse("2025-10-25T23:00:00Z"), to: Date.parse("2025-10-26T03:00:00Z") },
			"hour",
		);
		expect(hours.map((p) => p.streams)).toEqual([1, 1, 1, 1]);
	});

	it("files the hour after New York's clocks go forward under 3 AM, on a 23-hour day", () => {
		vi.stubEnv("TZ", "America/New_York");
		// 9 March 2025: 01:59 EST is followed by 03:00 EDT.
		const ds = build([
			play({ ts: Date.parse("2025-03-09T06:30:00Z"), ms: 60 * S, track: "Before", artist: "A", platform: "Android" }),
			play({ ts: Date.parse("2025-03-09T07:30:00Z"), ms: 60 * S, track: "After", artist: "A", platform: "Android" }),
		]);
		expect(H.heatmapDetail(ds).ms[6].slice(0, 4)).toEqual([0, 60_000, 0, 60_000]);
		const day = streamSeries(ds, { from: new Date(2025, 2, 9).getTime(), to: new Date(2025, 2, 10).getTime() }, "day");
		expect(day.map((p) => (p.end - p.t) / 3_600_000)).toEqual([23]);
	});

	it("starts local hours at :30 in India and :45 in Nepal", () => {
		for (const [zone, offset] of [
			["Asia/Kolkata", 330],
			["Asia/Kathmandu", 345],
			["Australia/Lord_Howe", 660],
		] as const) {
			vi.stubEnv("TZ", zone);
			// One minute before and one after a local midnight.
			const localMidnight = Date.UTC(2025, 0, 15) - offset * MIN;
			const ds = build([
				play({ ts: localMidnight - MIN, ms: 40 * S, track: "Late", artist: "A", platform: "Android" }),
				play({ ts: localMidnight + MIN, ms: 40 * S, track: "Early", artist: "A", platform: "Android" }),
			]);
			const c = H.calendarDays(ds);
			expect([...(c?.plays ?? [])], zone).toEqual([1, 1]);
			const h = H.heatmapDetail(ds);
			expect([h.plays[1][23], h.plays[2][0]], zone).toEqual([1, 1]);
			const hours = streamSeries(ds, { from: localMidnight - 2 * 3_600_000, to: localMidnight + 3_600_000 }, "hour");
			expect(
				hours.map((p) => [p.t - localMidnight, p.streams]),
				zone,
			).toEqual([
				[-2 * 3_600_000, 0],
				[-3_600_000, 1],
				[0, 1],
			]);
		}
	});

	it("counts Chatham's quarter-hour offset and its clock change in the right local hour", () => {
		vi.stubEnv("TZ", "Pacific/Chatham");
		// Summer time starts 28 September 2025 at 02:45 standard time (+12:45), which is 14:00 UTC the day before.
		const change = Date.UTC(2025, 8, 27, 14, 0);
		const ds = build([
			play({ ts: change - MIN, ms: 40 * S, track: "Before", artist: "A", platform: "Android" }),
			play({ ts: change + MIN, ms: 40 * S, track: "After", artist: "A", platform: "Android" }),
		]);
		const h = H.heatmapDetail(ds);
		// 02:44 standard time, then 03:46 summer time, both on Sunday.
		expect(h.plays[6][2]).toBe(1);
		expect(h.plays[6][3]).toBe(1);
	});
});

describe("Spotify's top lists, worked out by hand", () => {
	const song = (id: string, popularity: number | null, extra: Partial<Track> = {}): Track =>
		({
			id,
			name: id,
			popularity,
			durationMs: 200 * S,
			explicit: false,
			artists: [{ id: "a", name: "A" }],
			album: { id: `${id}-al`, name: id, releaseYear: null, images: [], artists: [] },
			...extra,
		}) as unknown as Track;

	it("splits the rated songs between hits and deep cuts without sharing one", () => {
		const rated = [70, 60, 50, 40, 30, 20, 10].map((p) => song(`p${p}`, p));
		const x = popularityExtremes([...rated, song("unrated", null)]);
		expect(x?.most.map((t) => t.popularity)).toEqual([70, 60, 50, 40]);
		expect(x?.least.map((t) => t.popularity)).toEqual([10, 20, 30]);
		const ten = popularityExtremes(Array.from({ length: 12 }, (_, i) => song(`q${i}`, 100 - i)));
		expect(ten?.most.map((t) => t.popularity)).toEqual([100, 99, 98, 97, 96]);
		expect(ten?.least.map((t) => t.popularity)).toEqual([89, 90, 91, 92, 93]);
		expect(popularityExtremes(rated.slice(0, 4))).toBeNull();
	});

	it("averages the tracks that say, and counts the rest", () => {
		const s = trackStats([
			song("one", 80, { durationMs: 200 * S, explicit: true, album: { releaseYear: 2001 } as Track["album"] }),
			song("two", null, { durationMs: 100 * S, album: { releaseYear: 1999 } as Track["album"] }),
			song("three", 40, {
				durationMs: 300 * S,
				explicit: true,
				artists: [{ id: "b", name: "B" }] as Track["artists"],
				album: { releaseYear: null } as Track["album"],
			}),
		]);
		expect(s).toEqual({
			count: 3,
			explicitShare: 2 / 3,
			avgDurationMs: 200 * S,
			avgPopularity: 60,
			avgReleaseYear: 2000,
			uniqueArtists: 2,
			diversity: 2 / 3,
			totalDurationMs: 600 * S,
		});
	});

	it("files the last 50 plays under the local hour they were played", () => {
		const r = recentSummary([
			{ playedAt: new Date(2025, 2, 3, 9, 15).toISOString(), track: song("x", null, { durationMs: MIN }) },
			{ playedAt: new Date(2025, 2, 3, 9, 45).toISOString(), track: song("y", null, { durationMs: 2 * MIN }) },
			{
				playedAt: new Date(2025, 2, 3, 22, 0).toISOString(),
				track: song("z", null, { durationMs: 3 * MIN, artists: [{ id: "b", name: "B" }] as Track["artists"] }),
			},
		]);
		expect(r.totalMs).toBe(6 * MIN);
		expect(r.spanMs).toBe((12 * 60 + 45) * MIN);
		expect(r.uniqueArtists).toBe(2);
		expect(r.hours.flatMap((ms, h) => (ms ? [[h, ms]] : []))).toEqual([
			[9, 3 * MIN],
			[22, 3 * MIN],
		]);
	});
});
