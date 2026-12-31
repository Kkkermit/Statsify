import type { Bucket } from "../../analytics/calendar";
import { formatDate, wallTime } from "../../lib/format";

const monthYear = new Intl.DateTimeFormat(undefined, { month: "short", year: "2-digit", calendar: "gregory", timeZone: "UTC" });

/**
 * A month on an axis that spans years: "Oct ’23". Plain "Oct 23" is how day axes label the 23rd of October, so the
 * year gets its apostrophe where the language puts the month first.
 */
export function monthTick(date: number | Date): string {
	const t = wallTime(Number(date));
	const parts = monthYear.formatToParts(t);
	const month = parts.find((p) => p.type === "month");
	const year = parts.find((p) => p.type === "year");
	if (month && year && parts.indexOf(month) < parts.indexOf(year)) return `${month.value} ’${year.value}`;
	return monthYear.format(t);
}

/** For tooltips and tables: "Week of 3 Mar 2026". */
export const BUCKET_LABEL: Record<Bucket, (t: number) => string> = {
	day: (t) => formatDate(t, { day: "numeric", month: "short", year: "numeric" }),
	week: (t) => `Week of ${formatDate(t, { day: "numeric", month: "short", year: "numeric" })}`,
	month: (t) => formatDate(t, { month: "long", year: "numeric" }),
	year: (t) => String(new Date(t).getFullYear()),
};

/** In a sentence: "on 3 Mar 2026", "in the week of 3 Mar 2026", "in March 2026". */
export const inBucket = (bucket: Bucket, t: number): string =>
	bucket === "day" ? `on ${BUCKET_LABEL.day(t)}` : bucket === "week" ? `in the week of ${BUCKET_LABEL.day(t)}` : `in ${BUCKET_LABEL[bucket](t)}`;

/** For axis labels. */
export const BUCKET_TICK: Record<Bucket, (t: number) => string> = {
	day: (t) => formatDate(t, { day: "numeric", month: "short" }),
	week: (t) => formatDate(t, { day: "numeric", month: "short" }),
	month: monthTick,
	year: (t) => String(new Date(t).getFullYear()),
};
