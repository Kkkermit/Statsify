import { Disc3, Mic2, Music2, Play, Shuffle, Tags } from "lucide-react";
import { useMemo, useRef } from "react";
import { Link, Navigate, useParams } from "react-router";
import { decades, genreBreakdown, rankMovement, topAlbumsFromTracks, trackStats } from "../analytics/topLists";
import { ChartFrame, ChartFrameSkeleton } from "../components/charts/ChartFrame";
import { BarList, ColumnChart, Meter, StatTile } from "../components/charts/Charts";
import { CardItem, CardView, CardViewSkeleton } from "../components/pageOptions/CardView";
import { CardViewOptions, SongViewOptions } from "../components/pageOptions/ViewOptions";
import { AlbumFacts } from "../components/media/ArtistNames";
import { TrackList, TrackListSkeleton } from "../components/media/TrackList";
import { Button } from "../components/ui/Button";
import { Segmented } from "../components/ui/Controls";
import { EmptyState, ErrorState, Notice, Skeleton } from "../components/ui/Feedback";
import { Page, PageHeader } from "../components/ui/Layout";
import { cn } from "../lib/cn";
import { formatDuration, formatNumber, formatPercent, pluralize } from "../lib/format";
import { useAddressState } from "../lib/addressState";
import { useScrollMore } from "../lib/hooks";
import { shuffled } from "../lib/shuffle";
import { usePlayer } from "../player/store";
import { AllTime } from "../components/history/AllTime";
import { KeptCopyNotice } from "../components/library/KeptCopyNotice";
import { genreLink } from "../components/widgets/period";
import { useSettings, type DefaultRange } from "../settings/store";
import { useCardOptions, useSongListOptions } from "../settings/pageOptions";
import { useTopArtists, useTopTracks } from "../spotify/queries";
import { TIME_RANGES, type TimeRange } from "../spotify/types";

const KINDS = [
	{ id: "tracks", label: "Tracks", icon: Music2 },
	{ id: "artists", label: "Artists", icon: Mic2 },
	{ id: "albums", label: "Albums", icon: Disc3 },
	{ id: "genres", label: "Genres & eras", icon: Tags },
] as const;

const LONGER: Record<TimeRange, TimeRange | null> = { short_term: "medium_term", medium_term: "long_term", long_term: null };

/** "last 4 weeks" */
const labelOf = (range: TimeRange) => (TIME_RANGES.find((r) => r.value === range) ?? TIME_RANGES[0]).label.toLowerCase();

/** What to do about an empty list. */
const tryNext = (range: TimeRange) => (LONGER[range] ? "Try a longer range." : "Play some music and check back.");

const RANGE_OPTIONS: { value: DefaultRange; label: string; ariaLabel: string }[] = [
	// The label on show, in full: voice control goes by it (WCAG 2.5.3).
	...TIME_RANGES.map((r) => ({ value: r.value, label: r.value === "long_term" ? "Year" : r.short, ariaLabel: r.label })),
	{ value: "all_time", label: "All time", ariaLabel: "All time, from your listening history" },
];

