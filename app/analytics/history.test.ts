/**
 * Ground truth for the listening-history analytics. Small histories with every figure worked out
 * by hand, and random histories checked against a slow, obvious implementation that reads each
 * play's local time from a Date. Both run in several time zones, including two with daylight
 * saving and one with a half-hour offset.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DatasetBuilder, emptyDataset, FLAG, UNKNOWN, UNKNOWN_ALBUM, type Dataset } from "../history/dataset";
import { autoBucket, dayStart, localDay, type Bucket } from "./calendar";
import { entityDetail, entityRows, findEntity, sortEntities, type EntityKind } from "./entities";
import * as H from "./history";
import { bucketFor, previousWindow, resolveWindow, streamSeries, windowTotals } from "./streams";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const ZONES = ["Europe/London", "America/New_York", "Asia/Kolkata", "Pacific/Auckland", "UTC"];

interface Play {
	ts: number;
	ms: number;
	track: string;
	artist: string;
	album?: string;
	flags?: number;
	platform?: string | null;
	country?: string | null;
}

/** A dataset holding exactly these plays (no de-duplication), interned the way the builder does. */
function datasetOf(plays: Play[]): Dataset {
	const ds = emptyDataset("me");
	const sorted = [...plays].sort((a, b) => a.ts - b.ts);
	const intern = (list: string[], map: Map<string, number>, value: string) => {
		let i = map.get(value);
		if (i === undefined) {
			i = list.length;
			list.push(value);
			map.set(value, i);
		}
		return i;
	};
	const artists = new Map<string, number>();
	const albums = new Map<string, number>();
	const tracks = new Map<string, number>();
	const platforms = new Map<string, number>();
	const countries = new Map<string, number>();
	const n = sorted.length;
	ds.ts = new Float64Array(n);
	ds.ms = new Uint32Array(n);
	ds.track = new Uint32Array(n);
	ds.flags = new Uint8Array(n);
	ds.platform = new Uint8Array(n);
	ds.country = new Uint8Array(n);
	sorted.forEach((p, i) => {
		const key = `${p.track}\u0001${p.artist}`;
		let t = tracks.get(key);
		if (t === undefined) {
			t = ds.tracks.length;
			ds.tracks.push({
				n: p.track,
				a: intern(ds.artists, artists, p.artist),
				al: intern(ds.albums, albums, p.album ?? UNKNOWN_ALBUM),
				u: `spotify:track:${t}`,
			});
			tracks.set(key, t);
		}
		ds.ts[i] = p.ts;
		ds.ms[i] = p.ms;
		ds.track[i] = t;
		ds.flags[i] = p.flags ?? 0;
		ds.platform[i] = p.platform ? intern(ds.platforms, platforms, p.platform) : UNKNOWN;
		ds.country[i] = p.country ? intern(ds.countries, countries, p.country) : UNKNOWN;
	});
	return ds;
}

function inZone(zone: string, body: () => void) {
	describe(zone, () => {
		beforeAll(() => {
			vi.stubEnv("TZ", zone);
		});
		afterAll(() => {
			vi.unstubAllEnvs();
		});
		body();
	});
}

const at = (y: number, m: number, d: number, h = 0, min = 0, s = 0) => new Date(y, m - 1, d, h, min, s).getTime();

/*
 * Mon 6 – Thu 9 January 2025, at the same wall-clock times in every zone:
 *   Mon 08:15  Morning (A, X)  200 s  ios
 *   Mon 08:20  Morning          10 s  ios, skipped
 *   Mon 23:59  Late (B, Y)     120 s  ios
 *   Tue 00:01  Late            120 s  ios      (started Monday: counted on Tuesday, when it ended)
 *   Thu 18:00  Morning         200 s  android
 *   Thu 18:05  Other (A, X)     30 s  android  (exactly 30 s: a stream)
 *   Thu 18:06  Short (C, -)  29.999 s  no device (Account data: no skip information)
 */
