import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { datasetOf, type TestPlay } from "../history/dataset.testdata";
import { onThisDay, thisWeek } from "./widgets";

const MIN = 60_000;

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
					{ ts: at(2025, 3, 30, 23, 59), ms: 5 * MIN, track: "Late", artist: "B" },
					{ ts: at(2025, 3, 31, 0, 1), ms: 3 * MIN, track: "Song", artist: "A" },
					{ ts: at(2025, 3, 31, 9), ms: 10_000, track: "Skip", artist: "C" },
					{ ts: at(2025, 4, 1, 12), ms: 4 * MIN, track: "Song", artist: "A" },
					{ ts: at(2025, 4, 2, 14, 59), ms: 2 * MIN, track: "Late", artist: "B" },
					{ ts: at(2025, 4, 2, 15, 30), ms: 9 * MIN, track: "Later", artist: "D" },
				]);
				const week = thisWeek(ds, now());
				expect(week.from).toBe(at(2025, 3, 31));
				expect(week.ms).toBe(9 * MIN + 10_000);
				expect(week.streams).toBe(3);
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

			it("compares by the clock on the wall across a clock change", () => {
				// The Sundays the clocks change in London, New York and Auckland, against 14:30 and 15:30 the Sunday before.
				for (const [m, d] of [[3, 30], [10, 26], [3, 9], [11, 2], [4, 6], [9, 28]]) {
					const ds = datasetOf([
						{ ts: at(2025, m, d - 7, 14, 30), ms: 2 * MIN, track: "Song", artist: "A" },
						{ ts: at(2025, m, d - 7, 15, 30), ms: 30 * MIN, track: "Song", artist: "A" },
						{ ts: at(2025, m, d, 9), ms: 1 * MIN, track: "Song", artist: "A" },
					]);
					expect(thisWeek(ds, at(2025, m, d, 15)).previous, `${d}/${m}`).toEqual({ ms: 2 * MIN, streams: 1 });
				}
			});

			it("starts on Monday when today is a Monday or a Sunday", () => {
				expect(thisWeek(datasetOf([]), at(2025, 3, 31, 8)).from).toBe(at(2025, 3, 31));
				expect(thisWeek(datasetOf([]), at(2025, 4, 6, 23)).from).toBe(at(2025, 3, 31));
				expect(thisWeek(datasetOf([]), at(2025, 4, 6, 23)).days.every((d) => d === 0)).toBe(true);
			});

			it("is empty, not broken, with no plays", () => {
				const week = thisWeek(datasetOf([]), now());
				expect(week).toMatchObject({ ms: 0, streams: 0, topTrack: null, topArtist: null });
			});
		});

		describe("onThisDay", () => {
			it("finds today's date in earlier years, newest first, with the song played longest", () => {
				const ds = datasetOf([
					{ ts: at(2021, 6, 14, 9), ms: 3 * MIN, track: "Old", artist: "A", image: "https://i.scdn.co/image/a" },
					{ ts: at(2023, 6, 14, 0, 5), ms: 2 * MIN, track: "Night", artist: "B" },
					{ ts: at(2023, 6, 14, 23, 55), ms: 4 * MIN, track: "Day", artist: "C" },
					{ ts: at(2023, 6, 14, 12), ms: 1 * MIN, track: "Night", artist: "B" },
					{ ts: at(2023, 6, 13, 23, 59), ms: 60 * MIN, track: "Before", artist: "D" },
					{ ts: at(2023, 6, 15, 0, 1), ms: 60 * MIN, track: "After", artist: "D" },
					{ ts: at(2025, 6, 14, 8), ms: 60 * MIN, track: "Today", artist: "E" },
				]);
				const days = onThisDay(ds, at(2025, 6, 14, 18));
				expect(days.map((d) => d.year)).toEqual([2023, 2021]);
				expect(days[0]).toMatchObject({ date: at(2023, 6, 14), ms: 7 * MIN, streams: 3 });
				expect(days[0].top).toMatchObject({ name: "Day", artist: "C", ms: 4 * MIN, streams: 1 });
				expect(days[1].top).toMatchObject({ name: "Old", image: "https://i.scdn.co/image/a", uri: expect.any(String) });
			});

			it("keeps to the limit, and finds 29 February only in leap years", () => {
				const plays: TestPlay[] = [];
				for (let y = 2010; y < 2024; y++)
					plays.push({ ts: at(y, 2, 28, 12), ms: MIN, track: `Song ${y}`, artist: "A" });
				plays.push({ ts: at(2020, 2, 29, 12), ms: MIN, track: "Leap", artist: "A" });
				const ds = datasetOf(plays);
				expect(onThisDay(ds, at(2024, 2, 28, 12)).map((d) => d.year)).toEqual([2023, 2022, 2021, 2020, 2019]);
				const leap = onThisDay(ds, at(2024, 2, 29, 12));
				expect(leap.map((d) => [d.year, d.top.name])).toEqual([[2020, "Leap"]]);
			});

			it("is empty with no history", () => {
				expect(onThisDay(datasetOf([]), at(2025, 6, 14))).toEqual([]);
			});
		});
	});
}
