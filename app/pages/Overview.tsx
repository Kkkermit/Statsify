import { ExternalLink, RotateCcw, Sparkles, Upload } from "lucide-react";
import { Fragment, lazy, Suspense, useState } from "react";
import { useLocation } from "react-router";
import { CustomiseButton } from "../components/customise/CustomiseButton";
import { loadCustomise, startCustomise, useCustomising } from "../components/customise/customiseStore";
import { ImportPrompt } from "../components/history/ImportPrompt";
import { Artwork } from "../components/media/Artwork";
import { Button } from "../components/ui/Button";
import { EmptyState, Notice } from "../components/ui/Feedback";
import { Page, PageHeader } from "../components/ui/Layout";
import { Widget } from "../components/widgets/Widget";
import { hasImportedHistory } from "../history/dataset";
import { useHistory } from "../history/store";
import { cn } from "../lib/cn";
import { SPOTIFY_DASHBOARD_URL } from "../lib/env";
import { errorMessage } from "../lib/errors";
import { greeting } from "../lib/format";
import { useDailyNow, useNow } from "../lib/hooks";
import { announce, toast } from "../lib/notify";
import { openExternal } from "../lib/platform";
import { readJSON, writeJSON } from "../lib/storage";
import {
	defaultOverview,
	overviewRows,
	setOverviewWidgets,
	useOverviewWidgets,
	type WidgetInstance,
} from "../settings/layout";
import { SpotifyError } from "../spotify/client";
import { queryClient, useMe } from "../spotify/queries";

/** Set once someone has said "Not now" to importing: the Overview, opened every day, asks no more. */
const DECLINED_KEY = "ss.import-declined";

const OverviewEditor = lazy(() => loadCustomise().then((m) => ({ default: m.OverviewEditor })));

export default function Overview() {
	const { data: me, error } = useMe();
	// Spotify refuses everything to an account that isn't on the app's user list, which someone who has
	// just signed in needs to hear before the widgets, each of which can only say it couldn't load.
	const refused = error instanceof SpotifyError && error.code === "forbidden" ? errorMessage(error) : null;
	const { pathname } = useLocation();
	const dataset = useHistory((s) => s.dataset);

	// Overview is the page the app opens on and may stay up for days in the tray: the date and the
	// greeting follow the clock, and the widgets' figures are worked out again each day.
	const now = useNow(60_000);
	const day = useDailyNow();
	// Plays saved from "recently played" don't make a history: keep suggesting the export until it's in
	// (decided once the saved history has loaded, so the card doesn't flash in and out).
	const historyReady = useHistory((s) => s.status === "ready");
	// A history that couldn't be opened is there all the same: no nudge to import one.
	const unreadable = useHistory((s) => s.storageError !== null);
	const [declined, setDeclined] = useState(() => readJSON<unknown>(DECLINED_KEY, false) === true);
	const suggestImport = historyReady && !unreadable && !declined && !hasImportedHistory(dataset);

	const widgets = useOverviewWidgets();
	const rows = overviewRows(widgets);
	const editing = useCustomising("overview");
	// The nudge to import sits under the key stats, or at the top without them.
	const promptOnTop = suggestImport && !widgets.some((w) => w.type === "key-stats");
	const prompt = suggestImport ? (
		<ImportPrompt
			icon={<Sparkles />}
			buttonIcon={<Upload aria-hidden className="size-4" />}
			className={promptOnTop ? undefined : "mt-4"}
			onDecline={() => {
				writeJSON(DECLINED_KEY, true);
				setDeclined(true);
				// The card goes with the button: focus goes to the page's heading rather than being lost.
				document.querySelector<HTMLElement>("[data-page-heading]")?.focus({ preventScroll: true });
				toast("You can still do it any time from Import history");
			}}
		>
			<strong className="text-fg">Want lifetime minutes?</strong> Spotify's API only shares your last 50 plays. Import
			your Spotify data export to unlock total listening time, streaks, skips, devices and year-by-year insights. The
			app also keeps a log of new plays from now on.
		</ImportPrompt>
	) : null;
	const render = (w: WidgetInstance) => <Widget widget={w} day={day} />;

	const page = widgets.length ? (
		<>
			{promptOnTop ? prompt : null}
			{rows.map((row, i) => {
				// Below what comes before it; the key stats closer, as under the playing song.
				const gap = i ? (row[0].type === "key-stats" ? "mt-6" : "mt-10 lg:mt-12") : promptOnTop ? "mt-6" : undefined;
				// In one column the second of a pair is below the first, in the page's first row too.
				const secondGap = i ? gap : cn("mt-10 lg:mt-12", promptOnTop ? "@min-[58rem]:!mt-6" : "@min-[58rem]:!mt-0");
				return row.length === 2 ? (
					// Two widgets side by side once the page has room for both: a container query, so a larger
					// interface size (it scales the content, not the window) gets one column.
					<div key={row[0].id} className="@container">
						<div className="grid grid-cols-1 gap-x-10 @min-[58rem]:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
							{row.map((w, j) => (
								<div key={w.id} className={cn("min-w-0", j ? secondGap : gap)}>
									{render(w)}
								</div>
							))}
						</div>
					</div>
				) : (
					<Fragment key={row[0].id}>
						<div className={gap}>{render(row[0])}</div>
						{row[0].type === "key-stats" ? prompt : null}
					</Fragment>
				);
			})}
		</>
	) : (
		<EmptyState
			icon={<Sparkles />}
			title="Nothing on your Overview"
			action={
				<div className="flex flex-wrap justify-center gap-2">
					<Button variant="outline" size="sm" onClick={() => startCustomise("overview", pathname)}>
						Customise
					</Button>
					<Button
						variant="outline"
						size="sm"
						icon={<RotateCcw aria-hidden className="size-4" />}
						onClick={() => {
							setOverviewWidgets(defaultOverview());
							// The button goes with the empty page: focus goes to the page's heading rather than being lost.
							requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-page-heading]")?.focus());
							announce("Overview restored to default");
						}}
					>
						Restore default
					</Button>
				</div>
			}
		>
			Add widgets in Customise, or bring back the page as it came.
		</EmptyState>
	);

	return (
		<Page title="Overview">
			<PageHeader
				eyebrow={new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long" }).format(now)}
				title={
					<span className="flex items-center gap-4">
						<Artwork images={me?.images} size={64} round className="size-16 max-sm:hidden" />
						<span>
							{greeting(now)}
							{me?.displayName ? <span className="text-muted">, {me.displayName.split(" ")[0]}</span> : null}
						</span>
					</span>
				}
				actions={<CustomiseButton page="overview" />}
			/>

			{refused ? (
				<div role="alert" className="mb-6">
					<Notice tone="warning">
						<p className="font-semibold">{refused.title}</p>
						<p className="mt-1 text-muted">{refused.detail}</p>
						<div className="mt-3 flex flex-wrap gap-2">
							<Button variant="outline" size="sm" icon={<ExternalLink aria-hidden className="size-4" />} onClick={() => void openExternal(SPOTIFY_DASHBOARD_URL)}>
								Open the dashboard
							</Button>
							<Button variant="outline" size="sm" onClick={() => void queryClient.invalidateQueries()}>
								Try again
							</Button>
						</div>
					</Notice>
				</div>
			) : null}
			{editing ? (
				// The page as it is for the moment the editor takes to draw.
				<Suspense fallback={page}>
					<OverviewEditor render={render} />
				</Suspense>
			) : (
				page
			)}
		</Page>
	);
}
