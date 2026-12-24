const numberFmt = new Intl.NumberFormat(undefined);
const compactFmt = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });
const percentFmt = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 0 });

export function formatNumber(n: number): string {
	return numberFmt.format(Math.round(n));
}

const averageFmt = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });

/** An average: "0.4", "3.5", "12". A tenth matters below 10, where rounding hides it ("0 a day"). */
export function formatAverage(n: number): string {
	return Math.abs(n) < 10 ? averageFmt.format(n) : formatNumber(n);
}

/** 1,284 / 12.9K / 4.2M — compact above 10,000 so stat tiles stay short. */
export function formatCompact(n: number): string {
	return Math.abs(n) < 10_000 ? formatNumber(n) : compactFmt.format(n);
}

export function formatPercent(ratio: number): string {
	return percentFmt.format(Number.isFinite(ratio) ? ratio : 0);
}

/** Track length: 3:07, 1:02:45 */
export function formatDuration(ms: number): string {
	const totalSeconds = Math.max(0, Math.floor(ms / 1000));
	const hours = Math.floor(totalSeconds / 3600);
	const minutes = Math.floor((totalSeconds % 3600) / 60);
	const seconds = totalSeconds % 60;
	const ss = seconds.toString().padStart(2, "0");
	return hours > 0 ? `${hours}:${minutes.toString().padStart(2, "0")}:${ss}` : `${minutes}:${ss}`;
}

/** Listening time in words: "< 1 min", "45 min", "3 h 12 min", "2 d 4 h", "1,204 d" */
export function formatListening(ms: number): string {
	if (!(ms > 0)) return "0 min";
	const minutes = Math.round(ms / 60000);
	// A 20 s skip is some listening, not none.
	if (minutes < 1) return "< 1 min";
	if (minutes < 60) return `${minutes} min`;
	const hours = Math.floor(minutes / 60);
	const restMinutes = minutes % 60;
	if (hours < 48) return restMinutes ? `${hours} h ${restMinutes} min` : `${hours} h`;
	const days = formatNumber(Math.floor(hours / 24));
	const restHours = hours % 24;
	return restHours ? `${days} d ${restHours} h` : `${days} d`;
}

/** The minutes under a formatListening() figure: "1 minute", "1,204 minutes", and "< 1 minute" where it says "< 1 min". */
export function formatMinutes(ms: number): string {
	return ms > 0 && ms < 30_000 ? "< 1 minute" : pluralize(ms > 0 ? ms / 60_000 : 0, "minute");
}

/**
 * Whole percentages of the parts of a total that add up to exactly 100 (largest remainder), for
 * parts shown side by side: rounding each alone turns 87.5 % and 12.5 % into 88 % and 13 %. A tie
 * goes to the smaller part, which rounding down would distort most (and which keeps the figure it
 * has when shown alone, as a skip rate is).
 */
export function wholePercents(values: number[]): number[] {
	const parts = values.map((v) => (Number.isFinite(v) && v > 0 ? v : 0));
	const total = parts.reduce((a, b) => a + b, 0);
	if (!total) return parts.map(() => 0);
	const exact = parts.map((v) => (v / total) * 100);
	const out = exact.map(Math.floor);
	const order = exact.map((_, i) => i).sort((a, b) => exact[b] - out[b] - (exact[a] - out[a]) || parts[a] - parts[b] || a - b);
	let left = 100 - out.reduce((a, b) => a + b, 0);
	for (const i of order) {
		if (left-- <= 0) break;
		out[i]++;
	}
	return out;
}

const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });

/** Local calendar days from `a` to `b` (rounded: a day the clocks change is 23 or 25 hours). */
function calendarDaysBetween(a: number, b: number): number {
	const day = (t: number) => {
		const d = new Date(t);
		return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
	};
	return Math.round((day(b) - day(a)) / 86_400_000);
}

/** How long ago something happened. A time ahead of the clock (a device clock running slow) is "now". */
export function formatRelative(date: Date | number, now = Date.now()): string {
	const t = typeof date === "number" ? date : date.getTime();
	if (!Number.isFinite(t)) return "";
	const diffSec = Math.min(0, Math.round((t - now) / 1000));
	const abs = Math.abs(diffSec);
	if (abs < 60) return rtf.format(diffSec, "second");
	if (abs < 3600) return rtf.format(Math.round(diffSec / 60), "minute");
	if (abs < 86400) return rtf.format(Math.round(diffSec / 3600), "hour");
	// Days by the calendar: 36 hours before Tuesday 8 AM is Sunday evening, not "yesterday".
	if (abs < 86400 * 7) return rtf.format(-calendarDaysBetween(t, now), "day");
	return formatDate(t);
}