function week(): Dataset {
	return datasetOf([
		{
			ts: at(2025, 1, 6, 8, 15),
			ms: 200_000,
			track: "Morning",
			artist: "A",
			album: "X",
			platform: "ios",
			country: "GB",
		},
		{
			ts: at(2025, 1, 6, 8, 20),
			ms: 10_000,
			track: "Morning",
			artist: "A",
			album: "X",
			platform: "ios",
			country: "GB",
			flags: FLAG.skipped,
		},
		{ ts: at(2025, 1, 6, 23, 59), ms: 120_000, track: "Late", artist: "B", album: "Y", platform: "ios", country: "GB" },
		{ ts: at(2025, 1, 7, 0, 1), ms: 120_000, track: "Late", artist: "B", album: "Y", platform: "ios", country: "GB" },
		{
			ts: at(2025, 1, 9, 18, 0),
			ms: 200_000,
			track: "Morning",
			artist: "A",
			album: "X",
			platform: "android",
			country: "ES",
		},
		{
			ts: at(2025, 1, 9, 18, 5),
			ms: 30_000,
			track: "Other",
			artist: "A",
			album: "X",
			platform: "android",
			country: "ES",
		},
		{ ts: at(2025, 1, 9, 18, 6), ms: 29_999, track: "Short", artist: "C" },
	]);
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

for (const zone of ZONES) {
	inZone(zone, () => {
		describe("a hand-checked week", () => {
			it("totals time, plays, streams, songs, artists, albums and days", () => {
				const s = H.summary(week(), {}, at(2025, 1, 10, 12));
				expect(s).toMatchObject({
					totalMs: 709_999,
					plays: 7,
					streams: 5,
					uniqueTracks: 4,
					uniqueArtists: 3,
					uniqueAlbums: 2,
					activeDays: 3,
					firstTs: at(2025, 1, 6, 8, 15),
					lastTs: at(2025, 1, 9, 18, 6),
					currentStreak: 1,
				});
				expect(s.avgMsPerActiveDay).toBeCloseTo(709_999 / 3);
				expect(s.longestStreak).toEqual({ days: 2, start: at(2025, 1, 6), end: at(2025, 1, 7) });
				// Six plays carry a device; one of them was skipped.
				expect(s.skipRate).toBeCloseTo(1 / 6);
				expect(H.summary(week(), {}, at(2025, 1, 11, 9)).currentStreak).toBe(0);
				expect(H.summary(week(), {}, at(2025, 1, 9, 23, 59)).currentStreak).toBe(1);
			});

			it("sums a range's plays only", () => {
				const tue = H.summary(week(), { from: at(2025, 1, 7), to: at(2025, 1, 8) });
				expect(tue).toMatchObject({ plays: 1, streams: 1, totalMs: 120_000, activeDays: 1, uniqueTracks: 1 });
				expect(H.summary(week(), { from: at(2025, 1, 8), to: at(2025, 1, 9) })).toMatchObject({
					plays: 0,
					firstTs: null,
					skipRate: null,
					longestStreak: { days: 0 },
				});
			});

			it("puts each play in the weekday and hour it ended, counting streams", () => {
				const heat = H.heatmapDetail(week());
				expect(heat.ms[0][8]).toBe(210_000);
				expect(heat.ms[0][23]).toBe(120_000);
				expect(heat.ms[1][0]).toBe(120_000);
				expect(heat.ms[3][18]).toBe(259_999);
				expect(sum(heat.ms.flat())).toBe(709_999);
				// Streams, as every other "plays" figure in Insights: the 10 s skip and the 29.999 s play don't count.
				expect(heat.plays[0][8]).toBe(1);
				expect(heat.plays[3][18]).toBe(2);
				expect(sum(heat.plays.flat())).toBe(5);
				expect(heat.weekdayCount).toEqual([1, 1, 1, 1, 0, 0, 0]);
				expect(H.weekdays(week())).toEqual([330_000, 120_000, 0, 259_999, 0, 0, 0]);
				const hours = H.hourly(week());
				expect(hours[8]).toBe(210_000);
				expect(hours[0]).toBe(120_000);
				expect(sum(hours)).toBe(709_999);
			});

			it("lays out the calendar from the first day, streams per day", () => {
				const cal = H.calendarDays(week())!;
				expect(cal.firstDay).toBe(localDay(at(2025, 1, 6)));
				expect(Array.from(cal.ms)).toEqual([330_000, 120_000, 0, 259_999]);
				expect(Array.from(cal.plays)).toEqual([2, 1, 0, 2]);
				// A year's calendar covers every day of it, played or not.
				const year = H.calendarDays(week(), { from: at(2025, 1, 1), to: at(2026, 1, 1) })!;
				expect(year.ms.length).toBe(365);
				expect(year.ms[5]).toBe(330_000);
			});

			it("runs a 'last N days' calendar up to today", () => {
				const now = at(2025, 1, 20, 12);
				const cal = H.calendarDays(week(), { from: now - 30 * DAY }, now)!;
				expect(cal.firstDay).toBe(localDay(at(2024, 12, 21)));
				expect(cal.firstDay + cal.ms.length - 1).toBe(localDay(now));
			});

			it("fills every day, week and month of a time series", () => {
				const days = H.timeSeries(week(), {}, "day");
				expect(days.map((p) => p.t)).toEqual([at(2025, 1, 6), at(2025, 1, 7), at(2025, 1, 8), at(2025, 1, 9)]);
				expect(days.map((p) => p.plays)).toEqual([2, 1, 0, 2]);
				expect(days.map((p) => p.ms)).toEqual([330_000, 120_000, 0, 259_999]);
				expect(H.timeSeries(week(), {}, "week")).toEqual([{ t: at(2025, 1, 6), ms: 709_999, plays: 5 }]);
				expect(H.timeSeries(week(), {}, "month")).toEqual([{ t: at(2025, 1, 1), ms: 709_999, plays: 5 }]);
				expect(H.years(week())).toEqual([{ year: 2025, ms: 709_999, plays: 5 }]);
			});

			it("finds the records and sessions", () => {
				const r = H.records(week());
				expect(r.biggestDay).toEqual({ date: at(2025, 1, 6), ms: 330_000 });
				// 08:15 and 08:20; 23:59 and 00:01; 18:00 to 18:06.
				expect(r.sessions).toBe(3);
				// Three plays, but the last (29.999 s) isn't a stream.
				expect(r.longestSession).toEqual({
					start: at(2025, 1, 9, 17, 56, 40),
					end: at(2025, 1, 9, 18, 6),
					ms: 259_999,
					plays: 2,
				});
				expect(r.avgSessionMs).toBeCloseTo(709_999 / 3);
				// Every song was streamed at most once a day: the first one found keeps the record.
				expect(r.obsession).toEqual({ track: 0, name: "Morning", artist: "A", date: at(2025, 1, 6), plays: 1 });
			});

			it("ranks songs and artists by time and by streams, ties in a fixed order", () => {
				const byTime = H.topTracks(week(), {}, "ms");
				expect(byTime.map((t) => [t.name, t.ms, t.plays])).toEqual([
					["Morning", 410_000, 2],
					["Late", 240_000, 2],
					["Other", 30_000, 1],
					["Short", 29_999, 0],
				]);
				expect(byTime[0]).toMatchObject({ firstTs: at(2025, 1, 6, 8, 15), lastTs: at(2025, 1, 9, 18) });
				expect(H.topTracks(week(), {}, "plays").map((t) => t.name)).toEqual(["Morning", "Late", "Other", "Short"]);
				expect(H.topArtists(week()).map((a) => [a.name, a.ms, a.plays, a.tracks])).toEqual([
					["A", 440_000, 3, 2],
					["B", 240_000, 2, 1],
					["C", 29_999, 0, 1],
				]);
			});

			it("only calls a song played once when it was streamed once", () => {
				expect(H.leastPlayed(week()).map((t) => t.name)).toEqual(["Other"]);
				// A has 3 streams, B 2 and C none: nobody was heard just once.
				expect(H.oneHitArtistsCount(week())).toBe(0);
			});

			it("rates skips only from plays that say whether they were skipped", () => {
				expect(H.mostSkipped(week(), {}, 1)).toEqual([
					{ name: "Morning", artist: "A", plays: 3, skips: 1, rate: 1 / 3 },
				]);
				const mixed = datasetOf([
					{ ts: at(2025, 2, 1, 10), ms: 5_000, track: "S", artist: "A", platform: "ios", flags: FLAG.skipped },
					{ ts: at(2025, 2, 1, 11), ms: 180_000, track: "S", artist: "A", platform: "ios" },
					// Account data and recorded plays know nothing about skips.
					{ ts: at(2025, 2, 1, 12), ms: 180_000, track: "S", artist: "A" },
					{ ts: at(2025, 2, 1, 13), ms: 180_000, track: "S", artist: "A", flags: FLAG.estimated, platform: "ios" },
				]);
				expect(H.mostSkipped(mixed, {}, 1)).toEqual([{ name: "S", artist: "A", plays: 2, skips: 1, rate: 0.5 }]);
				expect(H.summary(mixed).skipRate).toBe(0.5);
			});

			it("splits devices and countries by time, counting streams", () => {
				expect(H.platforms(week())).toEqual([
					{ name: "ios", ms: 450_000, plays: 3 },
					{ name: "android", ms: 230_000, plays: 2 },
				]);
				expect(H.countries(week())).toEqual([
					{ name: "GB", ms: 450_000, plays: 3 },
					{ name: "ES", ms: 230_000, plays: 2 },
				]);
			});

			it("counts discoveries in the month they happened", () => {
				expect(H.discovery(week())).toEqual([{ t: at(2025, 1, 1), newArtists: 3, newTracks: 4 }]);
				// Only "Other" and "Short" were new on Thursday; Morning was heard on Monday.
				expect(H.discovery(week(), { from: at(2025, 1, 9) })).toEqual([
					{ t: at(2025, 1, 1), newArtists: 1, newTracks: 2 },
				]);
			});

			it("opens a song's details with the right figures", () => {
				const ds = week();
				const ref = findEntity(ds, "track", "morning", "a")!;
				const d = entityDetail(ds, ref, { from: at(2025, 1, 9), to: at(2025, 1, 10) })!;
				expect(d.all).toMatchObject({
					streams: 2,
					plays: 3,
					ms: 410_000,
					skips: 1,
					songs: 1,
					firstTs: at(2025, 1, 6, 8, 15),
					lastTs: at(2025, 1, 9, 18),
				});
				expect(d.inRange).toMatchObject({ streams: 1, plays: 1, ms: 200_000 });
				expect(d.rank).toEqual({ streams: 1, ms: 1, of: 4 });
				expect(d.bucket).toBe("day");
				expect(d.series.map((p) => [p.t, p.streams])).toEqual([
					[at(2025, 1, 6), 1],
					[at(2025, 1, 7), 0],
					[at(2025, 1, 8), 0],
					[at(2025, 1, 9), 1],
				]);
				// One stream on each day; Monday had more time (the skip).
				expect(d.bestDay).toEqual({ t: at(2025, 1, 6), streams: 1, ms: 210_000 });
				expect(d.days).toBe(2);
				expect(d.skipRate).toBeCloseTo(1 / 3);
				expect(d.recent.map((p) => p.ts)).toEqual([at(2025, 1, 9, 18), at(2025, 1, 6, 8, 20), at(2025, 1, 6, 8, 15)]);
				expect(d.firstPlay?.ts).toBe(at(2025, 1, 6, 8, 15));

				const artist = entityDetail(ds, findEntity(ds, "artist", "A")!)!;
				expect(artist.all).toMatchObject({ streams: 3, plays: 4, ms: 440_000, songs: 2 });
				expect(artist.songs.map((s) => [s.name, s.streams])).toEqual([
					["Morning", 2],
					["Other", 1],
				]);
				expect(artist.albums.map((a) => [a.name, a.streams])).toEqual([["X", 3]]);
				expect(artist.rank).toEqual({ streams: 1, ms: 1, of: 3 });
				// Account data has no albums: Short's isn't one.
				expect(
					entityRows(ds, "album")
						.map((a) => a.name)
						.sort(),
				).toEqual(["X", "Y"]);
			});

			it("answers the Streams page's windows", () => {
				const ds = week();
				const now = at(2025, 1, 10, 12);
				const w = resolveWindow("1w", now);
				expect(windowTotals(ds, w)).toEqual({ plays: 7, streams: 5, ms: 709_999, songs: 4, artists: 3, skipped: 1 });
				const days = streamSeries(ds, w);
				expect(days.map((p) => p.t)).toEqual([3, 4, 5, 6, 7, 8, 9, 10].map((d) => at(2025, 1, d)));
				expect(days.map((p) => p.streams)).toEqual([0, 0, 0, 2, 1, 0, 2, 0]);
				expect(windowTotals(ds, previousWindow(w)).plays).toBe(0);

				const day = resolveWindow("24h", now);
				const hours = streamSeries(ds, day);
				expect(hours).toHaveLength(24);
				const six = hours.find((p) => p.t === at(2025, 1, 9, 18))!;
				expect(six).toMatchObject({ streams: 2, ms: 259_999 });
				expect(sum(hours.map((p) => p.streams))).toBe(2);

				const tue = resolveWindow("custom", now, { from: at(2025, 1, 7), to: at(2025, 1, 7) });
				expect(tue).toEqual({ from: at(2025, 1, 7), to: at(2025, 1, 8) });
				expect(windowTotals(ds, tue)).toMatchObject({ plays: 1, streams: 1, ms: 120_000 });
				// The end before the start: the same two days.
				expect(resolveWindow("custom", now, { from: at(2025, 1, 9), to: at(2025, 1, 6) })).toEqual({
					from: at(2025, 1, 6),
					to: at(2025, 1, 10),
				});
			});
		});

		describe("calendar edges", () => {
			it("counts a leap day and keeps streaks across it and across new year", () => {
				const ds = datasetOf([
					{ ts: at(2024, 2, 28, 12), ms: 200_000, track: "A", artist: "X" },
					{ ts: at(2024, 2, 29, 12), ms: 200_000, track: "A", artist: "X" },
					{ ts: at(2024, 3, 1, 12), ms: 200_000, track: "A", artist: "X" },
					{ ts: at(2024, 12, 31, 23, 59, 30), ms: 200_000, track: "B", artist: "X" },
					{ ts: at(2025, 1, 1, 0, 0, 30), ms: 200_000, track: "B", artist: "X" },
				]);
				const s = H.summary(ds, {}, at(2025, 1, 2, 9));
				expect(s.longestStreak).toEqual({ days: 3, start: at(2024, 2, 28), end: at(2024, 3, 1) });
				expect(s.currentStreak).toBe(2);
				expect(s.activeDays).toBe(5);
				expect(H.years(ds)).toEqual([
					{ year: 2024, ms: 800_000, plays: 4 },
					{ year: 2025, ms: 200_000, plays: 1 },
				]);
				const feb = H.calendarDays(ds, { from: at(2024, 2, 1), to: at(2024, 3, 1) })!;
				expect(feb.ms.length).toBe(29);
				expect(feb.ms[28]).toBe(200_000);
				const months = H.timeSeries(ds, {}, "month");
				expect(months).toHaveLength(12);
				expect(months.map((p) => p.plays)).toEqual([2, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1]);
				expect(months[0].t).toBe(at(2024, 2, 1));
				const presets = H.rangePresets(ds, at(2025, 1, 2, 9));
				expect(presets.find((p) => p.id === "y2024")?.range).toEqual({ from: at(2024, 1, 1), to: at(2025, 1, 1) });
				expect(H.summary(ds, presets.find((p) => p.id === "y2024")!.range).plays).toBe(4);
				expect(H.summary(ds, presets.find((p) => p.id === "y2025")!.range).plays).toBe(1);
			});

			it("takes calendar months back from the end of a month and from a leap day", () => {
				expect(resolveWindow("1m", at(2024, 3, 31, 9)).from).toBe(at(2024, 2, 29, 9));
				expect(resolveWindow("1m", at(2025, 3, 31, 9)).from).toBe(at(2025, 2, 28, 9));
				expect(resolveWindow("1y", at(2024, 2, 29, 9)).from).toBe(at(2023, 2, 28, 9));
				expect(resolveWindow("6m", at(2024, 8, 31, 9)).from).toBe(at(2024, 2, 29, 9));
			});

			it("shows every month of a discovery chart, quiet ones as zero", () => {
				const ds = datasetOf([
					{ ts: at(2025, 1, 10, 12), ms: 200_000, track: "A", artist: "X" },
					{ ts: at(2025, 2, 10, 12), ms: 200_000, track: "A", artist: "X" },
					{ ts: at(2025, 4, 10, 12), ms: 200_000, track: "B", artist: "Y" },
				]);
				expect(H.discovery(ds)).toEqual([
					{ t: at(2025, 1, 1), newArtists: 1, newTracks: 1 },
					{ t: at(2025, 2, 1), newArtists: 0, newTracks: 0 },
					{ t: at(2025, 3, 1), newArtists: 0, newTracks: 0 },
					{ t: at(2025, 4, 1), newArtists: 1, newTracks: 1 },
				]);
			});

			it("charts an artist's every month, quiet ones as zero", () => {
				const ds = datasetOf([
					{ ts: at(2025, 1, 10, 12), ms: 200_000, track: "A", artist: "X" },
					{ ts: at(2025, 4, 10, 12), ms: 100_000, track: "A", artist: "X" },
					{ ts: at(2025, 5, 10, 12), ms: 400_000, track: "B", artist: "Y" },
				]);
				const x = H.artistHistory(ds, "x")!;
				expect(x.series).toEqual([
					{ t: at(2025, 1, 1), ms: 200_000, plays: 1 },
					{ t: at(2025, 2, 1), ms: 0, plays: 0 },
					{ t: at(2025, 3, 1), ms: 0, plays: 0 },
					{ t: at(2025, 4, 1), ms: 100_000, plays: 1 },
				]);
				expect(x.rank).toBe(2);
			});
		});

		describe("random histories against a slow, obvious implementation", () => {
			let ds: Dataset;
			let ref: ReturnType<typeof reference>;
			let now: number;
			let ranges: H.Range[];
			// After the zone is set: the local midnights and year presets belong to it.
			beforeAll(() => {
				ds = datasetOf(randomPlays(zone.length * 7919, 2500));
				ref = reference(ds);
				now = ds.ts[ds.ts.length - 1] + 3 * HOUR;
				ranges = [
					{},
					{ from: at(2024, 1, 1), to: at(2025, 1, 1) },
					{ from: at(2025, 3, 15) },
					{ to: at(2023, 11, 5, 13, 37) },
					{ from: at(2024, 10, 26), to: at(2024, 11, 4) },
					{ from: at(2030, 1, 1) },
					...H.rangePresets(ds, now).map((p) => p.range),
				];
			});

			it("agrees on every summary figure", () => {
				for (const r of ranges) expect(H.summary(ds, r, now), JSON.stringify(r)).toEqual(ref.summary(r, now));
			});

			it("agrees on the heatmaps and the calendar", () => {
				for (const r of ranges) {
					expect(H.heatmapDetail(ds, r), JSON.stringify(r)).toEqual(ref.heatmapDetail(r));
					expect(H.calendarDays(ds, r, now), JSON.stringify(r)).toEqual(ref.calendarDays(r, now));
				}
			});

			it("agrees on every bucket of the time series", () => {
				for (const r of ranges)
					for (const b of ["day", "week", "month", "year"] as const)
						expect(H.timeSeries(ds, r, b), `${b} ${JSON.stringify(r)}`).toEqual(ref.timeSeries(r, b));
			});

			it("agrees on records, sessions and discovery", () => {
				for (const r of ranges) {
					expect(H.records(ds, r), JSON.stringify(r)).toEqual(ref.records(r));
					expect(H.discovery(ds, r), JSON.stringify(r)).toEqual(ref.discovery(r));
				}
			});

			it("agrees on the rankings and the long tail", () => {
				for (const r of ranges) {
					expect(H.topTracks(ds, r, "ms", 1000).map((t) => [t.index, t.ms, t.plays, t.firstTs, t.lastTs])).toEqual(
						ref.topTracks(r, "ms"),
					);
					expect(H.topTracks(ds, r, "plays", 1000).map((t) => [t.index, t.ms, t.plays])).toEqual(
						ref.topTracks(r, "plays").map((x) => x.slice(0, 3)),
					);
					expect(
						H.leastPlayed(ds, r, 1000)
							.map((t) => t.index)
							.sort((a, b) => a - b),
					).toEqual(ref.leastPlayed(r));
					expect(H.mostSkipped(ds, r, 2, 1000)).toEqual(ref.mostSkipped(r, 2));
					for (const kind of ["track", "artist", "album"] as const)
						expect(rowsByKey(entityRows(ds, kind, r))).toEqual(ref.entityRows(kind, r));
				}
			});

			it("sorts every way the rankings offer, ties by name", () => {
				const rows = entityRows(ds, "track");
				const collator = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });
				const checks: Record<string, (a: (typeof rows)[0], b: (typeof rows)[0]) => number> = {
					streams: (a, b) => b.streams - a.streams || b.ms - a.ms,
					ms: (a, b) => b.ms - a.ms || b.streams - a.streams,
					"streams-asc": (a, b) => a.streams - b.streams || a.ms - b.ms,
					first: (a, b) => b.firstTs - a.firstTs,
					"last-asc": (a, b) => a.lastTs - b.lastTs,
					name: (a, b) => collator.compare(a.name, b.name) || collator.compare(a.artist, b.artist),
				};
				for (const [sort, cmp] of Object.entries(checks)) {
					const sorted = sortEntities(rows, sort as never);
					for (let i = 1; i < sorted.length; i++)
						expect(
							cmp(sorted[i - 1], sorted[i]) || collator.compare(sorted[i - 1].name, sorted[i].name),
							sort,
						).toBeLessThanOrEqual(0);
				}
			});

			it("agrees on every song's, artist's and album's details", () => {
				for (const kind of ["track", "artist", "album"] as const) {
					for (const row of entityRows(ds, kind)) {
						const d = entityDetail(ds, row.ref)!;
						const want = ref.detail(kind, row.key);
						expect(
							{
								series: d.series,
								bucket: d.bucket,
								bestDay: d.bestDay,
								days: d.days,
								skipRate: d.skipRate,
								recent: d.recent.map((p) => p.ts),
								first: d.firstPlay?.ts,
							},
							row.key,
						).toEqual(want);
					}
				}
			});

			it("covers every Streams window with buckets that hold all of its streams", () => {
				for (const id of ["24h", "1w", "1m", "6m", "1y", "all"] as const) {
					for (const end of [now, at(2024, 10, 27, 3), at(2025, 3, 30, 1, 30), at(2024, 3, 10, 12)]) {
						const w = resolveWindow(id, end, undefined, ds.ts[0]);
						const series = streamSeries(ds, w, bucketFor(w));
						expect(series[0].t).toBeLessThanOrEqual(w.from);
						expect(series.at(-1)!.end).toBeGreaterThanOrEqual(w.to);
						for (let i = 1; i < series.length; i++) expect(series[i].t).toBe(series[i - 1].end);
						const totals = windowTotals(ds, w);
						expect(sum(series.map((p) => p.streams)), id).toBe(totals.streams);
						expect(sum(series.map((p) => p.ms)), id).toBe(totals.ms);
						expect(totals).toEqual(ref.windowTotals(w));
					}
				}
			});
		});
	});
}