export default function Top() {
	// No redirect from /top: one with nothing to show yet would leave the page blank.
	const { kind = "tracks" } = useParams();
	const defaultRange = useSettings((s) => s.defaultRange);
	const [range, setRange, chosenRange] = useAddressState<DefaultRange>("range", defaultRange, (v) => RANGE_OPTIONS.some((r) => r.value === v));
	const kindsRef = useRef<HTMLElement>(null);
	useScrollMore(kindsRef, kind);
	const current = KINDS.find((k) => k.id === kind);
	if (!current) return <Navigate to="/top/tracks" replace />;
	const allTime = range === "all_time";
	const longer = allTime || kind !== "tracks" ? null : LONGER[range];

	return (
		<Page title={`Top ${current.label.toLowerCase()}`}>
			<PageHeader
				title={`Your top ${current.label.toLowerCase()}`}
				description={allTime ? "Every listen since your first, from your listening history" : `Ranked by Spotify from your listening · ${labelOf(range)}${longer ? `. Arrows compare with the ${labelOf(longer)}.` : ""}`}
				actions={
					// One line on a phone: the choices scroll sideways rather than push the button under them.
					<div className="flex max-w-full min-w-0 items-center gap-2">
						<Segmented label="Time range" value={chosenRange} onChange={setRange} options={RANGE_OPTIONS} />
						{/* All time's rankings and the genres have no rows or cards to arrange. */}
						{allTime || kind === "genres" ? null : kind === "tracks" ? <SongViewOptions columns={["album", "duration"]} /> : <CardViewOptions page="top" />}
					</div>
				}
			>
				<nav ref={kindsRef} aria-label="Chart type" className="-m-1 flex scroll-px-1 gap-1 overflow-x-auto p-1 [scrollbar-width:none]">
					{KINDS.map(({ id, label, icon: Icon }) => (
						<Link
							key={id}
							to={{ pathname: `/top/${id}`, search: chosenRange === defaultRange ? "" : `?range=${chosenRange}` }}
							aria-current={id === kind ? "page" : undefined}
							className={cn(
								"inline-flex h-10 shrink-0 items-center gap-2 rounded-full border px-4 text-sm font-semibold transition-colors",
								id === kind ? "border-transparent bg-fg text-canvas" : "border-line-strong text-muted hover:border-fg hover:text-fg",
							)}
						>
							<Icon aria-hidden className="size-4" />
							{label}
						</Link>
					))}
				</nav>
			</PageHeader>
			{range === "all_time" ? (
				<AllTime kind={current.id} />
			) : kind === "tracks" ? (
				<TopTracks range={range} />
			) : kind === "artists" ? (
				<TopArtists range={range} />
			) : kind === "albums" ? (
				<TopAlbums range={range} />
			) : (
				<TopGenres range={range} />
			)}
		</Page>
	);
}

function TopTracks({ range }: { range: TimeRange }) {
	const tracks = useTopTracks(range);
	const longer = LONGER[range];
	const previous = useTopTracks(longer ?? "long_term");
	const playTracks = usePlayer((s) => s.playTracks);
	const movement = useMemo(() => (longer && tracks.data && previous.isSuccess ? rankMovement(tracks.data, previous.data) : null), [tracks.data, previous.data, previous.isSuccess, longer]);
	const stats = useMemo(() => (tracks.data ? trackStats(tracks.data) : null), [tracks.data]);
	const songs = useSongListOptions();

	if (tracks.isPending) {
		return (
			<>
				{/* Where Play all and Shuffle will be, so the list doesn't drop when they appear. */}
				<div aria-hidden className="mb-6 flex flex-wrap items-center gap-3">
					<Skeleton className="h-11 w-28 rounded-full" />
					<Skeleton className="h-11 w-28 rounded-full" />
				</div>
				<TrackListSkeleton rows={10} density={songs.density} showAlbum={songs.album} />
			</>
		);
	}
	if (!tracks.data) return <ErrorState error={tracks.error} onRetry={() => void tracks.refetch()} />;
	const list = tracks.data;
	if (!list.length) return <EmptyState icon={<Music2 />} title="Not enough listening yet">Spotify needs a little more listening history in this time range. {tryNext(range)}</EmptyState>;

	return (
		<>
			{tracks.isError ? <KeptCopyNotice error={tracks.error} onRetry={() => void tracks.refetch()} /> : null}
			<div className="mb-6 flex flex-wrap items-center gap-3">
				<Button icon={<Play aria-hidden className="size-4 fill-current" />} onClick={() => void playTracks(list)}>
					Play all
				</Button>
				<Button variant="outline" icon={<Shuffle aria-hidden className="size-4" />} onClick={() => void playTracks(shuffled(list))}>
					Shuffle
				</Button>
				{stats ? (
					<p className="text-sm text-muted">
						{pluralize(list.length, "song")} · {pluralize(stats.uniqueArtists, "artist")} · {formatDuration(stats.totalDurationMs)} total
					</p>
				) : null}
			</div>
			<TrackList
				label="Top tracks"
				tracks={list}
				onPlay={(t) => void playTracks(list, t)}
				movement={movement ? (t) => movement.get(t.id) : undefined}
				movementSince={longer ? labelOf(longer) : undefined}
				popularity
				density={songs.density}
				showAlbum={songs.album}
				showDuration={songs.duration}
			/>
		</>
	);
}

