import { CalendarDays, Clock3, Flame, Mic2, Music2, RotateCcw, Sparkles, Tags, Upload } from "lucide-react";
import { Fragment, lazy, Suspense, useMemo, type ReactNode } from "react";
import { genreBreakdown, recentSummary } from "../analytics/topLists";
import { hourly, summary, topArtists as historyTopArtists } from "../analytics/history";
import { ChartFrame } from "../components/charts/ChartFrame";
import { ColumnChart, StatTile } from "../components/charts/Charts";
import { CustomiseButton } from "../components/customise/CustomiseButton";
import { loadCustomise, useCustomising } from "../components/customise/customiseStore";
import { ImportPrompt } from "../components/history/ImportPrompt";
import { Artwork } from "../components/media/Artwork";
import { MediaCard, Shelf } from "../components/media/Cards";
import { TrackList, TrackListSkeleton } from "../components/media/TrackList";
import { NowPlayingCard } from "../components/player/NowPlayingCard";
import { Button, ButtonLink } from "../components/ui/Button";
import { EmptyState, ErrorState, Skeleton } from "../components/ui/Feedback";
import { Page, PageHeader, Section } from "../components/ui/Layout";
import { hasImportedHistory } from "../history/dataset";
import { useHistory } from "../history/store";
import {
	formatCompact,
	formatListening,
	formatNumber,
	formatRelative,
	greeting,
	hourLabel,
	pluralize,
} from "../lib/format";
import { cn } from "../lib/cn";
import { useDailyNow, useNow } from "../lib/hooks";
import { usePlayer } from "../player/store";
import { defaultOverview, overviewRows, setOverviewWidgets, useOverviewWidgets, type WidgetInstance, type WidgetType } from "../settings/layout";
import { useMe, useMyPlaylists, useRecentlyPlayed, useTopArtists, useTopTracks } from "../spotify/queries";

const DAY = 86_400_000;

const OverviewEditor = lazy(() => loadCustomise().then((m) => ({ default: m.OverviewEditor })));

/**
 * Placeholder in the shape of the artists' shelf: one row of round cards (a scrolling strip on
 * phones), so nothing moves when the shelf arrives.
 */
function ShelfSkeleton() {
	return (
		<div
			role="status"
			aria-label="Loading"
			className="-mx-4 flex gap-2 overflow-hidden px-4 pb-2 sm:-mx-6 sm:px-6 lg:mx-0 lg:grid lg:auto-rows-[0] lg:grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] lg:grid-rows-1 lg:gap-y-0 lg:px-0"
		>
			{Array.from({ length: 8 }, (_, i) => (
				<div key={i} className="w-40 shrink-0 p-3 lg:w-auto">
					<Skeleton className="aspect-square w-full rounded-full" />
					{/* The title and subtitle lines of a card, as in CardGridSkeleton. */}
					<div className="mt-3 px-1">
						<Skeleton className="my-1 h-4 w-3/4" />
						<Skeleton className="mt-1.5 mb-0.5 h-3.5 w-1/2" />
					</div>
				</div>
			))}
		</div>
	);
}

/** Sub-line for a stat tile backed by a query: loading, failed, or the given text. */
function tileStatus(query: { isPending: boolean; isError: boolean }, ready: string | undefined): string | undefined {
	if (query.isError) return "Couldn't load right now";
	if (query.isPending) return "Loading…";
	return ready;
}

