import { CalendarDays } from "lucide-react";
import { useDeferredValue, useEffect, useMemo, useRef } from "react";
import { useLocation, useNavigationType } from "react-router";
import type { EntityRef } from "../../analytics/entities";
import * as H from "../../analytics/history";
import type { Dataset } from "../../history/dataset";
import { cn } from "../../lib/cn";
import { CustomisableSections, type SectionDef } from "../customise/CustomisableSections";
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

/** The sections after the summary, in their default order (ids are kept in saved layouts). */
const HISTORY_SECTIONS = ["charts", "top-lists", "records", "habits", "discovery", "least-played", "years", "podcasts"];

function RangeRow({ presets, value, onChange }: { presets: H.RangePreset[]; value: string; onChange: (id: string) => void }) {
	return (
		<div className="mb-6">
			<Segmented label="Date range" value={value} onChange={onChange} options={presets.map((p) => ({ value: p.id, label: p.label }))} />
		</div>
	);
}

/**
 * The Listening history tab of Insights: everything from your saved plays, for a chosen period.
 * `onSections` says whether the period has any songs, and so sections (which Customise lays out).
 */
export function HistoryInsights({ ds, onSections }: { ds: Dataset; onSections?: (any: boolean) => void }) {
	const now = useDailyNow();
	const presets = useMemo(() => H.rangePresets(ds, now), [ds, now]);
	const [presetId, setPresetId] = useAddressState<string>("period", "all", (v) => presets.some((p) => p.id === v));
	const [rankBy, setRankBy] = useBackState<H.RankBy>("rank-by", "ms");
	// Controls update instantly; the heavy figures follow in a deferred render.
	const deferredPresetId = useDeferredValue(presetId);
	const deferredRankBy = useDeferredValue(rankBy);
	const stale = deferredPresetId !== presetId || deferredRankBy !== rankBy;
	const preset = presets.find((p) => p.id === deferredPresetId) ?? presets[0];
	const range = preset.range;
	const data = useMemo(() => historyInsights(ds, range, deferredRankBy, now), [ds, range, deferredRankBy, now]);

	// A year's bar leads to this page again, above it: focus goes to the top as well, as on opening a page.
	const { key } = useLocation();
	const type = useNavigationType();
	const shown = useRef(key);
	useEffect(() => {
		if (shown.current === key) return;
		shown.current = key;
		if (type === "PUSH") document.querySelector<HTMLElement>("[data-page-heading]")?.focus({ preventScroll: true });
	}, [key, type]);

	const hasSections = data.summary.plays > 0;
	useEffect(() => onSections?.(hasSections), [onSections, hasSections]);

	if (!hasSections) {
		return (
			<>
				<RangeRow presets={presets} value={presetId} onChange={setPresetId} />
				{data.podcasts ? (
					// No songs, but podcasts or audiobooks: those are worth showing on their own.
					<div aria-busy={stale} className={cn("transition-opacity duration-200", stale && "opacity-60")}>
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
		{ id: "records", title: "Records", content: <RecordsSection records={data.records} ds={ds} open={open} /> },
		{ id: "habits", title: "Listening habits", content: <HabitsSection data={data} /> },
		{ id: "discovery", title: "Discovery", content: <DiscoverySection points={data.discovery} /> },
		{ id: "least-played", title: "Least played & forgotten", content: <LongTailSection periodLabel={preset.label} data={data} ds={ds} open={open} /> },
		{ id: "years", title: "Year by year", content: <YearsSection years={data.years} podcastMs={ds.podcastMs} /> },
	];
	if (data.podcasts) sections.push({ id: "podcasts", title: "Podcasts & audiobooks", content: <PodcastsSection podcasts={data.podcasts} periodLabel={preset.label} /> });

	return (
		<>
			<RangeRow presets={presets} value={presetId} onChange={setPresetId} />
			<div aria-busy={stale} className={cn("transition-opacity duration-200", stale && "opacity-60")}>
				{/* The summary stays first: it says what the rest is about. */}
				<SummarySection s={data.summary} />
				<CustomisableSections page="insights" defaults={HISTORY_SECTIONS} sections={sections} />
			</div>
		</>
	);
}
