/** Figures for the Overview's This week and On this day widgets. Days are local, and a play counts when it ended. */
import { rangeIndices, type Dataset } from "../history/dataset";
import { dayStart, localDay, weekdayOf } from "./calendar";
import { STREAM_MS } from "./history";

interface WidgetTrack {
	/** Index into `Dataset.tracks`. */
	index: number;
	name: string;
	artist: string;
	uri: string | null;
	image: string | null;
	ms: number;
	streams: number;
}

interface Totals {
	ms: number;
	streams: number;
	/** Listened to longest. */
	topTrack: WidgetTrack | null;
	topArtist: { name: string; ms: number } | null;
}

/** Of the plays in [from, to). */
function totals(ds: Dataset, from: number, to: number): Totals {
	const [s, e] = rangeIndices(ds, from, to);
	let ms = 0;
	let streams = 0;
	const byTrack = new Map<number, { ms: number; streams: number }>();
	const byArtist = new Map<number, number>();
	for (let i = s; i < e; i++) {
		const t = ds.track[i];
		const played = ds.ms[i];
		const stream = played >= STREAM_MS ? 1 : 0;
		ms += played;
		streams += stream;
		const track = byTrack.get(t);
		if (track) {
			track.ms += played;
			track.streams += stream;
		} else byTrack.set(t, { ms: played, streams: stream });
		const a = ds.tracks[t].a;
		byArtist.set(a, (byArtist.get(a) ?? 0) + played);
	}
	let topTrack: WidgetTrack | null = null;
	for (const [index, t] of byTrack) {
		// Ties go to the song with more streams, then to the one played first.
		if (topTrack && (t.ms < topTrack.ms || (t.ms === topTrack.ms && t.streams <= topTrack.streams))) continue;
		const meta = ds.tracks[index];
		topTrack = {
			index,
			name: meta.n,
			artist: ds.artists[meta.a],
			uri: meta.u,
			image: meta.i ?? null,
			ms: t.ms,
			streams: t.streams,
		};
	}
	let topArtist: Totals["topArtist"] = null;
	for (const [a, artistMs] of byArtist)
		if (!topArtist || artistMs > topArtist.ms) topArtist = { name: ds.artists[a], ms: artistMs };
	return { ms, streams, topTrack, topArtist };
}

interface WeekSummary extends Totals {
	/** Local midnight of this week's Monday. */
	from: number;
	/** The same days of last week, up to the same time of day. */
	previous: { ms: number; streams: number };
	/** Listening time on each day of the week, Monday first; days still to come are null. */
	days: (number | null)[];
}

/** This week so far, from Monday. */
export function thisWeek(ds: Dataset, now = Date.now()): WeekSummary {
	const today = localDay(now);
	const monday = today - weekdayOf(today);
	const from = dayStart(monday);
	const sinceMidnight = now - dayStart(today);
	const week = totals(ds, from, now + 1);
	const before = totals(ds, dayStart(monday - 7), dayStart(today - 7) + sinceMidnight + 1);
	const days: (number | null)[] = [];
	for (let d = monday; d < monday + 7; d++) {
		if (d > today) {
			days.push(null);
			continue;
		}
		const [s, e] = rangeIndices(ds, dayStart(d), Math.min(dayStart(d + 1), now + 1));
		let ms = 0;
		for (let i = s; i < e; i++) ms += ds.ms[i];
		days.push(ms);
	}
	return { ...week, from, previous: { ms: before.ms, streams: before.streams }, days };
}

interface PastDay {
	year: number;
	/** Local midnight of that day. */
	date: number;
	ms: number;
	streams: number;
	/** The song listened to longest. */
	top: WidgetTrack;
}

const MAX_PAST_DAYS = 5;

/** Today's date in the earlier years that have plays on it, newest first. */
export function onThisDay(ds: Dataset, now = Date.now()): PastDay[] {
	if (!ds.ts.length) return [];
	const today = new Date(now);
	const month = today.getMonth();
	const date = today.getDate();
	const first = new Date(ds.ts[0]).getFullYear();
	const out: PastDay[] = [];
	for (let year = today.getFullYear() - 1; year >= first && out.length < MAX_PAST_DAYS; year--) {
		const start = new Date(year, month, date);
		// 29 February rolls over into March in other years.
		if (start.getMonth() !== month) continue;
		const day = totals(ds, start.getTime(), new Date(year, month, date + 1).getTime());
		if (day.topTrack) out.push({ year, date: start.getTime(), ms: day.ms, streams: day.streams, top: day.topTrack });
	}
	return out;
}
