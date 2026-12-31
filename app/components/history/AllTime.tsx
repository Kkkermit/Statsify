import { Disc3, Mic2, Music2, Tags, Upload } from "lucide-react";
import { useMemo } from "react";
import { entityRows, genreShares, sortEntities } from "../../analytics/entities";
import * as H from "../../analytics/history";
import { hasListening, type Dataset } from "../../history/dataset";
import { useHistory } from "../../history/store";
import { formatAgo, formatCompact, formatDate, formatListening, formatMinutes, formatNumber, formatPercent, listeningFormat, pluralize, shortListeningFormat } from "../../lib/format";
import { useNow } from "../../lib/hooks";
import { useArtistGenres } from "../../media/art";
import { useTopArtists } from "../../spotify/queries";
import { ChartFrame } from "../charts/ChartFrame";
import { BarList, ColumnChart, StatTile } from "../charts/Charts";
import { FIGURE, streamsNote } from "../charts/figures";
import { ButtonLink } from "../ui/Button";
import { EmptyState, ErrorState, SkeletonRows } from "../ui/Feedback";
import { Rankings } from "./Rankings";
import { HistorySkeleton } from "./HistorySkeleton";
import { OnlyPodcasts } from "./OnlyPodcasts";
import { HistoryUnavailable } from "./HistoryUnavailable";
import { dayLead, streakLead } from "./playsLink";
import { useHistoryPhase } from "./useHistoryPhase";

type AllTimeKind = "tracks" | "artists" | "albums" | "genres";

/** How many of your most-played artists are looked up for genres. */
const GENRE_ARTISTS = 50;
/** A constant, so the rankings' memos keep their cache. */
const ALL_TIME: H.Range = {};

const EVERY_PLAY = { to: "/streams?range=all", hint: "every play" };

function useAllTimeGenres(ds: Dataset) {
	const artists = useMemo(() => sortEntities(entityRows(ds, "artist"), "ms").slice(0, GENRE_ARTISTS), [ds]);
	// Your top artists from Spotify come with their genres: no look-ups for those.
	const top = useTopArtists("long_term");
	const seed = useMemo(() => new Map((top.data ?? []).map((a) => [a.name.trim().toLowerCase(), a.genres])), [top.data]);
	const lookups = useMemo(() => artists.map((a) => ({ name: a.name, uri: a.uri })), [artists]);
	const { known, pending } = useArtistGenres(lookups, seed);
	const shares = useMemo(() => genreShares(artists, known), [artists, known]);
	return { ...shares, pending, artists: artists.length };
}

function Summary({ ds, genres }: { ds: Dataset; genres: ReturnType<typeof useAllTimeGenres> }) {
	const now = useNow(60_000);
	const s = useMemo(() => H.summary(ds, {}, now), [ds, now]);
	if (!s.firstTs || !s.lastTs) return null;
	return (
		<section aria-label="All-time summary" className="mb-8">
			<p className="mb-4 text-sm text-muted">
				Everything from your first listen on <span className="font-semibold text-fg">{formatDate(s.firstTs, { day: "numeric", month: "long", year: "numeric" })}</span> ({formatAgo(s.firstTs, now)}) to your latest, {formatAgo(s.lastTs, now)}.
			</p>
			<div className="grid grid-cols-2 gap-3 xs:gap-4 @3xl:grid-cols-4">
				<StatTile {...FIGURE.streams} value={formatNumber(s.streams)} sub={streamsNote(s.plays)} lead={EVERY_PLAY} />
				<StatTile {...FIGURE.time} value={formatListening(s.totalMs)} sub={formatMinutes(s.totalMs)} lead={EVERY_PLAY} />
				<StatTile {...FIGURE.songs} value={formatCompact(s.uniqueTracks)} sub={`${pluralize(s.uniqueArtists, "artist", formatCompact)} · ${pluralize(s.uniqueAlbums, "album", formatCompact)}`} />
				<StatTile {...FIGURE.days} value={formatNumber(s.activeDays)} sub={`${formatListening(s.avgMsPerActiveDay)} on an average day`} />
				<StatTile {...FIGURE.first} value={formatDate(s.firstTs, { day: "numeric", month: "short", year: "numeric" })} sub={formatAgo(s.firstTs, now)} lead={dayLead(s.firstTs)} />
				<StatTile {...FIGURE.last} value={formatDate(s.lastTs, { day: "numeric", month: "short", year: "numeric" })} sub={formatAgo(s.lastTs, now)} lead={dayLead(s.lastTs)} />
				<StatTile {...FIGURE.longestStreak} value={pluralize(s.longestStreak.days, "day")} sub={s.longestStreak.start ? `From ${formatDate(s.longestStreak.start)}` : undefined} lead={streakLead(s.longestStreak)} />
				<StatTile
					{...FIGURE.topGenre}
					value={genres.genres[0]?.name ?? (genres.pending ? "Looking…" : "–")}
					sub={genres.genres.length ? genres.genres.slice(1, 4).map((g) => g.name).join(" · ") || undefined : genres.pending ? `Checking ${pluralize(genres.pending, "artist")}` : "No genre data"}
				/>
			</div>
		</section>
	);
}

