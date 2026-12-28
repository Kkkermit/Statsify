/** Calendar days in the user's time zone, and the buckets charts group plays into. DST-safe. */

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

export type Bucket = "day" | "week" | "month" | "year";

/** Weekday of a local day number, Monday = 0 (1970-01-01 was a Thursday). */
export const weekdayOf = (day: number) => (((day + 3) % 7) + 7) % 7;

/** Local calendar day number: days since 1970-01-01 in the user's time zone. */
export function localDay(t: number): number {
	return Math.floor((t - new Date(t).getTimezoneOffset() * 60_000) / DAY);
}

export function dayStart(day: number): number {
	const d = new Date(day * DAY);
	return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()).getTime();
}

/** Whether the calendar had local day `day`. Samoa had no 30 December 2011: its dates give the day after instead. */
export const dayExists = (day: number) => localDay(dayStart(day)) === day;

/** Whether no day came between local days `a` and `b`. */
export const isNextDay = (a: number, b: number) => b - a === 1 || (b - a === 2 && !dayExists(a + 1));

/** The same time on the clock `days` days earlier. 24-hour steps are an hour out when the clocks change in between. */
export function daysEarlier(t: number, days: number): number {
	const d = new Date(t);
	return d.setDate(d.getDate() - days);
}

/** Local midnight at the start of the last `days` days, today the last of them. */
export const startOfLastDays = (now: number, days: number) => dayStart(localDay(now) - days + 1);

/** Start of the bucket containing local day `day`. */
export function bucketOfDay(day: number, bucket: Bucket): number {
	if (bucket === "day") return dayStart(day);
	if (bucket === "week") return dayStart(day - weekdayOf(day));
	const d = new Date(dayStart(day));
	return new Date(d.getFullYear(), bucket === "month" ? d.getMonth() : 0, 1).getTime();
}

export function bucketStart(t: number, bucket: Bucket | "hour"): number {
	if (bucket !== "hour") return bucketOfDay(localDay(t), bucket);
	// Stepped back on the instant: a local clock time is ambiguous in the hour the clocks go back.
	const d = new Date(t);
	return t - ((d.getMinutes() * 60 + d.getSeconds()) * 1000 + d.getMilliseconds());
}

export function nextBucket(t: number, bucket: Bucket | "hour"): number {
	if (bucket === "hour") return t + HOUR;
	const d = new Date(t);
	if (bucket === "year") return new Date(d.getFullYear() + 1, 0, 1).getTime();
	if (bucket === "month") return new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime();
	return new Date(d.getFullYear(), d.getMonth(), d.getDate() + (bucket === "week" ? 7 : 1)).getTime();
}

/** A bucket size that gives a readable number of points for the span. */
export function autoBucket(spanMs: number): Bucket {
	if (spanMs <= 45 * DAY) return "day";
	if (spanMs <= 400 * DAY) return "week";
	if (spanMs <= 8 * 365 * DAY) return "month";
	return "year";
}
