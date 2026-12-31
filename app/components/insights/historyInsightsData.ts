import { entityRows, findEntity, sortEntities } from "../../analytics/entities";
import { autoBucket } from "../../analytics/calendar";
import * as H from "../../analytics/history";
import { FLAG, rangeIndices, UNKNOWN, type Dataset } from "../../history/dataset";

const PLAYLIST_SIZE = 50;

function lazy<T>(work: () => T): () => T {
	let kept: { value: T } | undefined;
	return () => (kept ??= { value: work() }).value;
}

function lazyFields<T extends Record<string, () => unknown>>(work: T): { readonly [K in keyof T]: ReturnType<T[K]> } {
	const fields = {};
	for (const key in work) Object.defineProperty(fields, key, { get: lazy(work[key]), enumerable: true });
	return fields as { readonly [K in keyof T]: ReturnType<T[K]> };
}

function habits(ds: Dataset, s: number, e: number) {
	let toEnd = 0;
	let skipped = 0;
	let shuffle = 0;
	let detailed = 0;
	let offline = 0;
	for (let i = s; i < e; i++) {
		// Only extended-history plays carry these, as in `summary` (analytics/history.ts).
		if (ds.flags[i] & FLAG.estimated || ds.platform[i] === UNKNOWN) continue;
		detailed++;
		if (ds.flags[i] & FLAG.skipped) skipped++;
		else if (ds.flags[i] & FLAG.completed) toEnd++;
		if (ds.flags[i] & FLAG.shuffle) shuffle++;
		if (ds.flags[i] & FLAG.offline) offline++;
	}
	return { toEnd, partway: detailed - toEnd - skipped, skipped, shuffle, detailed, offline };
}

/**
 * The Listening history tab's figures for one period, each worked out by the first section to read it. All at once
 * would stop the window for a fifth of a second on a long history, and a hidden section's are never needed.
 */
export function historyInsights(ds: Dataset, range: H.Range, rankBy: H.RankBy, now: number) {
	const [s, e] = rangeIndices(ds, range.from, range.to);
	const bucket = autoBucket(e > s ? ds.ts[e - 1] - ds.ts[s] : 0);
	const by = rankBy === "ms" ? "ms" : "streams";
	const tracks = lazy(() => sortEntities(entityRows(ds, "track", range), by));
	const skips = lazy(() => H.mostSkipped(ds, range, 4, PLAYLIST_SIZE));
	const forgotten = lazy(() => H.forgottenFavourites(ds, now, 120, PLAYLIST_SIZE));
	const uriOf = (name: string, artist: string) => {
		const ref = findEntity(ds, "track", name, artist);
		return ref?.kind === "track" ? ds.tracks[ref.track].u : null;
	};
	return lazyFields({
		summary: () => H.summary(ds, range),
		series: () => H.timeSeries(ds, range, bucket),
		bucket: () => bucket,
		heat: () => H.heatmapDetail(ds, range),
		calendar: () => H.calendarDays(ds, range, now),
		artists: () => sortEntities(entityRows(ds, "artist", range), by).slice(0, 10),
		tracks: () => tracks().slice(0, 10),
		albums: () => sortEntities(entityRows(ds, "album", range), by).slice(0, 10),
		least: () => H.leastPlayed(ds, range, 12),
		oneHitArtists: () => H.oneHitArtistsCount(ds, range),
		forgotten: () => forgotten().slice(0, 10),
		skips: () => skips().slice(0, 15),
		// Longer than the lists shown.
		playlists: () =>
			lazyFields({
				top: () => tracks().slice(0, PLAYLIST_SIZE).map((r) => r.uri),
				forgotten: () => forgotten().map((t) => t.uri),
				skipped: () => skips().map((t) => uriOf(t.name, t.artist)),
			}),
		platforms: () => H.platforms(ds, range),
		countries: () => H.countries(ds, range),
		discovery: () => H.discovery(ds, range),
		records: () => H.records(ds, range),
		years: () => H.years(ds),
		habits: () => habits(ds, s, e),
		weekdays: () => H.weekdays(ds, range),
		podcasts: () => H.podcastSummary(ds, range),
	});
}

export type HistoryInsightsData = ReturnType<typeof historyInsights>;
