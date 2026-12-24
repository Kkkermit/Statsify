import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { emptyDataset, type Dataset } from "../history/dataset";
import { onThisDay, thisWeek } from "./widgets";

const MIN = 60_000;

interface Play {
	ts: number;
	ms: number;
	track: string;
	artist: string;
	image?: string;
}

/** A dataset holding exactly these plays, interned the way the builder does. */
function datasetOf(plays: Play[]): Dataset {
	const ds = emptyDataset("me");
	const sorted = [...plays].sort((a, b) => a.ts - b.ts);
	const artists = new Map<string, number>();
	const tracks = new Map<string, number>();
	ds.albums.push("Album");
	ds.ts = new Float64Array(sorted.length);
	ds.ms = new Uint32Array(sorted.length);
	ds.track = new Uint32Array(sorted.length);
	ds.flags = new Uint8Array(sorted.length);
	ds.platform = new Uint8Array(sorted.length);
	ds.country = new Uint8Array(sorted.length);
	sorted.forEach((p, i) => {
		let a = artists.get(p.artist);
		if (a === undefined) {
			a = ds.artists.length;
			ds.artists.push(p.artist);
			artists.set(p.artist, a);
		}
		const key = `${p.track}\u0001${p.artist}`;
		let t = tracks.get(key);
		if (t === undefined) {
			t = ds.tracks.length;
			ds.tracks.push({ n: p.track, a, al: 0, u: `spotify:track:${t}`, ...(p.image ? { i: p.image } : {}) });
			tracks.set(key, t);
		}
		ds.ts[i] = p.ts;
		ds.ms[i] = p.ms;
		ds.track[i] = t;
	});
	return ds;
}

const at = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();