/** How long ago, in words that stay useful for old dates: "3 days ago", "5 months ago", "2 years ago". */
export function formatAgo(t: number, now = Date.now()): string {
	if (!Number.isFinite(t)) return "";
	const days = Math.floor((now - t) / 86_400_000);
	if (days < 7) return formatRelative(t, now);
	if (days < 60) return rtf.format(-Math.round(days / 7), "week");
	const months = (new Date(now).getFullYear() - new Date(t).getFullYear()) * 12 + new Date(now).getMonth() - new Date(t).getMonth();
	if (months < 24) return rtf.format(-Math.max(2, months), "month");
	return rtf.format(-Math.floor(months / 12), "year");
}

const dateFormats = new Map<string, Intl.DateTimeFormat>();

/** A date in the user's locale; "" for an invalid one (Intl throws on those, and times come from outside). */
export function formatDate(date: Date | number, opts: Intl.DateTimeFormatOptions = { dateStyle: "medium" }): string {
	if (!Number.isFinite(typeof date === "number" ? date : date.getTime())) return "";
	// Building a formatter is slow next to using one; lists and calendars format hundreds of dates.
	const key = JSON.stringify(opts);
	let f = dateFormats.get(key);
	if (!f) {
		f = new Intl.DateTimeFormat(undefined, opts);
		if (dateFormats.size > 64) dateFormats.clear();
		dateFormats.set(key, f);
	}
	return f.format(date);
}

/** Spotify release dates are calendar dates ("1999", "1999-03", "1999-03-04"), not instants. */
export function formatReleaseDate(value: string): string {
	const [y, m, d] = value.split("-").map((n) => Number.parseInt(n, 10));
	if (!Number.isFinite(y)) return value;
	if (!m || !Number.isFinite(m)) return String(y);
	if (!d || !Number.isFinite(d)) return formatDate(new Date(y, m - 1, 1), { month: "long", year: "numeric" });
	return formatDate(new Date(y, m - 1, d));
}

export function formatTime(date: Date | number): string {
	return formatDate(date, { hour: "numeric", minute: "2-digit" });
}

/** A time to come: "at 3:42 PM", "tomorrow at 9:15 AM", or further off "on Saturday, 9:15 AM". */
export function formatWhen(t: number, now = Date.now()): string {
	const day = (x: number) => new Date(x).toDateString();
	if (day(t) === day(now)) return `at ${formatTime(t)}`;
	if (day(t) === day(new Date(now).setDate(new Date(now).getDate() + 1))) return `tomorrow at ${formatTime(t)}`;
	return `on ${formatDate(t, { weekday: "long", hour: "numeric", minute: "2-digit" })}`;
}

export function dayLabel(date: Date, now = Date.now()): string {
	const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
	const diff = Math.round((startOfDay(new Date(now)) - startOfDay(date)) / 86400000);
	if (diff === 0) return "Today";
	if (diff === 1) return "Yesterday";
	if (diff < 7) return formatDate(date, { weekday: "long" });
	return formatDate(date, { weekday: "short", day: "numeric", month: "short", year: "numeric" });
}

export function greeting(now = Date.now()): string {
	const h = new Date(now).getHours();
	if (h < 5) return "Up late";
	if (h < 12) return "Good morning";
	if (h < 18) return "Good afternoon";
	return "Good evening";
}

/** "1 play", "2 plays", "12.9K plays" (with `formatCompact`). */
export function pluralize(n: number, one: string, format: (n: number) => string = formatNumber): string {
	return `${format(n)} ${Math.round(n) === 1 ? one : `${one}s`}`;
}

export const WEEKDAYS_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function hourLabel(hour: number): string {
	return formatDate(new Date(2024, 0, 1, hour), { hour: "numeric" });
}

/** A period as a playlist name: "March 2026", "2025", "Mar 2 – Mar 29, 2026", or the label (All time). */
export function formatPeriod(range: { from?: number; to?: number }, label: string): string {
	if (range.from === undefined || range.to === undefined) return label;
	const from = new Date(range.from);
	const end = new Date(range.to);
	const last = new Date(range.to - 1);
	const startsDay = from.getHours() === 0 && from.getMinutes() === 0 && end.getHours() === 0 && end.getMinutes() === 0;
	if (startsDay && from.getDate() === 1 && end.getDate() === 1) {
		if (from.getMonth() === 0 && end.getMonth() === 0 && end.getFullYear() === from.getFullYear() + 1) return String(from.getFullYear());
		if (from.getMonth() === last.getMonth() && from.getFullYear() === last.getFullYear()) return from.toLocaleDateString(undefined, { month: "long", year: "numeric" });
	}
	const day = (d: Date) => formatDate(d.getTime(), { dateStyle: "medium" });
	return day(from) === day(last) ? day(from) : `${day(from)} – ${day(last)}`;
}
