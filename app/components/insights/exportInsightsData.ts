import {
	audienceGroups,
	coverageOf,
	notPlayed,
	playlistInsights,
	recapNames,
	searchInsights,
	yearInHistory,
} from "../../accountData/insights";
import type { AccountData, CapsuleMonth, Wrapped } from "../../accountData/types";
import type { Dataset } from "../../history/dataset";

/** A file can come with only some of its fields: a recap with nothing in it isn't shown. */
const tells = (r: Wrapped | CapsuleMonth) =>
	r.ms !== null ||
	r.topSongs.length + r.topArtists.length + r.topGenres.length > 0 ||
	("year" in r && (r.songs ?? r.artists ?? r.topDay) !== null);

/** Everything the Spotify data tab shows that takes working out. */
export function exportInsights({ parts }: AccountData, ds: Dataset | null, now: number) {
	const { library, playlists, searches, recaps, taste, interests } = parts;
	const coverage = coverageOf(ds, now);
	const wrapped = (recaps?.wrapped ?? []).filter(tells);
	return {
		parts,
		now,
		coverage,
		notPlayed: ds && coverage && (library || playlists) ? notPlayed(ds, parts, coverage.to ?? now) : null,
		playlists: playlists ? playlistInsights(playlists, 6) : null,
		searches: searches ? searchInsights(searches, 8) : null,
		wrapped,
		months: (recaps?.months ?? []).filter(tells),
		names: recapNames(ds, parts),
		years: new Map(wrapped.map((w) => [w.year, yearInHistory(ds, w.year)])),
		audiences: taste ? audienceGroups(taste) : [],
		interests: interests?.interests ?? [],
	};
}

export type ExportInsightsData = ReturnType<typeof exportInsights>;