// Daylight saving moves midnight against UTC: the days must still be the local calendar's.
for (const zone of ["Europe/London", "America/New_York", "Asia/Kolkata", "Pacific/Auckland"]) {
	describe(zone, () => {
		beforeAll(() => {
			vi.stubEnv("TZ", zone);
		});
		afterAll(() => {
			vi.unstubAllEnvs();
		});

		describe("thisWeek", () => {
			// Wednesday 2 April 2025, 15:00: the week began on Monday 31 March. In London and New York the
			// clocks went forward the Sunday (or two) before.
			const now = () => at(2025, 4, 2, 15);

			it("adds up Monday to now, day by day, and leaves the days to come empty", () => {
				const ds = datasetOf([
					// Sunday, the week before: not this week.
					{ ts: at(2025, 3, 30, 23, 59), ms: 5 * MIN, track: "Late", artist: "B" },
					{ ts: at(2025, 3, 31, 0, 1), ms: 3 * MIN, track: "Song", artist: "A" },
					{ ts: at(2025, 3, 31, 9), ms: 10_000, track: "Skip", artist: "C" },
					{ ts: at(2025, 4, 1, 12), ms: 4 * MIN, track: "Song", artist: "A" },
					{ ts: at(2025, 4, 2, 14, 59), ms: 2 * MIN, track: "Late", artist: "B" },
					// Later today: not played yet.
					{ ts: at(2025, 4, 2, 15, 30), ms: 9 * MIN, track: "Later", artist: "D" },
				]);
				const week = thisWeek(ds, now());
				expect(week.from).toBe(at(2025, 3, 31));
				expect(week.ms).toBe(9 * MIN + 10_000);
				expect(week.streams).toBe(3);
				expect(week.tracks).toBe(3);
				expect(week.artists).toBe(3);
				expect(week.topTrack).toMatchObject({ name: "Song", artist: "A", ms: 7 * MIN, streams: 2 });
				expect(week.topArtist).toEqual({ name: "A", ms: 7 * MIN });
				expect(week.days).toEqual([3 * MIN + 10_000, 4 * MIN, 2 * MIN, null, null, null, null]);
			});

			it("compares with the same days of last week, up to the same time of day", () => {
				const ds = datasetOf([
					{ ts: at(2025, 3, 24, 10), ms: 6 * MIN, track: "Song", artist: "A" },
					{ ts: at(2025, 3, 26, 14, 59), ms: 2 * MIN, track: "Song", artist: "A" },
					// Last Wednesday after 15:00, and last Thursday: further into the week than today is.
					{ ts: at(2025, 3, 26, 16), ms: 30 * MIN, track: "Song", artist: "A" },
					{ ts: at(2025, 3, 27, 10), ms: 30 * MIN, track: "Song", artist: "A" },
					{ ts: at(2025, 4, 1, 10), ms: 1 * MIN, track: "Song", artist: "A" },
				]);
				const week = thisWeek(ds, now());
				expect(week.previous).toEqual({ ms: 8 * MIN, streams: 2 });
				expect(week.ms).toBe(1 * MIN);
			});

			it("starts on Monday when today is a Monday or a Sunday", () => {
				expect(thisWeek(datasetOf([]), at(2025, 3, 31, 8)).from).toBe(at(2025, 3, 31));
				expect(thisWeek(datasetOf([]), at(2025, 4, 6, 23)).from).toBe(at(2025, 3, 31));
				expect(thisWeek(datasetOf([]), at(2025, 4, 6, 23)).days.every((d) => d === 0)).toBe(true);
			});

			it("is empty, not broken, with no plays", () => {
				const week = thisWeek(datasetOf([]), now());
				expect(week).toMatchObject({ ms: 0, streams: 0, tracks: 0, artists: 0, topTrack: null, topArtist: null });
			});
		});

		describe("onThisDay", () => {
			it("finds today's date in earlier years, newest first, with the song played longest", () => {
				const ds = datasetOf([
					{ ts: at(2021, 6, 14, 9), ms: 3 * MIN, track: "Old", artist: "A", image: "https://i.scdn.co/image/a" },
					{ ts: at(2023, 6, 14, 0, 5), ms: 2 * MIN, track: "Night", artist: "B" },
					{ ts: at(2023, 6, 14, 23, 55), ms: 4 * MIN, track: "Day", artist: "C" },
					{ ts: at(2023, 6, 14, 12), ms: 1 * MIN, track: "Night", artist: "B" },
					// The days either side don't count.
					{ ts: at(2023, 6, 13, 23, 59), ms: 60 * MIN, track: "Before", artist: "D" },
					{ ts: at(2023, 6, 15, 0, 1), ms: 60 * MIN, track: "After", artist: "D" },
					// Today itself is not "on this day".
					{ ts: at(2025, 6, 14, 8), ms: 60 * MIN, track: "Today", artist: "E" },
				]);
				const days = onThisDay(ds, at(2025, 6, 14, 18));
				expect(days.map((d) => d.year)).toEqual([2023, 2021]);
				expect(days[0]).toMatchObject({ date: at(2023, 6, 14), ms: 7 * MIN, streams: 3 });
				expect(days[0].top).toMatchObject({ name: "Day", artist: "C", ms: 4 * MIN, streams: 1 });
				expect(days[1].top).toMatchObject({ name: "Old", image: "https://i.scdn.co/image/a", uri: expect.any(String) });
			});

			it("keeps to the limit, and finds 29 February only in leap years", () => {
				const plays: Play[] = [];
				for (let y = 2010; y < 2024; y++)
					plays.push({ ts: at(y, 2, 28, 12), ms: MIN, track: `Song ${y}`, artist: "A" });
				plays.push({ ts: at(2020, 2, 29, 12), ms: MIN, track: "Leap", artist: "A" });
				const ds = datasetOf(plays);
				expect(onThisDay(ds, at(2024, 2, 28, 12), 3).map((d) => d.year)).toEqual([2023, 2022, 2021]);
				const leap = onThisDay(ds, at(2024, 2, 29, 12));
				expect(leap.map((d) => [d.year, d.top.name])).toEqual([[2020, "Leap"]]);
			});

			it("is empty with no history", () => {
				expect(onThisDay(datasetOf([]), at(2025, 6, 14))).toEqual([]);
			});
		});
	});
}
