import { Upload } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { Link } from "react-router";
import { partSize } from "../accountData/parts";
import { useKeptData } from "../accountData/store";
import { PART_IDS } from "../accountData/types";
import { ImportPrompt } from "../components/history/ImportPrompt";
import { HistoryInsights } from "../components/insights/HistoryInsights";
import { TasteInsights } from "../components/insights/TasteInsights";
import { Segmented } from "../components/ui/Controls";
import { ErrorState, Notice } from "../components/ui/Feedback";
import { Page, PageHeader } from "../components/ui/Layout";
import { HistorySkeleton } from "../components/history/HistorySkeleton";
import { HistoryUnavailable } from "../components/history/HistoryUnavailable";
import { useHistoryPhase } from "../components/history/useHistoryPhase";
import { hasImportedHistory, hasListening } from "../history/dataset";
import { CustomiseButton } from "../components/customise/CustomiseButton";
import { endCustomise, useCustomise } from "../components/customise/customiseStore";
import { useHistory } from "../history/store";
import { useAddressState } from "../lib/addressState";

const ExportInsights = lazy(() => import("../components/insights/ExportInsights").then((m) => ({ default: m.ExportInsights })));

type Tab = "history" | "taste" | "export";

export default function Insights() {
	const dataset = useHistory((s) => s.dataset);
	const history = useHistoryPhase();
	const has = hasListening(dataset);
	// Until the history has opened, nothing says there isn't one: no "import your history" yet.
	const missing = history.phase === "ready" && !has;
	const [tab, setTab, chosenTab] = useAddressState<Tab>("tab", "history", (v) => v === "taste" || v === "export");
	const kept = useKeptData();
	const { data } = kept;
	const keeps = data !== null && PART_IDS.some((id) => partSize(id, data.parts) > 0);
	// Asked for by its address, the Spotify data tab waits for what is kept, and gives way when nothing is.
	const hasExport = keeps || kept.loading || Boolean(kept.error);
	const opening = tab === "export" && !keeps && kept.loading;
	const tabFor = (asked: Tab): Tab => (asked === "export" && hasExport ? asked : has && asked !== "taste" ? "history" : "taste");
	const active = tabFor(tab);
	// A period without songs has no sections to lay out (nor has a history of only podcasts).
	const [hasSections, setHasSections] = useState(true);
	const arrangeable = active === "history" && hasSections && Boolean(dataset?.ts.length);
	const layout = arrangeable ? "insights" : active === "export" && keeps ? "spotify-data" : null;
	// Going to another tab ends customise mode, keeping the changes, and so does picking a period
	// that has no sections.
	useEffect(() => {
		const { page } = useCustomise.getState();
		if ((page === "insights" || page === "spotify-data") && page !== layout) endCustomise();
	}, [layout]);

	return (
		<Page title="Insights">
			<PageHeader
				eyebrow="Analytics"
				title="Insights"
				description={
					missing
						? "Stats from Spotify's top lists. Import your history for lifetime minutes and much more."
						: "Deep stats from your listening history and Spotify's top lists."
				}
				actions={
					has || keeps || active === "export" ? (
						<>
							<Segmented
								label="Insight source"
								value={tabFor(chosenTab)}
								onChange={setTab}
								options={[
									...(has ? [{ value: "history" as const, label: "Listening history" }] : []),
									{ value: "taste", label: "Taste profile" },
									// While what is kept opens, or can't, too: the choice shown is always one of them.
									...(keeps || active === "export" ? [{ value: "export" as const, label: "Spotify data" }] : []),
								]}
							/>
							{layout && history.phase !== "loading" ? <CustomiseButton page={layout} /> : null}
						</>
					) : null
				}
			/>
			{tab === "export" && active !== "export" && (history.phase === "ready" || history.phase === "unavailable") ? (
				<Notice className="mb-8">
					Nothing from a Spotify export is kept here yet.{" "}
					<Link to="/import" className="font-semibold text-fg underline underline-offset-2">
						Import your Account data
					</Link>{" "}
					and choose what to keep: Wrapped, your searches, saved songs, playlists and more.
				</Notice>
			) : null}
			{history.phase === "loading" || opening ? (
				<HistorySkeleton />
			) : active === "export" ? (
				data ? (
					<Suspense fallback={<HistorySkeleton label="Loading your Spotify data" />}>
						<ExportInsights data={data} ds={dataset} />
					</Suspense>
				) : (
					<ErrorState error={kept.error} onRetry={kept.retry} />
				)
			) : active === "history" && dataset ? (
				<>
					{!hasImportedHistory(dataset) ? (
						<ImportPrompt icon={<Upload />} className="mb-8">
							<strong className="text-fg">So far these are only the plays Statsify saved.</strong> Import your Spotify
							data export for every play since you joined: lifetime listening time, skips, devices, countries and
							year-by-year stats.
						</ImportPrompt>
					) : null}
					<HistoryInsights ds={dataset} onSections={setHasSections} />
				</>
			) : (
				<>
					{history.phase === "unavailable" ? <HistoryUnavailable className="mb-8" /> : null}
					{missing ? (
						<ImportPrompt icon={<Upload />} className="mb-8">
							<strong className="text-fg">Unlock the full picture.</strong> Your Spotify data export adds lifetime
							listening time, a listening heatmap, streaks, skips, devices, countries, discovery and year-by-year
							stats.
						</ImportPrompt>
					) : null}
					<TasteInsights />
				</>
			)}
		</Page>
	);
}
