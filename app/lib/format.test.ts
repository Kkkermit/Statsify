import { describe, expect, it } from "vitest";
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
	pluralize,
	wholePercents,
} from "./format";

const local = (y: number, m: number, d: number) => new Date(y, m, d).getTime();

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
	});

	it("splits a whole into percentages that add up to 100", () => {
		expect(wholePercents([7, 1])).toEqual([87, 13]);
		expect(wholePercents([199, 1])).toEqual([99, 1]);
		expect(wholePercents([1, 1, 1])).toEqual([34, 33, 33]);
		expect(wholePercents([1, 0])).toEqual([100, 0]);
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

describe("times from outside", () => {
	const now = Date.UTC(2026, 5, 1, 12);

	it("calls a time just ahead of the clock 'now', not 'in 5 minutes'", () => {
		expect(formatRelative(now + 5 * 60_000, now)).toBe(formatRelative(now, now));
		expect(formatAgo(now + 3_600_000, now)).toBe(formatRelative(now, now));
		expect(formatRelative(now - 5 * 60_000, now)).toMatch(/5/);
	});

	it("shows nothing for a time that isn't one, rather than throwing", () => {
		expect(formatDate(Number.NaN)).toBe("");
		expect(formatDate(new Date("not a date"))).toBe("");
		expect(formatRelative(Number.NaN, now)).toBe("");
		expect(formatAgo(Number.NaN, now)).toBe("");
		expect(dayLabel(new Date(Number.NaN))).toBe("");
	});
});