describe("daylight saving, worked out by hand", () => {
	describe("Europe/London", () => {
		beforeAll(() => {
			vi.stubEnv("TZ", "Europe/London");
		});
		afterAll(() => {
			vi.unstubAllEnvs();
		});

		it("files both 1 AMs of the night the clocks go back under Sunday 1 AM", () => {
			// 26 October 2025: 02:00 BST becomes 01:00 GMT. 25 Oct 23:30 UTC is already Sunday 00:30 BST.
			const ds = datasetOf([
				{ ts: Date.UTC(2025, 9, 25, 23, 30), ms: 200_000, track: "A", artist: "X" },
				{ ts: Date.UTC(2025, 9, 26, 0, 30), ms: 200_000, track: "B", artist: "X" },
				{ ts: Date.UTC(2025, 9, 26, 1, 30), ms: 200_000, track: "C", artist: "X" },
				{ ts: Date.UTC(2025, 9, 26, 23, 30), ms: 200_000, track: "D", artist: "X" },
			]);
			const heat = H.heatmapDetail(ds);
			expect(heat.plays[6][0]).toBe(1);
			expect(heat.plays[6][1]).toBe(2);
			expect(heat.plays[6][23]).toBe(1);
			expect(sum(heat.plays[5])).toBe(0);
			const days = H.timeSeries(ds, {}, "day");
			expect(days).toEqual([{ t: Date.UTC(2025, 9, 25, 23), ms: 800_000, plays: 4 }]);
			expect(H.calendarDays(ds)!.plays[0]).toBe(4);
		});

		it("files the hour after the clocks go forward under 2 AM's successor", () => {
			// 30 March 2025: 01:00 GMT becomes 02:00 BST, so there is no 1 AM.
			const ds = datasetOf([
				{ ts: Date.UTC(2025, 2, 30, 0, 59), ms: 200_000, track: "A", artist: "X" },
				{ ts: Date.UTC(2025, 2, 30, 1, 0), ms: 200_000, track: "B", artist: "X" },
			]);
			const heat = H.heatmapDetail(ds);
			expect(heat.plays[6][0]).toBe(1);
			expect(heat.plays[6][1]).toBe(0);
			expect(heat.plays[6][2]).toBe(1);
			expect(H.records(ds).biggestDay).toEqual({ date: Date.UTC(2025, 2, 30, 0), ms: 400_000 });
		});
	});

	describe("America/New_York", () => {
		beforeAll(() => {
			vi.stubEnv("TZ", "America/New_York");
		});
		afterAll(() => {
			vi.unstubAllEnvs();
		});

		it("keeps Saturday night apart from Sunday morning across the clocks going back", () => {
			// 2 November 2025: 02:00 EDT becomes 01:00 EST.
			const ds = datasetOf([
				{ ts: Date.UTC(2025, 10, 2, 3, 59), ms: 200_000, track: "A", artist: "X" }, // Sat 23:59 EDT
				{ ts: Date.UTC(2025, 10, 2, 5, 30), ms: 200_000, track: "B", artist: "X" }, // Sun 01:30 EDT
				{ ts: Date.UTC(2025, 10, 2, 6, 30), ms: 200_000, track: "C", artist: "X" }, // Sun 01:30 EST
			]);
			const heat = H.heatmapDetail(ds);
			expect(heat.plays[5][23]).toBe(1);
			expect(heat.plays[6][1]).toBe(2);
			const cal = H.calendarDays(ds)!;
			expect(Array.from(cal.plays)).toEqual([1, 2]);
			expect(dayStart(cal.firstDay + 1)).toBe(Date.UTC(2025, 10, 2, 4));
			expect(H.timeSeries(ds, {}, "week").map((p) => [p.t, p.plays])).toEqual([[Date.UTC(2025, 9, 27, 4), 3]]);
			expect(H.summary(ds).longestStreak).toEqual({
				days: 2,
				start: Date.UTC(2025, 10, 1, 4),
				end: Date.UTC(2025, 10, 2, 4),
			});
		});

		it("files the hour after the clocks go forward under 3 AM", () => {
			// 9 March 2025: 02:00 EST becomes 03:00 EDT.
			const ds = datasetOf([
				{ ts: Date.UTC(2025, 2, 9, 6, 59), ms: 200_000, track: "A", artist: "X" },
				{ ts: Date.UTC(2025, 2, 9, 7, 0), ms: 200_000, track: "B", artist: "X" },
			]);
			const heat = H.heatmapDetail(ds);
			expect(heat.plays[6][1]).toBe(1);
			expect(heat.plays[6][2]).toBe(0);
			expect(heat.plays[6][3]).toBe(1);
		});
	});
});

