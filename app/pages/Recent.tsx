import { History, Upload } from "lucide-react";
import { useMemo } from "react";
import { Link } from "react-router";
import { recentSummary } from "../analytics/topLists";
import { StatTile, StatTileSkeleton } from "../components/charts/Charts";
import { FIGURE } from "../components/charts/figures";
import { TrackList, TrackListSkeleton } from "../components/media/TrackList";
import { ButtonLink } from "../components/ui/Button";
import { Segmented } from "../components/ui/Controls";
import { EmptyState, ErrorState, Skeleton, SkeletonRows } from "../components/ui/Feedback";
import { Page, PageHeader } from "../components/ui/Layout";
import { HistoryUnavailable } from "../components/history/HistoryUnavailable";
import { openEntity } from "../components/history/sheetStore";
import { useHistoryPhase } from "../components/history/useHistoryPhase";
import { FLAG } from "../history/dataset";
import { useHistory } from "../history/store";
import { useAddressState } from "../lib/addressState";
import { dayLabel, formatDuration, formatListening, formatNumber, formatTime, pluralize } from "../lib/format";
import { useDailyNow } from "../lib/hooks";
import { usePlayer } from "../player/store";
import { useRecentlyPlayed } from "../spotify/queries";
import type { RecentPlay } from "../spotify/types";
import { SongViewOptions } from "../components/pageOptions/ViewOptions";
import { useSongListOptions } from "../settings/pageOptions";

const LOG_SHOWN = 300;

function groupByDay(plays: RecentPlay[], today: number): { label: string; plays: RecentPlay[]; ms: number }[] {
	const groups = new Map<string, { label: string; plays: RecentPlay[]; ms: number }>();
	for (const p of plays) {
		const d = new Date(p.playedAt);
		const key = d.toDateString();
		const g = groups.get(key) ?? { label: dayLabel(d, today), plays: [], ms: 0 };
		g.plays.push(p);
		g.ms += p.track.durationMs;
		groups.set(key, g);
	}
	return [...groups.values()];
}

