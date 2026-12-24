/**
 * Figures for the Overview's history widgets, This week and On this day: pure functions over a
 * listening-history Dataset. Both look at a few days of plays, found by binary search, so they cost
 * next to nothing however long the history is. Days are the user's local calendar days, and a play
 * counts on the day it ended, as everywhere else.
 */
import { rangeIndices, type Dataset } from "../history/dataset";
import { dayStart, localDay, STREAM_MS } from "./history";

/** A song in one of these summaries. */
export interface WidgetTrack {
	/** Its index in the dataset's tracks (for its details). */
	index: number;
	name: string;
	artist: string;
	uri: string | null;
	/** Its cover, when the history knows it. */
	image: string | null;
	ms: number;
	/** Plays of 30 s or more. */
	streams: number;
}

interface Totals {
	ms: number;
	streams: number;
	/** Different songs and artists played. */
	tracks: number;
	artists: number;
	topTrack: WidgetTrack | null;
	topArtist: { name: string; ms: number } | null;
}

/** Listening time, streams, different songs and artists, and the most-played song and artist, of the plays in [from, to). */
function totals(ds: Dataset, from: number, to: number): Totals {
	const [s, e] = rangeIndices(ds, from, to);
	let ms = 0;
	let streams = 0;
	// Keyed by index: a Map, never an object keyed by names from an import.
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
		// Ties go to the song with more streams, then to the one listed first in the history.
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
	return { ms, streams, tracks: byTrack.size, artists: byArtist.size, topTrack, topArtist };
}

export interface WeekSummary extends Totals {
	/** Local midnight of this week's Monday. */
	from: number;
	/** The same days of last week, up to the same time of day, to compare with. */
	previous: { ms: number; streams: number };
	/** Listening time on each day of the week, Monday first; days still to come are null. */
	days: (number | null)[];
}

/** Monday = 0 (1970-01-01, local day 0, was a Thursday). */
const weekdayOf = (day: number) => (((day + 3) % 7) + 7) % 7;

/**
 * This week so far (from Monday, local time) next to the same days of last week, up to the same
 * time of day: a fair comparison on a Wednesday afternoon, not three days against seven.
 */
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

export interface PastDay {
	year: number;
	/** Local midnight of that day. */
	date: number;
	ms: number;
	streams: number;
	/** The song listened to longest that day. */
	top: WidgetTrack;
}

/**
 * Today's date in earlier years, newest first, at most `limit` of them: each day that has plays,
 * with its listening time and the song played longest. 29 February is only found in leap years.
 */
export function onThisDay(ds: Dataset, now = Date.now(), limit = 5): PastDay[] {
	if (!ds.ts.length) return [];
	const today = new Date(now);
	const month = today.getMonth();
	const date = today.getDate();
	const first = new Date(ds.ts[0]).getFullYear();
	const out: PastDay[] = [];
	for (let year = today.getFullYear() - 1; year >= first && out.length < limit; year--) {
		const start = new Date(year, month, date);
		// No 29 February that year: the Date rolled over into March.
		if (start.getMonth() !== month) continue;
		const day = totals(ds, start.getTime(), new Date(year, month, date + 1).getTime());
		if (day.topTrack) out.push({ year, date: start.getTime(), ms: day.ms, streams: day.streams, top: day.topTrack });
	}
	return out;
}