describe("a time zone that changes while the app runs", () => {
	afterAll(() => {
		vi.unstubAllEnvs();
	});

	it("buckets by the zone the device is in now, not the one it was in before", () => {
		// A laptop in the tray all day can fly from London to New York.
		vi.stubEnv("TZ", "Europe/London");
		const ds = datasetOf([{ ts: Date.UTC(2025, 0, 6, 2, 30), ms: 200_000, track: "A", artist: "X" }]);
		expect(H.heatmapDetail(ds).plays[0][2]).toBe(1);
		expect(H.summary(ds).longestStreak.start).toBe(Date.UTC(2025, 0, 6));
		vi.stubEnv("TZ", "America/New_York");
		// 02:30 UTC on Monday is 21:30 on Sunday in New York.
		expect(H.heatmapDetail(ds).plays[6][21]).toBe(1);
		expect(H.summary(ds).longestStreak.start).toBe(Date.UTC(2025, 0, 5, 5));
		expect(dayStart(localDay(Date.UTC(2025, 0, 6, 2, 30)))).toBe(Date.UTC(2025, 0, 5, 5));
	});
});

describe("awkward names", () => {
	it("keeps names that look like object keys, slashes, accents and odd spacing apart and findable", () => {
		const b = new DatasetBuilder(emptyDataset("me"));
		const names = ["constructor", "__proto__", "toString", "AC/DC", "Sigur Rós", "  Spaced  ", "hasOwnProperty"];
		names.forEach((artist, i) => {
			b.add({
				ts: at(2025, 1, 1 + i, 12),
				ms: 200_000,
				track: `Song ${i}`,
				artist,
				album: artist,
				uri: null,
				flags: 0,
				platform: null,
				country: null,
			});
		});
		b.add({
			ts: at(2025, 1, 20, 12),
			ms: 200_000,
			track: "Song 4",
			artist: "SIGUR RÓS",
			album: "Sigur Rós",
			uri: null,
			flags: 0,
			platform: null,
			country: null,
		});
		const ds = b.finish();
		expect(H.summary(ds)).toMatchObject({ plays: 8, uniqueTracks: 7, uniqueArtists: 7, uniqueAlbums: 7 });
		for (const name of ["constructor", "__proto__", "toString", "AC/DC", "Spaced", "hasOwnProperty"]) {
			const ref = findEntity(ds, "artist", name);
			expect(ref, name).not.toBeNull();
			expect(entityDetail(ds, ref!)?.all.name.trim()).toBe(name);
		}
		expect(entityDetail(ds, findEntity(ds, "artist", "sigur rós")!)?.all.streams).toBe(2);
		expect(H.artistHistory(ds, "__proto__")?.plays).toBe(1);
	});

	it("counts two artists' albums of the same name as two albums, in the summary as in the rankings", () => {
		const ds = datasetOf([
			{ ts: at(2025, 1, 1, 12), ms: 200_000, track: "One", artist: "A", album: "Greatest Hits" },
			{ ts: at(2025, 1, 2, 12), ms: 200_000, track: "Two", artist: "B", album: "Greatest Hits" },
		]);
		expect(entityRows(ds, "album")).toHaveLength(2);
		expect(H.summary(ds).uniqueAlbums).toBe(2);
	});

	it("files the same song on a single and its album as one song", () => {
		const b = new DatasetBuilder(emptyDataset("me"));
		b.add({
			ts: at(2025, 1, 1, 12),
			ms: 200_000,
			track: "Hit",
			artist: "A",
			album: "Hit (Single)",
			uri: "spotify:track:1",
			flags: 0,
			platform: "ios",
			country: null,
		});
		b.add({
			ts: at(2025, 1, 2, 12),
			ms: 200_000,
			track: "Hit",
			artist: "A",
			album: "The Album",
			uri: "spotify:track:2",
			flags: 0,
			platform: "ios",
			country: null,
		});
		const ds = b.finish();
		expect(entityRows(ds, "track").map((r) => [r.name, r.streams])).toEqual([["Hit", 2]]);
		expect(H.summary(ds).uniqueTracks).toBe(1);
	});
});

