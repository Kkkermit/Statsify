import { afterEach, describe, expect, it, vi } from "vitest";
import {
	dayLabel,
	formatAgo,
	formatAverage,
	formatCompact,
	formatDate,
	formatListening,
	formatMinutes,
	formatPeriod,
	formatRelative,
	formatTime,
	listeningFormat,
	pluralize,
	shortListeningFormat,
	wholePercents,
} from "./format";
import { monthTick } from "../components/charts/bucketLabels";

const local = (y: number, m: number, d: number) => new Date(y, m, d).getTime();

describe("a time zone that changes while the app runs", () => {
	afterEach(() => {
		vi.unstubAllEnvs();
	});

	it("shows dates and times in the zone the device is in now", () => {
		const t = Date.UTC(2025, 0, 8, 23, 30);
		const midnight = () => new Date(2025, 0, 9).getTime();
		const day = { weekday: "short", day: "numeric", month: "short" } as const;
		for (const [zone, time, date] of [
			["America/New_York", /^6:30\sPM$/, "Wed, Jan 8"],
			["Europe/Paris", /^12:30\sAM$/, "Thu, Jan 9"],
			["Asia/Kolkata", /^5:00\sAM$/, "Thu, Jan 9"],
		] as const) {
			vi.stubEnv("TZ", zone);
			expect(formatTime(t)).toMatch(time);
			expect(formatDate(t, day)).toBe(date);
			expect(formatDate(midnight(), day)).toBe("Thu, Jan 9");
			expect(monthTick(new Date(2025, 0, 1))).toBe("Jan ’25");
		}
	});

	it("keeps to a zone that is asked for, and names the one the device is in", () => {
		const t = Date.UTC(2025, 9, 26, 0, 30);
		vi.stubEnv("TZ", "Europe/London");
		expect(formatDate(t, { hour: "numeric", timeZoneName: "short" })).toMatch(/^1\sAM GMT\+1$/);
		expect(formatDate(t + 3_600_000, { hour: "numeric", timeZoneName: "short" })).toMatch(/^1\sAM GMT$/);
		expect(formatDate(t, { hour: "numeric", timeZone: "UTC" })).toMatch(/^12\sAM$/);
	});
});

describe("where the usual calendar isn't the Gregorian one", () => {
	it.each(["th-TH", "fa-IR"])("dates by the months and years that periods and charts count in (%s)", async (locale) => {
		const Real = Intl.DateTimeFormat;
		vi.spyOn(Intl, "DateTimeFormat").mockImplementation(function (_, options) {
			return new Real(locale, options);
		} as typeof Intl.DateTimeFormat);
		vi.resetModules();
		const format = await import("./format");
		const { monthTick } = await import("../components/charts/bucketLabels");
		const [from, to] = [new Date(2024, 3, 1), new Date(2024, 4, 1)];
		const april = new Real(locale, { month: "long", calendar: "gregory" }).format(from);
		const [year, short] = [2024, 24].map((n) => new Intl.NumberFormat(locale, { useGrouping: false }).format(n));
		expect(format.formatDate(from, { month: "long", year: "numeric" })).toContain(april);
		expect(format.formatDate(from)).toContain(year);
		expect(monthTick(from)).toContain(`’${short}`);
		expect(format.formatPeriod({ from: from.getTime(), to: to.getTime() }, "")).toBe(format.formatDate(from, { month: "long", year: "numeric" }));
	});
});

describe("period names", () => {
	it("names whole months and years the way people say them", () => {
		expect(formatPeriod({ from: local(2026, 2, 1), to: local(2026, 3, 1) }, "Custom")).toMatch(/March.*2026/);
		expect(formatPeriod({ from: local(2025, 0, 1), to: local(2026, 0, 1) }, "Custom")).toBe("2025");
		// December runs into the next year.
		expect(formatPeriod({ from: local(2025, 11, 1), to: local(2026, 0, 1) }, "Custom")).toMatch(/December.*2025/);
	});

	it("gives other periods their dates, and open-ended ones their label", () => {
		const span = formatPeriod({ from: local(2026, 2, 2), to: local(2026, 2, 30) }, "Custom");
		expect(span).toMatch(/2.*–.*29/);
		expect(formatPeriod({ from: local(2026, 2, 2), to: local(2026, 2, 3) }, "Custom")).not.toContain("–");
		expect(formatPeriod({}, "All time")).toBe("All time");
	});
});