function TopArtists({ range }: { range: TimeRange }) {
	const artists = useTopArtists(range);
	const playContext = usePlayer((s) => s.playContext);
	const cards = useCardOptions("top");
	// Set by the links on a genre, wherever one is named.
	const [genre, setGenre] = useAddressState<string>("genre", "", () => true);
	if (artists.isPending) return <CardViewSkeleton options={cards} round />;
	if (!artists.data) return <ErrorState error={artists.error} onRetry={() => void artists.refetch()} />;
	const list = artists.data;
	if (!list.length) return <EmptyState icon={<Mic2 />} title="No top artists yet">Spotify picks them from a few days of listening. {tryNext(range)}</EmptyState>;
	const shown = genre ? list.filter((a) => a.genres.includes(genre)) : list;
	return (
		<>
			{artists.isError ? <KeptCopyNotice error={artists.error} onRetry={() => void artists.refetch()} /> : null}
			{genre ? (
				<div className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-2">
					<p className="text-sm text-muted [overflow-wrap:anywhere]">
						{shown.length} of your top {pluralize(list.length, "artist")} {shown.length === 1 ? "plays" : "play"} <strong className="text-fg">{genre}</strong>
					</p>
					<Button
						variant="outline"
						size="sm"
						onClick={() => {
							setGenre("");
							// The focused button goes with the genre.
							document.querySelector<HTMLElement>("[data-page-heading]")?.focus();
						}}
					>
						Show every artist
					</Button>
				</div>
			) : null}
			<CardView options={cards}>
				{list.map((a, i) =>
					shown.includes(a) ? (
						<CardItem
							key={a.id}
							to={`/artist/${a.id}`}
							images={a.images}
							title={a.name}
							subtitle={(genre ? [genre, ...a.genres.filter((g) => g !== genre)] : a.genres).slice(0, 2).join(", ") || "Artist"}
							round
							rank={i + 1}
							priority={i < 6}
							onPlay={() => void playContext(a.uri)}
						/>
					) : null,
				)}
			</CardView>
		</>
	);
}

function TopAlbums({ range }: { range: TimeRange }) {
	const tracks = useTopTracks(range);
	const playContext = usePlayer((s) => s.playContext);
	const albums = useMemo(() => (tracks.data ? topAlbumsFromTracks(tracks.data) : []), [tracks.data]);
	const cards = useCardOptions("top");
	if (tracks.isPending) return <CardViewSkeleton options={cards} />;
	if (!tracks.data) return <ErrorState error={tracks.error} onRetry={() => void tracks.refetch()} />;
	if (!albums.length) return <EmptyState icon={<Disc3 />} title="No top albums yet">Albums are ranked from your top tracks. {tryNext(range)}</EmptyState>;
	return (
		<>
			{tracks.isError ? <KeptCopyNotice error={tracks.error} onRetry={() => void tracks.refetch()} /> : null}
			<Notice className="mb-6">Spotify has no “top albums” list, so these are ranked from your top 50 songs: albums with more, higher-ranked songs come first.</Notice>
			<CardView options={cards}>
				{albums.map((a, i) => (
					<CardItem
						key={a.id || a.name}
						to={`/album/${a.id}`}
						images={a.images}
						title={a.name}
						subtitle={<AlbumFacts artists={a.artists} year={a.releaseYear} />}
						rank={i + 1}
						priority={i < 6}
						badge={<span className="text-xs text-subtle">{pluralize(a.tracks, "top song")}</span>}
						onPlay={a.uri ? () => void playContext(a.uri) : undefined}
					/>
				))}
			</CardView>
		</>
	);
}