describe("histories that are unusual on purpose", () => {
	it("handles a single play", () => {
		const ds = datasetOf([{ ts: at(2025, 6, 1, 12), ms: 200_000, track: "A", artist: "X" }]);
		expect(H.summary(ds, {}, at(2025, 6, 1, 13))).toMatchObject({
			plays: 1,
			streams: 1,
			activeDays: 1,
			currentStreak: 1,
			longestStreak: { days: 1 },
		});
		expect(H.timeSeries(ds, {}, "day")).toEqual([{ t: at(2025, 6, 1), ms: 200_000, plays: 1 }]);
		expect(H.records(ds)).toMatchObject({ sessions: 1, avgSessionMs: 200_000, biggestDay: { ms: 200_000 } });
		expect(H.heatmapDetail(ds).weekdayCount).toEqual([0, 0, 0, 0, 0, 0, 1]);
		expect(entityDetail(ds, { kind: "track", track: 0 })?.series).toHaveLength(1);
	});

	it("handles an empty history and empty ranges", () => {
		const ds = datasetOf([]);
		expect(H.summary(ds)).toMatchObject({ plays: 0, firstTs: null, skipRate: null, estimatedShare: 0 });
		expect(H.timeSeries(ds)).toEqual([]);
		expect(H.calendarDays(ds)).toBeNull();
		expect(H.discovery(ds)).toEqual([]);
		expect(H.records(ds)).toMatchObject({ sessions: 0, biggestDay: null });
		expect(H.podcastSummary(ds)).toBeNull();
		expect(windowTotals(ds, resolveWindow("1w", Date.now()))).toMatchObject({ plays: 0 });
	});

	it("handles only recorded plays, whose lengths are estimates", () => {
		const ds = datasetOf([
			{ ts: at(2025, 6, 1, 12), ms: 200_000, track: "A", artist: "X", flags: FLAG.estimated },
			{ ts: at(2025, 6, 1, 13), ms: 200_000, track: "B", artist: "X", flags: FLAG.estimated },
		]);
		expect(H.summary(ds)).toMatchObject({ estimatedShare: 1, skipRate: null, streams: 2 });
		expect(H.mostSkipped(ds, {}, 1)).toEqual([]);
		expect(entityDetail(ds, { kind: "track", track: 0 })?.skipRate).toBeNull();
	});

	it("handles only podcasts", () => {
		const b = new DatasetBuilder(emptyDataset("me"));
		b.addPodcast(1_800_000, at(2024, 5, 1, 8), "The Show");
		b.addPodcast(600_000, at(2025, 5, 2, 8), "The Show");
		b.addPodcast(3_600_000, at(2025, 5, 3, 8), "A Book", "audiobook");
		const ds = b.finish();
		expect(H.summary(ds).plays).toBe(0);
		expect(H.podcastSummary(ds)).toMatchObject({
			ms: 6_000_000,
			plays: 3,
			podcastMs: 2_400_000,
			audiobookMs: 3_600_000,
		});
		expect(H.podcastSummary(ds, { from: at(2025, 1, 1) })).toMatchObject({ ms: 4_200_000, plays: 2 });
		expect(H.rangePresets(ds, at(2025, 6, 1)).map((p) => p.id)).toEqual(["all", "30d", "90d", "12m", "y2025", "y2024"]);
	});

	it("counts plays a little in the future (a slow clock) as the latest ones", () => {
		const now = at(2025, 6, 1, 12);
		const ds = datasetOf([
			{ ts: now - HOUR, ms: 200_000, track: "A", artist: "X" },
			{ ts: now + 5 * MIN, ms: 200_000, track: "B", artist: "X" },
		]);
		const s = H.summary(ds, { from: now - 30 * DAY }, now);
		expect(s).toMatchObject({ plays: 2, currentStreak: 1, lastTs: now + 5 * MIN });
	});

	it("computes full Insights on 300,000 plays fast", () => {
		const ds = bigDataset(300_000);
		const t0 = performance.now();
		H.summary(ds);
		H.timeSeries(ds, {}, "month");
		H.heatmapDetail(ds);
		H.calendarDays(ds);
		H.records(ds);
		H.discovery(ds);
		H.years(ds);
		H.mostSkipped(ds);
		H.leastPlayed(ds);
		H.platforms(ds);
		for (const kind of ["track", "artist", "album"] as const) sortEntities(entityRows(ds, kind), "streams");
		// About 0.3 s on a laptop: this catches a change that makes it ten times slower, with room
		// for a busy machine.
		expect(performance.now() - t0).toBeLessThan(3_000);
	}, 20_000);
});