describe("listening time", () => {
	it("says when there was some listening, however little", () => {
		expect(formatListening(0)).toBe("0 min");
		expect(formatListening(20_000)).toBe("< 1 min");
		expect(formatListening(30_000)).toBe("1 min");
		expect(formatListening(Number.NaN)).toBe("0 min");
		expect(formatListening(47 * 3_600_000 + 59 * 60_000)).toBe("47 h 59 min");
		expect(formatListening(48 * 3_600_000)).toBe("2 d");
	});

	it("says the minutes under it the same way", () => {
		expect(formatMinutes(0)).toBe("0 minutes");
		expect(formatMinutes(Number.NaN)).toBe("0 minutes");
		expect(formatMinutes(20_000)).toBe("< 1 minute");
		expect(formatMinutes(30_000)).toBe("1 minute");
		expect(formatMinutes(90 * 60_000)).toBe("90 minutes");
	});

	it("keeps to hours in a list whose longest would be in days", () => {
		const hour = 3_600_000;
		const list = (hours: number[]) => hours.map((h) => listeningFormat(Math.max(...hours) * hour)(h * hour));
		expect(list([1_204.4, 134, 40.1, 9.34, 0.5, 0.01])).toEqual([`${(1_204).toLocaleString()} h`, "134 h", "40 h", "9.3 h", "0.5 h", "< 0.1 h"]);
		expect(list([47.5, 2, 0.75])).toEqual(["47 h 30 min", "2 h", "45 min"]);
		// It would round to "2 d".
		expect(list([48 - 1 / 240, 2])).toEqual(["48 h", "2 h"]);
	});

	it("keeps to one unit above a chart's columns", () => {
		const list = (minutes: number[]) => minutes.map((m) => shortListeningFormat(Math.max(...minutes) * 60_000)(m * 60_000));
		expect(list([45, 5])).toEqual(["45 min", "5 min"]);
		expect(list([600, 96, 3])).toEqual(["10 h", "1.6 h", "0.1 h"]);
	});

	it("groups the digits of a lifetime's days", () => {
		expect(formatListening(1_204 * 86_400_000 + 3 * 3_600_000)).toBe(`${(1_204).toLocaleString()} d 3 h`);
	});
});

describe("counts in words", () => {
	it("uses the singular for one only", () => {
		expect(pluralize(0, "play")).toBe("0 plays");
		expect(pluralize(1, "play")).toBe("1 play");
		expect(pluralize(2, "stream")).toBe("2 streams");
		expect(pluralize(1_000, "minute")).toBe(`${(1_000).toLocaleString()} minutes`);
		expect(pluralize(12_900, "play", formatCompact)).toBe(`${formatCompact(12_900)} plays`);
	});

	it("keeps a tenth in small averages, where rounding would hide it", () => {
		expect(formatAverage(0.4)).toBe("0.4");
		expect(formatAverage(1.25)).toBe("1.3");
		expect(formatAverage(3)).toBe("3");
		expect(formatAverage(12.6)).toBe("13");
		expect(formatAverage(0)).toBe("0");
		expect(formatAverage(0.01)).toBe("< 0.1");
	});

	it("splits a whole into percentages that add up to 100", () => {
		expect(wholePercents([7, 1])).toEqual([87, 13]);
		expect(wholePercents([199, 1])).toEqual([99, 1]);
		expect(wholePercents([1, 1, 1])).toEqual([34, 33, 33]);
		expect(wholePercents([1, 0])).toEqual([100, 0]);
		// 12.4 % stays 12 %, as the skip rate shows it, though its remainder is the largest.
		expect(wholePercents([473, 403, 124])).toEqual([48, 40, 12]);
		expect(wholePercents([0, 0])).toEqual([0, 0]);
		expect(wholePercents([2, 1, 1, 1, 1, 1, 1]).reduce((a, b) => a + b, 0)).toBe(100);
	});
});

describe("how long ago", () => {
	it("counts days by the calendar: Sunday evening is two days before Tuesday morning, not yesterday", () => {
		const tuesday = new Date(2026, 5, 2, 8).getTime();
		const days = (n: number) => new Intl.RelativeTimeFormat(undefined, { numeric: "auto" }).format(-n, "day");
		expect(formatRelative(new Date(2026, 4, 31, 20).getTime(), tuesday)).toBe(days(2));
		expect(formatRelative(new Date(2026, 5, 1, 7).getTime(), tuesday)).toBe(days(1));
		expect(formatRelative(new Date(2026, 4, 27, 9).getTime(), tuesday)).toBe(days(6));
		expect(formatAgo(new Date(2026, 4, 31, 20).getTime(), tuesday)).toBe(days(2));
	});
});

describe("formatAgo over months and years", () => {
	it("counts only months that have passed in full", () => {
		const ago = (from: Date, to: Date) => formatAgo(from.getTime(), to.getTime());
		// A month short of two years, whatever the month numbers say.
		expect(ago(new Date(2024, 0, 31), new Date(2026, 0, 2))).toBe("23 months ago");
		expect(ago(new Date(2024, 0, 31), new Date(2026, 0, 31, 12))).toBe("2 years ago");
		expect(ago(new Date(2025, 0, 31), new Date(2025, 4, 1))).toBe("3 months ago");
		expect(ago(new Date(2015, 6, 20), new Date(2025, 6, 19))).toBe("9 years ago");
	});
});

describe("times from outside", () => {
	const now = Date.UTC(2026, 5, 1, 12);

	it("calls a time just ahead of the clock 'now', not 'in 5 minutes'", () => {
		expect(formatRelative(now + 5 * 60_000, now)).toBe(formatRelative(now, now));
		expect(formatAgo(now + 3_600_000, now)).toBe(formatRelative(now, now));
		expect(formatRelative(now - 5 * 60_000, now)).toMatch(/5/);
	});

	it("shows nothing for a time that isn't one, rather than throwing", () => {
		expect(formatDate(Number.NaN)).toBe("");
		expect(formatDate(1e308)).toBe("");
		expect(formatDate(new Date("not a date"))).toBe("");
		expect(formatRelative(Number.NaN, now)).toBe("");
		expect(formatAgo(Number.NaN, now)).toBe("");
		expect(dayLabel(new Date(Number.NaN))).toBe("");
	});
});