function TopGenres({ range }: { range: TimeRange }) {
	const artists = useTopArtists(range);
	const tracks = useTopTracks(range);
	const genres = useMemo(() => (artists.data ? genreBreakdown(artists.data, 15) : []), [artists.data]);
	const eras = useMemo(() => (tracks.data ? decades(tracks.data) : []), [tracks.data]);
	const stats = useMemo(() => (tracks.data ? trackStats(tracks.data) : null), [tracks.data]);

	if (artists.isPending || tracks.isPending) {
		return (
			<div role="status" aria-label="Loading" className="grid grid-cols-1 gap-6 @4xl:grid-cols-2">
				<ChartFrameSkeleton />
				<ChartFrameSkeleton />
			</div>
		);
	}
	if (!artists.data) return <ErrorState error={artists.error} onRetry={() => void artists.refetch()} />;
	if (!tracks.data) return <ErrorState error={tracks.error} onRetry={() => void tracks.refetch()} />;
	// One explanation rather than a page of zeros.
	if (!artists.data.length && !tracks.data.length) {
		return (
			<EmptyState icon={<Tags />} title="Not enough listening yet">
				Genres and eras come from your top artists and tracks, which Spotify builds from a few days of listening.{" "}
				{tryNext(range)}
			</EmptyState>
		);
	}

	const stale = [artists, tracks].find((q) => q.isError);
	return (
		<>
			{stale ? <KeptCopyNotice error={stale.error} onRetry={() => void Promise.all([artists.refetch(), tracks.refetch()])} /> : null}
			<div className="grid grid-cols-1 gap-6 @4xl:grid-cols-2">
				<ChartFrame
					title="Genres"
					description="Weighted by how high each artist ranks"
					table={genres.length ? { columns: ["Genre", "Share"], rows: genres.map((g) => [g.name, formatPercent(g.weight)]) } : undefined}
				>
					{genres.length ? (
						<BarList label="Top genres" items={genres.map((g) => ({ key: g.name, label: g.name, value: g.weight, display: formatPercent(g.weight), sublabel: `${g.count} of your top artists`, href: genreLink(range, g.name) }))} />
					) : (
						<EmptyState icon={<Tags />} title="No genre data">
							Spotify didn't return genres for your top artists. This happens for some apps since Spotify's 2026 API changes.
						</EmptyState>
					)}
				</ChartFrame>
				<div className="grid grid-cols-1 content-start gap-6">
					<ChartFrame title="Release decades" description="When your top tracks were released" table={eras.length ? { columns: ["Decade", "Songs"], rows: eras.map((d) => [d.label, d.count]) } : undefined}>
						{eras.length ? (
							<ColumnChart label="Top tracks by release decade" formatValue={(v) => pluralize(v, "song")} formatShort={formatNumber} columns={eras.map((d) => ({ key: d.label, label: d.label, value: d.count, tooltip: d.label }))} />
						) : (
							<p className="text-sm text-muted">No release dates available.</p>
						)}
					</ChartFrame>
					{stats?.count ? (
						<div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
							<StatTile label="Average release year" value={stats.avgReleaseYear ?? "–"} />
							<StatTile label="Average song length" value={formatDuration(stats.avgDurationMs)} />
							<div className="card p-5 sm:col-span-2">
								<div className="space-y-5">
									<Meter label="Explicit songs" value={stats.explicitShare} valueText={formatPercent(stats.explicitShare)} />
									<Meter label="Artist variety" value={stats.diversity} valueText={`${pluralize(stats.uniqueArtists, "artist")} in ${pluralize(stats.count, "song")}`} />
									{stats.avgPopularity != null ? (
										<Meter label="Mainstream score" value={stats.avgPopularity / 100} valueText={`${Math.round(stats.avgPopularity)} / 100`} />
									) : (
										<p className="text-sm text-subtle">Mainstream score unavailable: Spotify stopped sharing popularity with development apps in 2026.</p>
									)}
								</div>
							</div>
						</div>
					) : null}
				</div>
			</div>
		</>
	);
}