function Genres({ ds, genres, now }: { ds: Dataset; genres: ReturnType<typeof useAllTimeGenres>; now: number }) {
	const years = useMemo(() => H.years(ds), [ds]);
	const mostInAYear = Math.max(...years.map((y) => y.ms));
	const genreTime = listeningFormat(genres.genres[0]?.ms ?? 0);
	const covered = genres.totalMs ? genres.coveredMs / genres.totalMs : 0;
	return (
		<div className="grid grid-cols-1 gap-6 @4xl:grid-cols-2">
			<ChartFrame
				title="Genres, all time"
				description={`By listening time of your ${genres.artists === 1 ? "most-played artist" : `${genres.artists} most-played artists`}. Spotify tags artists, not songs, and an artist can have several genres.`}
				table={genres.genres.length ? { columns: ["Genre", "Minutes", "Artists", "Share"], rows: genres.genres.map((g) => [g.name, Math.round(g.ms / 60_000), g.artists, formatPercent(g.share)]) } : undefined}
			>
				{genres.genres.length ? (
					<>
						<BarList
							label="Top genres all time"
							items={genres.genres.map((g) => ({
								key: g.name,
								label: g.name,
								sublabel: `${pluralize(g.artists, "artist")} · ${pluralize(g.streams, "stream")}`,
								value: g.ms,
								display: genreTime(g.ms),
							}))}
						/>
						<p className="mt-3 text-xs text-subtle">
							{genres.pending ? `Still looking up ${pluralize(genres.pending, "artist")}… ` : ""}Covers {formatPercent(covered)} of the time you spent with these artists.
						</p>
					</>
				) : genres.pending ? (
					<SkeletonRows rows={6} />
				) : (
					<EmptyState icon={<Tags />} title="No genre data">
						Spotify didn't return genres for your most-played artists.
					</EmptyState>
				)}
			</ChartFrame>
			<ChartFrame title="Listening per year" description="Listening time each year since your first listen" table={{ columns: ["Year", "Hours", "Streams"], rows: years.map((y) => [y.year, Math.round(y.ms / 3_600_000), y.plays]) }}>
				<ColumnChart
					label="Listening per year"
					formatValue={listeningFormat(mostInAYear)}
					formatShort={shortListeningFormat(mostInAYear)}
					columns={years.map((y) => ({ key: String(y.year), label: String(y.year), value: y.ms, tooltip: `${y.year} · ${pluralize(y.plays, "stream")}`, soFar: y.year === new Date(now).getFullYear() }))}
				/>
			</ChartFrame>
		</div>
	);
}

/** Spotify's own charts stop at a year: this adds up the whole listening history. */
export function AllTime({ kind }: { kind: AllTimeKind }) {
	const dataset = useHistory((s) => s.dataset);
	const history = useHistoryPhase();
	if (history.phase === "error") return <ErrorState error={history.error} onRetry={history.retry} />;
	if (history.phase === "loading") return <HistorySkeleton />;
	if (history.phase === "unavailable") return <HistoryUnavailable />;
	if (!dataset?.ts.length) {
		if (hasListening(dataset)) return <OnlyPodcasts />;
		return (
			<EmptyState
				icon={kind === "artists" ? <Mic2 /> : kind === "albums" ? <Disc3 /> : <Music2 />}
				title="All time comes from your listening history"
				className="card"
				action={
					<ButtonLink to="/import" icon={<Upload aria-hidden className="size-4" />}>
						Import your Spotify history
					</ButtonLink>
				}
			>
				Spotify's charts stop at a year. Import your Spotify data export to see every listen since your first, or let the app save new plays as you go.
			</EmptyState>
		);
	}
	return <AllTimeView ds={dataset} kind={kind} />;
}

function AllTimeView({ ds, kind }: { ds: Dataset; kind: AllTimeKind }) {
	const now = useNow(60_000);
	const genres = useAllTimeGenres(ds);
	return (
		<>
			<Summary ds={ds} genres={genres} />
			{kind === "genres" ? (
				<Genres ds={ds} genres={genres} now={now} />
			) : (
				<Rankings ds={ds} range={ALL_TIME} rangeLabel="All time" now={now} fixedKind={kind === "tracks" ? "track" : kind === "artists" ? "artist" : "album"} className="mt-0" />
			)}
		</>
	);
}