export default function Overview() {
	const { data: me } = useMe();
	const tracks = useTopTracks("short_term");
	const artists = useTopArtists("short_term");
	const recent = useRecentlyPlayed();
	const playlists = useMyPlaylists();
	const dataset = useHistory((s) => s.dataset);
	const playTracks = usePlayer((s) => s.playTracks);
	const playContext = usePlayer((s) => s.playContext);

	// Overview is the page the app opens on and may stay up for days in the tray: the date and the
	// greeting follow the clock, and the figures are worked out again each day (and on new plays).
	const now = useNow(60_000);
	const day = useDailyNow();
	const hasHistory = Boolean(dataset && dataset.ts.length > 0);
	// Plays saved from "recently played" don't make a history: keep suggesting the export until it's in
	// (decided once the saved history has loaded, so the card doesn't flash in and out).
	const historyReady = useHistory((s) => s.status === "ready");
	// A history that couldn't be opened is there all the same: no nudge to import one.
	const unreadable = useHistory((s) => s.storageError !== null);
	const suggestImport = historyReady && !unreadable && !hasImportedHistory(dataset);
	const history = useMemo(() => {
		if (!dataset || !dataset.ts.length) return null;
		const cur = summary(dataset, { from: day - 30 * DAY }, day);
		const prev = summary(dataset, { from: day - 60 * DAY, to: day - 30 * DAY }, day);
		const top = historyTopArtists(dataset, { from: day - 30 * DAY }, "ms", 1)[0];
		const all = summary(dataset, {}, day);
		return { cur, prev, top, all, hours: hourly(dataset, { from: day - 90 * DAY }) };
	}, [dataset, day]);

	const recentStats = useMemo(() => (recent.data ? recentSummary(recent.data) : null), [recent.data]);
	const topGenre = useMemo(() => (artists.data ? genreBreakdown(artists.data)[0] : undefined), [artists.data]);
	const hours: number[] = history?.hours ?? recentStats?.hours ?? Array<number>(24).fill(0);
	const hoursSource = history ? "last 90 days" : "your last 50 plays";
	const noHours = hours.every((ms) => ms === 0);

	const delta = (a: number, b: number) => (b > 0 ? { value: (a - b) / b, label: "vs previous 30 days" } : null);
	const topTracks = tracks.data ?? [];
	const recentPlays = recent.data ?? [];

	const widgets = useOverviewWidgets();
	const rows = overviewRows(widgets);
	const editing = useCustomising("overview");
	// The nudge to import sits under the key stats, or at the top without them.
	const promptOnTop = suggestImport && !widgets.some((w) => w.type === "key-stats");
	const prompt = suggestImport ? (
		<ImportPrompt icon={<Sparkles />} buttonIcon={<Upload aria-hidden className="size-4" />} className={promptOnTop ? undefined : "mt-4"}>
			<strong className="text-fg">Want lifetime minutes?</strong> Spotify's API only shares your last 50 plays.
			Import your Spotify data export to unlock total listening time, streaks, skips, devices and year-by-year
			insights. The app also keeps a log of new plays from now on.
		</ImportPrompt>
	) : null;

	/** Each widget of the Overview, as the page shows it. */
	const content: Partial<Record<WidgetType, ReactNode>> = {
		"now-playing": <NowPlayingCard fallbackTracks={tracks.data} />,
		"key-stats": (
			<section aria-label="Key stats" className="grid grid-cols-1 gap-4 xs:grid-cols-2 xl:grid-cols-4">
				{history ? (
					<>
						<StatTile
							label="Listening time · 30 days"
							icon={<Clock3 />}
							value={formatListening(history.cur.totalMs)}
							delta={delta(history.cur.totalMs, history.prev.totalMs)}
						/>
						<StatTile
							label="Plays · 30 days"
							icon={<Music2 />}
							value={formatCompact(history.cur.streams)}
							delta={delta(history.cur.streams, history.prev.streams)}
						/>
						<StatTile
							label="Top artist · 30 days"
							icon={<Mic2 />}
							value={history.top?.name ?? "–"}
							sub={history.top ? formatListening(history.top.ms) : undefined}
						/>
						<StatTile
							label="Listening streak"
							icon={<Flame />}
							value={pluralize(history.all.currentStreak, "day")}
							sub={`Best: ${pluralize(history.all.longestStreak.days, "day")}`}
						/>
					</>
				) : (
					<>
						<StatTile
							label="Recent listening"
							icon={<Clock3 />}
							value={recentStats?.plays ? formatListening(recentStats.totalMs) : "–"}
							sub={tileStatus(recent, recentStats?.plays ? `Across your last ${pluralize(recentStats.plays, "play")}` : "No plays yet")}
						/>
						<StatTile
							label="Top artist · 4 weeks"
							icon={<Mic2 />}
							value={artists.data?.[0]?.name ?? "–"}
							sub={tileStatus(artists, artists.data?.length ? artists.data[0].genres[0] : "Not enough listening yet")}
						/>
						<StatTile
							label="Top genre · 4 weeks"
							icon={<Tags />}
							value={topGenre?.name ?? "–"}
							sub={tileStatus(artists, topGenre ? "From your top artists" : artists.data?.length ? "Spotify returned no genres" : "Not enough listening yet")}
						/>
						<StatTile
							label="Playlists"
							icon={<CalendarDays />}
							value={playlists.data ? formatNumber(playlists.data.length) : "–"}
							sub={tileStatus(playlists, "In your library")}
						/>
					</>
				)}
			</section>
		),
		"top-tracks": (
			<Section
				id="top-tracks"
				title="Top tracks this month"
				description="Your most-played tracks over the last 4 weeks"
				action={{ to: "/top/tracks", label: "See all" }}
			>
				{tracks.isPending ? (
					<TrackListSkeleton rows={6} showAlbum={false} />
				) : tracks.isError ? (
					<ErrorState error={tracks.error} onRetry={() => void tracks.refetch()} />
				) : !topTracks.length ? (
					<EmptyState icon={<Music2 />} title="Not enough listening yet" className="!py-8">
						Spotify builds your top tracks from a few days of listening. Play some music and check back.
					</EmptyState>
				) : (
					<TrackList
						label="Top tracks this month"
						tracks={topTracks.slice(0, 6)}
						showAlbum={false}
						onPlay={(t) => void playTracks(topTracks, t)}
					/>
				)}
			</Section>
		),
		recent: (
			<Section
				id="recent"
				title="Recently played"
				description="Your latest plays on any device"
				action={{ to: "/recent", label: "See all" }}
			>
				{recent.isPending ? (
					<TrackListSkeleton rows={6} showAlbum={false} />
				) : recent.isError ? (
					<ErrorState error={recent.error} onRetry={() => void recent.refetch()} />
				) : !recentPlays.length ? (
					<EmptyState icon={<Clock3 />} title="No plays yet" className="!py-8">
						Your latest plays on any device appear here.
					</EmptyState>
				) : (
					<TrackList
						label="Recently played"
						tracks={recentPlays.slice(0, 6).map((p) => p.track)}
						showAlbum={false}
						onPlay={(t) =>
							void playTracks(
								recentPlays.map((p) => p.track),
								t,
							)
						}
						extra={(_, i) => formatRelative(Date.parse(recentPlays[i].playedAt))}
					/>
				)}
			</Section>
		),
		"top-artists": (
			<Section id="top-artists" title="Top artists this month" action={{ to: "/top/artists", label: "See all" }}>
				{artists.isPending ? (
					<ShelfSkeleton />
				) : artists.isError ? (
					<ErrorState error={artists.error} onRetry={() => void artists.refetch()} />
				) : !artists.data?.length ? (
					<EmptyState icon={<Mic2 />} title="No top artists yet" className="!py-8">
						Keep listening and your favourite artists will show up here.
					</EmptyState>
				) : (
					<Shelf label="Top artists this month">
						{(artists.data ?? []).slice(0, 20).map((a, i) => (
							<div role="listitem" key={a.id}>
								<MediaCard
									to={`/artist/${a.id}`}
									images={a.images}
									title={a.name}
									subtitle={a.genres[0] ?? "Artist"}
									round
									rank={i + 1}
									onPlay={() => void playContext(a.uri)}
								/>
							</div>
						))}
					</Shelf>
				)}
			</Section>
		),
		"listening-clock": (
			<Section id="clock" title="When you listen" description={`Listening time by hour of day, from ${hoursSource}`}>
				<ChartFrame
					title="Listening clock"
					description={hasHistory ? "Last 90 days" : "Based on recently played"}
					table={
						noHours
							? undefined
							: {
									columns: ["Hour", "Minutes"],
									rows: hours.map((ms, h) => [hourLabel(h), Math.round(ms / 60000)]),
								}
					}
				>
					{/* Without a history the clock comes from recently played: while that loads or
					    fails, say so rather than "no listening". */}
					{!history && recent.isPending ? (
						<div role="status" aria-label="Loading">
							<Skeleton className="h-[200px] w-full rounded-lg" />
						</div>
					) : !history && recent.isError ? (
						<ErrorState error={recent.error} onRetry={() => void recent.refetch()} />
					) : noHours ? (
						<EmptyState icon={<Clock3 />} title="No listening data yet" className="!py-8">
							Once you've played some music, this shows the hours you listen most.
						</EmptyState>
					) : (
						<ColumnChart
							label="Listening time by hour of day"
							formatValue={(v) => formatListening(v)}
							labelEvery={3}
							columns={hours.map((ms, h) => ({
								key: String(h),
								label: hourLabel(h),
								value: ms,
								tooltip: `${hourLabel(h)}–${hourLabel((h + 1) % 24)}`,
							}))}
						/>
					)}
				</ChartFrame>
			</Section>
		),
	};
	const widgetContent = (w: WidgetInstance) => content[w.type];

	const page = widgets.length ? (
		<>
			{promptOnTop ? prompt : null}
			{rows.map((row, i) => {
				// Below what comes before it; the key stats closer, as under the playing song.
				const gap = i ? (row[0].type === "key-stats" ? "mt-6" : "mt-10 lg:mt-12") : promptOnTop ? "mt-6" : undefined;
				return row.length === 2 ? (
					// Two lists side by side once the page has room for both: a container query, so a larger
					// interface size (it scales the content, not the window) gets one column.
					<div key={row[0].id} className="@container">
						<div className="grid grid-cols-1 gap-x-10 @min-[58rem]:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
							{row.map((w) => (
								<div key={w.id} className={cn("min-w-0", gap)}>
									{widgetContent(w)}
								</div>
							))}
						</div>
					</div>
				) : (
					<Fragment key={row[0].id}>
						<div className={gap}>{widgetContent(row[0])}</div>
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
				<Button variant="outline" size="sm" icon={<RotateCcw aria-hidden className="size-4" />} onClick={() => setOverviewWidgets(defaultOverview())}>
					Restore default
				</Button>
			}
		>
			Customise the page to add widgets back.
		</EmptyState>
	);

	return (
		<Page title="Overview">
			<PageHeader
				eyebrow={new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long" }).format(now)}
				title={
					<span className="flex items-center gap-4">
						<Artwork images={me?.images} size={64} round className="hidden size-16 sm:block" />
						<span>
							{greeting(now)}
							{me?.displayName ? <span className="text-muted">, {me.displayName.split(" ")[0]}</span> : null}
						</span>
					</span>
				}
				actions={
					<>
						{suggestImport ? (
							<ButtonLink to="/import" variant="outline" size="sm" icon={<Upload aria-hidden className="size-4" />}>
								Import full history
							</ButtonLink>
						) : null}
						<CustomiseButton page="overview" />
					</>
				}
			/>

			{editing ? (
				// The page as it is for the moment the editor takes to draw.
				<Suspense fallback={page}>
					<OverviewEditor render={widgetContent} />
				</Suspense>
			) : (
				page
			)}
		</Page>
	);
}
