import { adInterests } from "../../accountData/adInterests";
import {
	audienceGroups,
	coverageOf,
	madeAt,
	nameFinder,
	notPlayed,
	playlistInsights,
	recapNames,
	searchInsights,
	yearInHistory,
} from "../../accountData/insights";
import { says } from "../../accountData/parts";
import type { AccountData, Capsule, Wrapped } from "../../accountData/types";
import type { Dataset } from "../../history/dataset";
import { dayStart } from "./exportShared";

/** False for a recap whose file named none of its figures. */
const tells = (r: Wrapped | Capsule) =>
	r.ms !== null ||
	r.topSongs.length + r.topArtists.length + r.topGenres.length > 0 ||
	("year" in r && says([r.songs, r.artists, r.topDay, r.more]));

/** Wrapped has held more than top lists since. A Statsify before 2.0 kept it without. */
const MORE_SINCE = 2025;

export function exportInsights({ parts, importedAt }: AccountData, ds: Dataset | null, now: number) {
	const { library, playlists, searches, recaps, taste, interests } = parts;
	const coverage = coverageOf(ds, now);
	const wrapped = (recaps?.wrapped ?? []).filter(tells);
	const latest = recaps?.weeks[0]?.week ?? recaps?.months[0]?.month;
	return {
		parts,
		now,
		coverage,
		notPlayed: ds && coverage && (library || playlists) ? notPlayed(ds, parts, coverage.to ?? now) : null,
		playlists: playlists ? playlistInsights(playlists, 6) : null,
		searches: searches ? searchInsights(searches, 8) : null,
		wrapped,
		months: (recaps?.months ?? []).filter(tells),
		weeks: (recaps?.weeks ?? []).filter(tells),
		moments: recaps?.moments ?? [],
		// Only the latest: the next export won't have the years before it.
		readBefore: wrapped.length > 0 && wrapped[0].year >= MORE_SINCE && !wrapped[0].more,
		names: recapNames(ds, parts),
		find: nameFinder(ds),
		recapsAt: madeAt(importedAt.recaps ?? 0, latest ? dayStart(latest) : Infinity, ds, searches),
		years: new Map(wrapped.map((w) => [w.year, yearInHistory(ds, w.year)])),
		audiences: taste ? audienceGroups(taste, ds) : [],
		interests: adInterests(interests),
	};
}

export type ExportInsightsData = ReturnType<typeof exportInsights>;