/* ------------------------------------------------------------------------------------------ */

function mulberry32(seed: number) {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

/** Plays over three years, crowded around midnights, new years and the clock changes of several zones. */
function randomPlays(seed: number, n: number): Play[] {
	const rnd = mulberry32(seed);
	const pick = <T>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];
	const from = Date.UTC(2023, 0, 1);
	const to = Date.UTC(2025, 11, 31);
	const hotspots = [
		Date.UTC(2024, 2, 31, 1),
		Date.UTC(2024, 9, 27, 1),
		Date.UTC(2024, 2, 10, 7),
		Date.UTC(2024, 10, 3, 6),
		Date.UTC(2025, 2, 30, 1),
		Date.UTC(2025, 9, 26, 1),
		Date.UTC(2025, 2, 9, 7),
		Date.UTC(2025, 10, 2, 6),
		Date.UTC(2024, 3, 6, 14),
		Date.UTC(2024, 8, 28, 14),
		at(2024, 1, 1),
		at(2025, 1, 1),
		at(2024, 2, 29, 12),
		at(2024, 6, 3),
		at(2024, 6, 10),
		at(2025, 1, 6),
	];
	const out: Play[] = [];
	for (let i = 0; i < n; i++) {
		const base = rnd() < 0.35 ? pick(hotspots) + (rnd() - 0.5) * 8 * HOUR : from + rnd() * (to - from);
		const t = Math.floor(rnd() * 60);
		const r = rnd();
		out.push({
			ts: Math.round(base / 1000) * 1000,
			ms: pick([0, 4_000, 29_999, 30_000, 45_000, 180_000, 240_000, 600_000, 3_600_000]),
			track: `Song ${t}`,
			artist: `Artist ${t % 9}`,
			album: t % 6 === 0 ? undefined : `Album ${t % 11}`,
			flags: r < 0.2 ? FLAG.skipped : r < 0.3 ? FLAG.estimated : r < 0.4 ? FLAG.shuffle : 0,
			platform: rnd() < 0.2 ? null : pick(["ios", "android", "web"]),
			country: rnd() < 0.2 ? null : pick(["GB", "US"]),
		});
	}
	return out;
}

function bigDataset(n: number): Dataset {
	const rnd = mulberry32(1);
	const plays: Play[] = [];
	const start = Date.UTC(2014, 0, 1);
	let ts = start;
	for (let i = 0; i < n; i++) {
		ts += 30_000 + Math.floor(rnd() * 30 * MIN);
		const t = Math.floor(rnd() * rnd() * 20_000);
		plays.push({
			ts,
			ms: Math.floor(rnd() * 300_000),
			track: `Song ${t}`,
			artist: `Artist ${t % 3_000}`,
			album: `Album ${t % 5_000}`,
			flags: rnd() < 0.2 ? FLAG.skipped : 0,
			platform: "ios",
			country: "GB",
		});
	}
	return datasetOf(plays);
}

