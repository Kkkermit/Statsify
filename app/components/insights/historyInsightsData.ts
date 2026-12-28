import { entityRows, findEntity, sortEntities } from "../../analytics/entities";
import { autoBucket } from "../../analytics/calendar";
import * as H from "../../analytics/history";
import { FLAG, rangeIndices, UNKNOWN, type Dataset } from "../../history/dataset";

/** How many songs an instant playlist made from these lists holds. */
const PLAYLIST_SIZE = 50;

/** `work`, done the first time its result is asked for and kept. */
function lazy<T>(work: () => T): () => T {
	let kept: { value: T } | undefined;
	return () => (kept ??= { value: work() }).value;
}

/** An object whose fields are each worked out when first read. */
function lazyFields<T extends Record<string, () => unknown>>(work: T): { readonly [K in keyof T]: ReturnType<T[K]> } {
	const fields = {};
	for (const key in work) Object.defineProperty(fields, key, { get: lazy(work[key]), enumerable: true });
	return fields as { readonly [K in keyof T]: ReturnType<T[K]> };
}

/** How the period's songs were played: to the end or skipped, shuffled, offline. */
function habits(ds: Dataset, s: number, e: number) {
	let completed = 0;
	let skipped = 0;
	let shuffle = 0;
	let detailed = 0;
	let offline = 0;
	for (let i = s; i < e; i++) {
		// Only extended-history plays carry skip/shuffle/offline data (same rule as summary()).
		if (ds.flags[i] & FLAG.estimated || ds.platform[i] === UNKNOWN) continue;
		detailed++;
		if (ds.flags[i] & FLAG.skipped) skipped++;
		else completed++;
		if (ds.flags[i] & FLAG.shuffle) shuffle++;
		if (ds.flags[i] & FLAG.offline) offline++;
	}
	return { completed, skipped, shuffle, detailed, offline };
}

/**
 * Everything the Listening history tab shows for one period, each figure worked out by the first
 * section to read it. All at once would stop the window for a fifth of a second on a long history;
 * between two sections React lets it answer. A hidden section's figures are never worked out.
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
		// Longer lists than shown, for playing or saving as a playlist.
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
