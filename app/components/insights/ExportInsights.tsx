import { useDeferredValue, useMemo } from "react";
import { Link } from "react-router";
import type { AccountData } from "../../accountData/types";
import type { Dataset } from "../../history/dataset";
import { cn } from "../../lib/cn";
import { formatDate } from "../../lib/format";
import { useDailyNow } from "../../lib/hooks";
import { CustomisableSections, type SectionDef } from "../customise/CustomisableSections";
import { SectionLinks } from "../customise/SectionLinks";
import { HistorySkeleton } from "../history/HistorySkeleton";
import { exportInsights } from "./exportInsightsData";
import { SoundCapsuleSection } from "./ExportCapsule";
import { NotPlayedSection, PlaylistsSection } from "./ExportSaved";
import { KeptSummary, MoreSection, SearchesSection } from "./ExportSections";
import { InterestsSection, TasteSection } from "./ExportTaste";
import { WrappedSection } from "./ExportWrapped";

/** The sections after the summary, in their default order. Saved layouts keep the ids. */
const EXPORT_SECTIONS = [
	"sound-capsule",
	"wrapped",
	"not-played",
	"searches",
	"playlists",
	"taste",
	"ad-interests",
	"more",
];

/** Insights' Spotify data tab. */
export function ExportInsights({ data, ds }: { data: AccountData; ds: Dataset | null }) {
	const now = useDailyNow();
	// Deferred, so the tab opens at once: matching a large library with a long history takes a moment.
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
			any: shown.weeks.length || shown.months.length || shown.moments.length,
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
			any: shown.interests.groups.length || shown.interests.codes,
			content: <InterestsSection data={shown} />,
		},
	];
	const sections = all.filter((s) => s.any);
	const imported = Math.max(...Object.values(data.importedAt));
	const stale = ready !== kept;
	return (
		<div aria-busy={stale} className={cn("transition-opacity duration-200", stale && "opacity-60")}>
			<p className="mb-6 text-sm text-muted">
				From your Spotify export{imported ? `, last imported on ${formatDate(imported)}` : ""}, and only on this device.{" "}
				<Link to="/import" className="font-semibold text-fg underline underline-offset-2 hover:text-accent-text">
					See or remove what's kept
				</Link>
				{shown.readBefore ? (
					<span className="mt-1 block">
						Statsify reads more of an export now. Import yours again to add covers, highlights and the rest of Wrapped.
					</span>
				) : null}
			</p>
			<SectionLinks page="spotify-data" defaults={EXPORT_SECTIONS} sections={sections} />
			<KeptSummary data={shown} />
			<CustomisableSections page="spotify-data" defaults={EXPORT_SECTIONS} sections={sections} />
		</div>
	);
}
