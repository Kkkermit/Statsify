import { CalendarDays } from "lucide-react";
import { useDeferredValue, useEffect, useMemo } from "react";
import type { EntityRef } from "../../analytics/entities";
import * as H from "../../analytics/history";
import type { Dataset } from "../../history/dataset";
import { cn } from "../../lib/cn";
import { CustomisableSections, type SectionDef } from "../customise/CustomisableSections";
import { SectionLinks } from "../customise/SectionLinks";
import { useAddressState } from "../../lib/addressState";
import { useBackState } from "../../lib/backState";
import { useDailyNow } from "../../lib/hooks";
import { openEntity } from "../history/sheetStore";
import { Segmented } from "../ui/Controls";
import { EmptyState } from "../ui/Feedback";
import { historyInsights } from "./historyInsightsData";
import {
	ChartsSection,
	DiscoverySection,
	HabitsSection,
	LongTailSection,
	PodcastsSection,
	RecordsSection,
	SummarySection,
	TopListsSection,
	YearsSection,
} from "./HistorySections";

/** The sections after the summary, in their default order. Saved layouts keep the ids. */
const HISTORY_SECTIONS = ["charts", "top-lists", "records", "habits", "discovery", "least-played", "years", "podcasts"];

function RangeRow({ presets, value, onChange }: { presets: H.RangePreset[]; value: string; onChange: (id: string) => void }) {
	return (
		<div className="mb-6">
			<Segmented label="Date range" value={value} onChange={onChange} options={presets.map((p) => ({ value: p.id, label: p.label }))} />
		</div>
	);
}

/** Insights' Listening history tab. `onSections`: whether the period has any songs, and so sections to customise. */
export function HistoryInsights({ ds: latest, onSections }: { ds: Dataset; onSections?: (any: boolean) => void }) {
	const now = useDailyNow();
	// Each play saved makes a new dataset, and a long history's figures take a while.
	const ds = useDeferredValue(latest);
	const presets = useMemo(() => H.rangePresets(ds, now), [ds, now]);
	const [presetId, setPresetId, chosenPreset] = useAddressState<string>("period", "all", (v) => presets.some((p) => p.id === v));
	const [rankBy, setRankBy] = useBackState<H.RankBy>("rank-by", "ms");
	// The controls change at once; the figures follow.
	const deferredRankBy = useDeferredValue(rankBy);
	const stale = presetId !== chosenPreset || deferredRankBy !== rankBy;
	const busy = stale || ds !== latest;
	const preset = presets.find((p) => p.id === presetId) ?? presets[0];
	const range = preset.range;
	const data = useMemo(() => historyInsights(ds, range, deferredRankBy, now), [ds, range, deferredRankBy, now]);

	const hasSections = data.summary.plays > 0;
	useEffect(() => onSections?.(hasSections), [onSections, hasSections]);

	if (!hasSections) {
		return (
			<>
				<RangeRow presets={presets} value={chosenPreset} onChange={setPresetId} />
				{data.podcasts ? (
					<div aria-busy={busy} className={cn("transition-opacity duration-200", stale && "opacity-60")}>
						<p className="mb-2 text-sm text-muted">No songs played in this period, only podcasts and audiobooks.</p>
						<PodcastsSection podcasts={data.podcasts} periodLabel={preset.label} />
					</div>
				) : (
					<EmptyState icon={<CalendarDays />} title="No plays in this period">
						Pick a different time range.
					</EmptyState>
				)}
			</>
		);
	}

	const open = (ref: EntityRef) => openEntity({ ref, range, rangeLabel: preset.label });
	const sections: SectionDef[] = [
		{ id: "charts", title: "Charts", content: <ChartsSection data={data} now={now} /> },
		{
			id: "top-lists",
			title: "Your top lists",
			content: <TopListsSection data={data} periodLabel={preset.label} rankBy={rankBy} onRankBy={setRankBy} shownBy={deferredRankBy} open={open} />,
		},
		{ id: "records", title: "Records", content: <RecordsSection data={data} ds={ds} open={open} /> },
		{ id: "habits", title: "Listening habits", content: <HabitsSection data={data} /> },
		{ id: "discovery", title: "Discovery", content: <DiscoverySection data={data} now={now} /> },
		{ id: "least-played", title: "Least played & forgotten", content: <LongTailSection periodLabel={preset.label} data={data} ds={ds} open={open} /> },
		{ id: "years", title: "Year by year", content: <YearsSection data={data} podcastMs={ds.podcastMs} /> },
	];
	if (data.podcasts) sections.push({ id: "podcasts", title: "Podcasts & audiobooks", content: <PodcastsSection podcasts={data.podcasts} periodLabel={preset.label} /> });

	return (
		<>
			<RangeRow presets={presets} value={chosenPreset} onChange={setPresetId} />
			<SectionLinks page="insights" defaults={HISTORY_SECTIONS} sections={sections} />
			<div aria-busy={busy} className={cn("transition-opacity duration-200", stale && "opacity-60")}>
				<SummarySection s={data.summary} />
				<CustomisableSections page="insights" defaults={HISTORY_SECTIONS} sections={sections} />
			</div>
		</>
	);
}