function rowsByKey(rows: ReturnType<typeof entityRows>) {
	return Object.fromEntries(
		rows.map((r) => [r.key, [r.streams, r.plays, r.ms, r.skips, r.songs, r.firstTs, r.lastTs]]),
	);
}

/**
 * The same figures, worked out the slow way: every play's local date and hour from a Date, days
 * and buckets as strings and Maps, nothing cached.
 */
function reference(ds: Dataset) {
	const all = Array.from(ds.ts, (ts, i) => {
		const meta = ds.tracks[ds.track[i]];
		return {
			ts,
			ms: ds.ms[i],
			track: ds.track[i],
			artist: meta.a,
			album: meta.al,
			flags: ds.flags[i],
			platform: ds.platform[i],
			country: ds.country[i],
		};
	});
	type P = (typeof all)[0];
	const inRange = (r: H.Range) =>
		all.filter((p) => (r.from === undefined || p.ts >= r.from) && (r.to === undefined || p.ts < r.to));
	const dayNo = (t: number) => {
		const d = new Date(t);
		return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY;
	};
	const midnight = (day: number) => {
		const d = new Date(day * DAY);
		return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()).getTime();
	};
	const isStream = (p: P) => p.ms >= 30_000;
	const detailed = (p: P) => !(p.flags & FLAG.estimated) && p.platform !== UNKNOWN;
	const unknownAlbum = ds.albums.indexOf(UNKNOWN_ALBUM);
	const bucketOf = (t: number, b: Bucket) => {
		const d = new Date(t);
		if (b === "day") return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
		if (b === "week") return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)).getTime();
		if (b === "month") return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
		return new Date(d.getFullYear(), 0, 1).getTime();
	};
	const after = (t: number, b: Bucket) => {
		const d = new Date(t);
		if (b === "year") return new Date(d.getFullYear() + 1, 0, 1).getTime();
		if (b === "month") return new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime();
		return new Date(d.getFullYear(), d.getMonth(), d.getDate() + (b === "week" ? 7 : 1)).getTime();
	};
	const filled = <T extends { t: number }>(
		ps: P[],
		b: Bucket,
		make: (t: number) => T,
		add: (row: T, p: P) => void,
	): T[] => {
		if (!ps.length) return [];
		const rows = new Map<number, T>();
		for (const p of ps) {
			const k = bucketOf(p.ts, b);
			const row = rows.get(k) ?? make(k);
			add(row, p);
			rows.set(k, row);
		}
		const out: T[] = [];
		for (let t = bucketOf(ps[0].ts, b); t <= bucketOf(ps[ps.length - 1].ts, b); t = after(t, b))
			out.push(rows.get(t) ?? make(t));
		return out;
	};

	function summary(r: H.Range, now: number): H.Summary {
		const ps = inRange(r);
		const days = [...new Set(ps.map((p) => dayNo(p.ts)))].sort((a, b) => a - b);
		let longest: H.Summary["longestStreak"] = { days: 0, start: null, end: null };
		for (let i = 0; i < days.length; i++) {
			let j = i;
			while (j + 1 < days.length && days[j + 1] === days[j] + 1) j++;
			if (j - i + 1 > longest.days) longest = { days: j - i + 1, start: midnight(days[i]), end: midnight(days[j]) };
			i = j;
		}
		let current = 0;
		if (days.length && dayNo(now) - days[days.length - 1] <= 1) {
			current = 1;
			while (days.length - 1 - current >= 0 && days[days.length - current] - days[days.length - 1 - current] === 1)
				current++;
		}
		const det = ps.filter(detailed);
		const totalMs = sum(ps.map((p) => p.ms));
		return {
			totalMs,
			plays: ps.length,
			streams: ps.filter(isStream).length,
			uniqueTracks: new Set(ps.map((p) => p.track)).size,
			uniqueArtists: new Set(ps.map((p) => p.artist)).size,
			uniqueAlbums: new Set(ps.filter((p) => p.album !== unknownAlbum).map((p) => `${p.album}/${p.artist}`)).size,
			activeDays: days.length,
			avgMsPerActiveDay: days.length ? totalMs / days.length : 0,
			firstTs: ps.length ? ps[0].ts : null,
			lastTs: ps.length ? ps[ps.length - 1].ts : null,
			skipRate: det.length ? det.filter((p) => p.flags & FLAG.skipped).length / det.length : null,
			longestStreak: longest,
			currentStreak: current,
			estimatedShare: ps.length ? ps.filter((p) => p.flags & FLAG.estimated).length / ps.length : 0,
		};
	}

	function heatmapDetail(r: H.Range): H.HeatmapDetail {
		const ms = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
		const plays = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
		const weekdayCount = new Array<number>(7).fill(0);
		const ps = inRange(r);
		for (const p of ps) {
			const d = new Date(p.ts);
			const wd = (d.getDay() + 6) % 7;
			ms[wd][d.getHours()] += p.ms;
			if (isStream(p)) plays[wd][d.getHours()]++;
		}
		if (ps.length) {
			for (let day = dayNo(ps[0].ts); day <= dayNo(ps[ps.length - 1].ts); day++)
				weekdayCount[(new Date(midnight(day)).getDay() + 6) % 7]++;
		}
		return { ms, plays, weekdayCount };
	}

	function calendarDays(r: H.Range, now: number): H.CalendarDays | null {
		const ps = inRange(r);
		if (!ps.length) return null;
		const first = r.from !== undefined ? dayNo(r.from) : dayNo(ps[0].ts);
		let last =
			r.to !== undefined ? Math.max(dayNo(r.to - 1), dayNo(ps[ps.length - 1].ts)) : dayNo(ps[ps.length - 1].ts);
		if (r.from !== undefined && r.to === undefined) last = Math.max(last, dayNo(now));
		const ms = new Float64Array(last - first + 1);
		const plays = new Uint32Array(last - first + 1);
		for (const p of ps) {
			ms[dayNo(p.ts) - first] += p.ms;
			if (isStream(p)) plays[dayNo(p.ts) - first]++;
		}
		return { firstDay: first, ms, plays };
	}

	function timeSeries(r: H.Range, b: Bucket): H.SeriesPoint[] {
		return filled(
			inRange(r),
			b,
			(t) => ({ t, ms: 0, plays: 0 }),
			(row, p) => {
				row.ms += p.ms;
				if (isStream(p)) row.plays++;
			},
		);
	}

	function records(r: H.Range): H.Records {
		const ps = inRange(r);
		if (!ps.length) return { biggestDay: null, longestSession: null, obsession: null, sessions: 0, avgSessionMs: 0 };
		const days = new Map<number, { ms: number; perTrack: Map<number, number> }>();
		for (const p of ps) {
			const d = days.get(dayNo(p.ts)) ?? { ms: 0, perTrack: new Map() };
			d.ms += p.ms;
			if (isStream(p)) d.perTrack.set(p.track, (d.perTrack.get(p.track) ?? 0) + 1);
			days.set(dayNo(p.ts), d);
		}
		let biggest: H.Records["biggestDay"] = null;
		let obsession: H.Records["obsession"] = null;
		for (const [day, d] of days) {
			if (!biggest || d.ms > biggest.ms) biggest = { date: midnight(day), ms: d.ms };
			for (const [t, n] of d.perTrack)
				if (!obsession || n > obsession.plays)
					obsession = { track: t, name: ds.tracks[t].n, artist: ds.artists[ds.tracks[t].a], date: midnight(day), plays: n };
		}
		const sessions: { start: number; end: number; ms: number; plays: number }[] = [];
		for (const p of ps) {
			const cur = sessions[sessions.length - 1];
			if (cur && p.ts - p.ms - cur.end <= 30 * MIN) {
				cur.end = p.ts;
				cur.ms += p.ms;
				if (isStream(p)) cur.plays++;
			} else sessions.push({ start: p.ts - p.ms, end: p.ts, ms: p.ms, plays: isStream(p) ? 1 : 0 });
		}
		const longest = sessions.reduce((best, s) => (s.ms > best.ms ? s : best), sessions[0]);
		return {
			biggestDay: biggest,
			longestSession: longest,
			obsession,
			sessions: sessions.length,
			avgSessionMs: sum(sessions.map((s) => s.ms)) / sessions.length,
		};
	}

	function discovery(r: H.Range): H.DiscoveryPoint[] {
		const firstTrack = new Map<number, number>();
		const firstArtist = new Map<number, number>();
		for (const p of all) {
			if (!firstTrack.has(p.track)) firstTrack.set(p.track, p.ts);
			if (!firstArtist.has(p.artist)) firstArtist.set(p.artist, p.ts);
		}
		const firsts = (m: Map<number, number>) =>
			[...m.values()].filter((t) => (r.from === undefined || t >= r.from) && (r.to === undefined || t < r.to));
		const tracks = firsts(firstTrack);
		const artists = firsts(firstArtist);
		return filled(
			inRange(r),
			"month",
			(t) => ({ t, newArtists: 0, newTracks: 0 }),
			() => {},
		).map((row) => ({
			...row,
			newArtists: artists.filter((t) => bucketOf(t, "month") === row.t).length,
			newTracks: tracks.filter((t) => bucketOf(t, "month") === row.t).length,
		}));
	}

	function totalsByTrack(r: H.Range) {
		const rows = new Map<number, { ms: number; plays: number; first: number; last: number }>();
		for (const p of inRange(r)) {
			const row = rows.get(p.track) ?? { ms: 0, plays: 0, first: p.ts, last: p.ts };
			row.ms += p.ms;
			if (isStream(p)) row.plays++;
			row.last = p.ts;
			rows.set(p.track, row);
		}
		return rows;
	}

	function topTracks(r: H.Range, by: H.RankBy) {
		return [...totalsByTrack(r)]
			.sort(
				([ia, a], [ib, b]) =>
					(by === "ms" ? b.ms - a.ms || b.plays - a.plays : b.plays - a.plays || b.ms - a.ms) || ia - ib,
			)
			.map(([i, row]) => [i, row.ms, row.plays, row.first, row.last]);
	}

	function leastPlayed(r: H.Range) {
		return [...totalsByTrack(r)]
			.filter(([, row]) => row.plays === 1)
			.map(([i]) => i)
			.sort((a, b) => a - b);
	}

	function mostSkipped(r: H.Range, minPlays: number): H.SkipRow[] {
		const rows = new Map<number, { plays: number; skips: number }>();
		for (const p of inRange(r).filter(detailed)) {
			const row = rows.get(p.track) ?? { plays: 0, skips: 0 };
			row.plays++;
			if (p.flags & FLAG.skipped) row.skips++;
			rows.set(p.track, row);
		}
		return [...rows]
			.filter(([, row]) => row.plays >= minPlays && row.skips > 0)
			.sort(([ta, a], [tb, b]) => b.skips / b.plays - a.skips / a.plays || b.skips - a.skips || ta - tb)
			.map(([t, row]) => ({
				name: ds.tracks[t].n,
				artist: ds.artists[ds.tracks[t].a],
				plays: row.plays,
				skips: row.skips,
				rate: row.skips / row.plays,
			}));
	}

	const keyOf = (kind: EntityKind, p: P) =>
		kind === "track" ? `t${p.track}` : kind === "artist" ? `a${p.artist}` : `al${p.album}-${p.artist}`;

	function entityRowsRef(kind: EntityKind, r: H.Range) {
		const rows = new Map<
			string,
			{ streams: number; plays: number; ms: number; skips: number; songs: Set<number>; first: number; last: number }
		>();
		for (const p of inRange(r)) {
			if (kind === "album" && p.album === unknownAlbum) continue;
			const k = keyOf(kind, p);
			const row = rows.get(k) ?? { streams: 0, plays: 0, ms: 0, skips: 0, songs: new Set(), first: p.ts, last: p.ts };
			row.plays++;
			if (isStream(p)) row.streams++;
			row.ms += p.ms;
			if (p.flags & FLAG.skipped) row.skips++;
			row.songs.add(p.track);
			row.last = p.ts;
			rows.set(k, row);
		}
		return Object.fromEntries(
			[...rows].map(([k, row]) => [
				k,
				[row.streams, row.plays, row.ms, row.skips, row.songs.size, row.first, row.last],
			]),
		);
	}

	function detail(kind: EntityKind, key: string) {
		const ps = all.filter((p) => keyOf(kind, p) === key);
		const bucket = autoBucket(ps[ps.length - 1].ts - ps[0].ts);
		const series = filled(
			ps,
			bucket,
			(t) => ({ t, streams: 0, ms: 0 }),
			(row, p) => {
				row.ms += p.ms;
				if (isStream(p)) row.streams++;
			},
		).slice(0, 600);
		const perDay = new Map<number, { streams: number; ms: number }>();
		for (const p of ps) {
			const d = perDay.get(dayNo(p.ts)) ?? { streams: 0, ms: 0 };
			d.ms += p.ms;
			if (isStream(p)) d.streams++;
			perDay.set(dayNo(p.ts), d);
		}
		let best: { t: number; streams: number; ms: number } | null = null;
		for (const [day, d] of perDay)
			if (!best || d.streams > best.streams || (d.streams === best.streams && d.ms > best.ms))
				best = { t: midnight(day), ...d };
		const det = ps.filter(detailed);
		return {
			series,
			bucket,
			bestDay: best,
			days: perDay.size,
			skipRate: det.length ? det.filter((p) => p.flags & FLAG.skipped).length / det.length : null,
			recent: ps
				.slice(-8)
				.reverse()
				.map((p) => p.ts),
			first: ps[0].ts,
		};
	}

	function windowTotalsRef(w: { from: number; to: number }) {
		const ps = inRange(w);
		return {
			plays: ps.length,
			streams: ps.filter(isStream).length,
			ms: sum(ps.map((p) => p.ms)),
			songs: new Set(ps.map((p) => p.track)).size,
			artists: new Set(ps.map((p) => p.artist)).size,
			skipped: ps.filter((p) => p.flags & FLAG.skipped).length,
		};
	}

	return {
		summary,
		heatmapDetail,
		calendarDays,
		timeSeries,
		records,
		discovery,
		topTracks,
		leastPlayed,
		mostSkipped,
		entityRows: entityRowsRef,
		detail,
		windowTotals: windowTotalsRef,
	};
}
