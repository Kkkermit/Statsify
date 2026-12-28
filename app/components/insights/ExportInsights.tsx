import { useDeferredValue, useMemo } from "react";
import { Link } from "react-router";
import type { AccountData } from "../../accountData/types";
import type { Dataset } from "../../history/dataset";
import { cn } from "../../lib/cn";
import { formatDate } from "../../lib/format";
import { useDailyNow } from "../../lib/hooks";
import { CustomisableSections, type SectionDef } from "../customise/CustomisableSections";
import { HistorySkeleton } from "../history/HistorySkeleton";
import { exportInsights } from "./exportInsightsData";
import { SoundCapsuleSection, WrappedSection } from "./ExportRecaps";
import { NotPlayedSection, PlaylistsSection } from "./ExportSaved";
import { InterestsSection, KeptSummary, MoreSection, SearchesSection, TasteSection } from "./ExportSections";

/** The sections after the summary, in their default order (ids are kept in saved layouts). */
const EXPORT_SECTIONS = [
	"wrapped",
	"sound-capsule",
	"not-played",
	"playlists",
	"searches",
	"taste",
	"more",
	"ad-interests",
];

/** Insights' Spotify data tab: what was kept from the export (`data`), next to the listening history when there is one. */
export function ExportInsights({ data, ds }: { data: AccountData; ds: Dataset | null }) {
	const now = useDailyNow();
	// Drawn once the page has answered the press that opened it: matching a large library with a long
	// history takes a moment.
	const kept = useMemo(() => ({ data, ds, now }), [data, ds, now]);
	const ready = useDeferredValue(kept, null);
	const shown = useMemo(() => (ready ? exportInsights(ready.data, ready.ds, ready.now) : null), [ready]);
	if (!shown) return <HistorySkeleton label="Loading your Spotify data" />;

	const { parts } = shown;
	const { library, playlists, taste } = parts;
	const all: (SectionDef & { any: unknown })[] = [
		{ id: "wrapped", title: "Wrapped", any: shown.wrapped.length, content: <WrappedSection data={shown} /> },
		{
			id: "sound-capsule",
			title: "Sound Capsule",
			any: shown.months.length,
			content: <SoundCapsuleSection data={shown} />,
		},
		{
			id: "not-played",
			title: "Saved but not played",
			any: library?.songs.length || playlists?.songs.length,
			content: <NotPlayedSection data={shown} />,
		},
		{
			id: "playlists",
			title: "Your playlists",
			any: shown.playlists?.shared.length || shown.playlists?.untouched.length || shown.playlists?.biggest.length,
			content: <PlaylistsSection data={shown} />,
		},
		{ id: "searches", title: "Your searches", any: shown.searches, content: <SearchesSection data={shown} /> },
		{
			id: "taste",
			title: "How Spotify sees you",
			any: taste?.notes.length || taste?.audiences.length,
			content: <TasteSection data={shown} />,
		},
		{
			id: "more",
			title: "Also in your export",
			any:
				parts.requests?.requests.length ||
				parts.podcasts?.ratings.length ||
				parts.podcasts?.comments.length ||
				library?.hiddenSongs.length ||
				library?.hiddenArtists.length,
			content: <MoreSection data={shown} />,
		},
		{
			id: "ad-interests",
			title: "Ad interests",
			any: shown.interests.length,
			content: <InterestsSection data={shown} />,
		},
	];
	const imported = Math.max(...Object.values(data.importedAt));
	const stale = ready !== kept;
	return (
		<div aria-busy={stale} className={cn("transition-opacity duration-200", stale && "opacity-60")}>
			<p className="mb-6 text-sm text-muted">
				From your Spotify export{imported ? `, last imported on ${formatDate(imported)}` : ""}, and only on this device.{" "}
				<Link to="/import" className="font-semibold text-fg underline underline-offset-2 hover:text-accent-text">
					See or remove what's kept
				</Link>
			</p>
			<KeptSummary data={shown} />
			<CustomisableSections page="spotify-data" defaults={EXPORT_SECTIONS} sections={all.filter((s) => s.any)} />
		</div>
	);
}