export default function Recent() {
	const recent = useRecentlyPlayed();
	const dataset = useHistory((s) => s.dataset);
	const history = useHistoryPhase();
	const playTracks = usePlayer((s) => s.playTracks);
	const [view, setView, chosenView] = useAddressState<"spotify" | "log">("view", "spotify", (v) => v === "log");
	const stats = useMemo(() => (recent.data ? recentSummary(recent.data) : null), [recent.data]);
	// On a page left open over midnight, "Today" becomes "Yesterday".
	const today = useDailyNow();
	const groups = useMemo(() => (recent.data ? groupByDay(recent.data, today) : []), [recent.data, today]);
	const songs = useSongListOptions();

	const log = useMemo(() => {
		if (!dataset) return [];
		const out: { ts: number; track: number; name: string; artist: string; ms: number; estimated: boolean; skipped: boolean }[] = [];
		for (let i = dataset.ts.length - 1; i >= 0 && out.length < LOG_SHOWN; i--) {
			const t = dataset.tracks[dataset.track[i]];
			out.push({
				ts: dataset.ts[i],
				track: dataset.track[i],
				name: t.n,
				artist: dataset.artists[t.a],
				ms: dataset.ms[i],
				estimated: Boolean(dataset.flags[i] & FLAG.estimated),
				skipped: Boolean(dataset.flags[i] & FLAG.skipped),
			});
		}
		return out;
	}, [dataset]);

	return (
		<Page title="Recently played">
			<PageHeader
				title="Recently played"
				description="Spotify shares your last 50 plays. This app saves them as you go, building a longer log over time."
				actions={
					// One line on a phone: the choices scroll sideways rather than push the button under them.
					<div className="flex max-w-full min-w-0 items-center gap-2">
						<Segmented
							label="Source"
							value={chosenView}
							onChange={setView}
							options={[
								{ value: "spotify", label: "Last 50" },
								{ value: "log", label: `Saved log${dataset ? ` (${formatNumber(dataset.ts.length)})` : ""}` },
							]}
						/>
						{view === "spotify" ? <SongViewOptions columns={["album", "duration"]} /> : null}
					</div>
				}
			/>

			{view === "spotify" ? (
				recent.isPending ? (
					<>
						<div className="mb-8 grid grid-cols-1 gap-4 xs:grid-cols-3">
							{Array.from({ length: 3 }, (_, i) => (
								<StatTileSkeleton key={i} />
							))}
						</div>
						<div aria-hidden className="mb-2 flex h-7 items-center px-2">
							<Skeleton className="h-5 w-24" />
						</div>
						<TrackListSkeleton rows={10} density={songs.density} showAlbum={songs.album} />
					</>
				) : recent.isError ? (
					<ErrorState error={recent.error} onRetry={() => void recent.refetch()} />
				) : !recent.data?.length ? (
					<EmptyState icon={<History />} title="Nothing played yet">
						Play some music on Spotify and it will appear here.
					</EmptyState>
				) : (
					<>
						{stats ? (
							<div className="mb-8 grid grid-cols-1 gap-4 xs:grid-cols-3">
								<StatTile {...FIGURE.time} value={formatListening(stats.totalMs)} sub={pluralize(stats.plays, "play")} />
								<StatTile {...FIGURE.artists} value={stats.uniqueArtists} />
								<StatTile label="Time span" value={formatListening(stats.spanMs)} sub="From first to last play" />
							</div>
						) : null}
						<div className="space-y-8">
							{groups.map((g) => (
								<section key={g.label} aria-label={g.label}>
									<h2 className="mb-2 flex items-baseline justify-between gap-3 px-2 text-lg font-bold">
										{g.label}
										<span className="text-sm font-medium text-muted">
											{pluralize(g.plays.length, "play")} · {formatListening(g.ms)}
										</span>
									</h2>
									<TrackList
										label={`Played ${g.label}`}
										tracks={g.plays.map((p) => p.track)}
										onPlay={(t) => void playTracks(g.plays.map((p) => p.track), t)}
										extra={(_, i) => formatTime(Date.parse(g.plays[i].playedAt))}
										density={songs.density}
										showAlbum={songs.album}
										showDuration={songs.duration}
									/>
								</section>
							))}
						</div>
					</>
				)
			) : history.phase === "loading" ? (
				<div className="card p-2">
					<SkeletonRows rows={10} />
				</div>
			) : history.phase === "error" ? (
				<ErrorState error={history.error} onRetry={history.retry} />
			) : history.phase === "unavailable" ? (
				<HistoryUnavailable />
			) : !log.length ? (
				<EmptyState
					icon={<Upload />}
					title="Your saved log is empty"
					action={
						<ButtonLink to="/import" icon={<Upload aria-hidden className="size-4" />}>
							Import history
						</ButtonLink>
					}
				>
					Plays are saved automatically while the app is open. Import your Spotify data export to fill in everything before that.
				</EmptyState>
			) : (
				<>
					<div className="card overflow-clip">
						<table className="w-full text-left text-sm">
							<caption className="sr-only">Most recent 300 plays in your saved log</caption>
							<thead className="sticky-head text-muted shadow-[0_1px_0_var(--border)]">
								<tr>
									{/* The song takes the width the figures don't need: left to the table, a phone gives it 75 px. */}
									<th scope="col" className="w-full px-4 py-3 font-semibold">
										Song
									</th>
									<th scope="col" className="hidden px-4 py-3 font-semibold sm:table-cell">
										When
									</th>
									<th scope="col" className="px-4 py-3 text-right font-semibold">
										Listened
									</th>
								</tr>
							</thead>
							<tbody>
								{log.map((row, i) => (
									<tr key={`${row.ts}-${i}`} className="border-b border-line last:border-0 hover:bg-surface-2">
										<td className="max-w-0 px-4 py-2.5">
											<button
												type="button"
												onClick={() => openEntity({ ref: { kind: "track", track: row.track } })}
												className="block max-w-full scroll-mt-14 truncate text-left font-semibold text-fg underline-offset-2 hover:underline focus-visible:underline"
											>
												{row.name}
											</button>
											<p className="truncate text-muted">{row.artist}</p>
											{/* In place of the When column on phones. It wraps at 320 px: a cut date would lose its time. */}
											<p className="text-xs text-subtle sm:hidden">
												{dayLabel(new Date(row.ts), today)}, {formatTime(row.ts)}
											</p>
										</td>
										<td className="hidden px-4 py-2.5 whitespace-nowrap text-muted sm:table-cell">
											{dayLabel(new Date(row.ts), today)}, {formatTime(row.ts)}
										</td>
										<td className="px-4 py-2.5 text-right whitespace-nowrap text-muted tabular-nums">
											{row.estimated ? "≈ " : ""}
											{formatDuration(row.ms)}
											{row.skipped ? <span className="ml-1 text-xs text-subtle"> skipped</span> : null}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
					{dataset && dataset.ts.length > log.length ? (
						<p className="mt-4 text-sm text-muted">
							The latest {LOG_SHOWN} of {pluralize(dataset.ts.length, "play")}.{" "}
							<Link to="/streams?range=all" className="font-semibold text-fg underline underline-offset-2 hover:text-accent-text">
								See every play on Streams
							</Link>
						</p>
					) : null}
				</>
			)}
		</Page>
	);
}
