import { Disc3, ExternalLink, Play } from "lucide-react";
import { lazy, Suspense, useMemo, useState } from "react";
import { useParams } from "react-router";
import { artistAlbums, type EntityRef, type EntityRow } from "../analytics/entities";
import { artistHistory, type ArtistHistory } from "../analytics/history";
import { HistoryUnavailable } from "../components/history/HistoryUnavailable";
import { MostPlayedAlbums, MostPlayedSongs } from "../components/history/MostPlayed";
import { openEntity } from "../components/history/sheetStore";
import { useHistoryPhase } from "../components/history/useHistoryPhase";
import { monthTick } from "../components/charts/bucketLabels";
import { ChartFrame } from "../components/charts/ChartFrame";
import { AreaChart, StatTile, StatTileSkeleton } from "../components/charts/Charts";
import { FIGURE } from "../components/charts/figures";
import { Artwork } from "../components/media/Artwork";
import { TiltCover } from "../components/media/TiltCover";
import { CardGrid, CardGridSkeleton, MediaCard } from "../components/media/Cards";
import { TrackList, TrackListSkeleton } from "../components/media/TrackList";
import { PlayButton } from "../components/player/PlayButton";
import { Button, ButtonLink } from "../components/ui/Button";
import { Badge } from "../components/ui/Controls";
import { EmptyState, ErrorState, Skeleton } from "../components/ui/Feedback";
import { Page, Section } from "../components/ui/Layout";
import type { Dataset } from "../history/dataset";
import { useHistory } from "../history/store";
import { cn } from "../lib/cn";
import { formatCompact, formatDate, formatListening, formatNumber } from "../lib/format";
import { openExternal } from "../lib/platform";
import { usePlayer } from "../player/store";
import { useSections } from "../settings/pageOptions";
import { useArtistSongs, useLikedHere } from "../spotify/artistSongs";
import { SpotifyError } from "../spotify/client";
import { useArtist, useArtistAlbums, useTopTracks } from "../spotify/queries";
import { TIME_RANGES, type AlbumRef, type Artist as ArtistDetails, type Track } from "../spotify/types";
import { CustomisableSections, type SectionDef } from "../components/customise/CustomisableSections";
import { CustomiseButton } from "../components/customise/CustomiseButton";
import { KeptCopyNotice } from "../components/library/KeptCopyNotice";
import { ItemMenu } from "../components/pageOptions/StartHere";
import { useStartGone } from "../components/pageOptions/useStartGone";

// Optional: the page is whole without it if its code can't be fetched.
const ArtistNote = lazy(() => import("../components/history/ArtistNote").catch(() => ({ default: () => null })));

/** In their default order. Saved layouts keep the ids. */
const SECTIONS = ["ranking", "history", "in-top", "liked", "songs", "albums"];

/** With fewer songs of your own to show, Spotify's search is asked for some. */
const ENOUGH_SONGS = 5;

const LIKED_SHOWN = 5;

function LikedSongs({ artist, songs }: { artist: string; songs: Track[] }) {
	const playTracks = usePlayer((s) => s.playTracks);
	const [all, setAll] = useState(false);
	return (
		<Section id="liked" title="Songs you've liked" description="From your Liked Songs, as Statsify last loaded them">
			<TrackList label={`Songs you've liked by ${artist}`} tracks={all ? songs : songs.slice(0, LIKED_SHOWN)} onPlay={(t) => void playTracks(songs, t)} />
			{songs.length > LIKED_SHOWN ? (
				<Button variant="outline" size="sm" className="mt-3" aria-expanded={all} onClick={() => setAll((v) => !v)}>
					{all ? "Show fewer" : `Show all ${formatNumber(songs.length)}`}
				</Button>
			) : null}
		</Section>
	);
}

/** The artist's highest place in your top tracks over each range; `unknown` says why there's none to tell yet. */
function Ranking({ ranks }: { ranks: { label: string; rank: number | null; unknown: string | null }[] }) {
	return (
		<section aria-label="Your ranking" className="card mt-10 p-5 first:mt-0 sm:px-6 lg:mt-12">
			{ranks.some((r) => r.rank || r.unknown) ? (
				<>
					<p className="text-sm font-medium text-muted">Their highest place in your top tracks</p>
					<dl className="mt-3 grid grid-cols-3 gap-3 sm:gap-6">
						{ranks.map((r) => (
							<div key={r.label} className="flex min-w-0 flex-col-reverse justify-end">
								<dt className="mt-1 text-xs text-muted sm:text-sm">{r.label}</dt>
								{r.rank ? (
									<dd className="text-3xl font-extrabold tracking-tight">#{r.rank}</dd>
								) : (
									<dd className="flex min-h-9 items-center text-sm font-semibold sm:text-base">{r.unknown ?? "Not ranked"}</dd>
								)}
							</div>
						))}
					</dl>
				</>
			) : (
				<p className="text-sm text-muted">
					<span className="font-semibold text-fg">Not ranked.</span> None of their songs are in your top 50 for the last 4 weeks, 6 months or year.
				</p>
			)}
		</section>
	);
}

function YourListening({
	artist,
	ds,
	history,
	played,
	releases,
}: {
	artist: ArtistDetails;
	ds: Dataset;
	history: ArtistHistory;
	played: { ref: EntityRef; albums: EntityRow[] };
	releases: AlbumRef[] | undefined;
}) {
	const chart = history.series.length > 1;
	const beside = history.tracks.length > 0 && (chart || played.albums.length > 0);
	return (
		<Section
			id="history"
			title={`You and ${artist.name}`}
			description="From your listening history"
			action={
				<Button variant="outline" size="sm" onClick={() => openEntity({ ref: played.ref })}>
					All your stats
				</Button>
			}
		>
			{/* By the section's own width: a sidebar on either side leaves it half a laptop's window. */}
			<div className="@container/you">
				<div className="grid grid-cols-1 gap-4 @xs:grid-cols-2 @4xl:grid-cols-4">
					<StatTile {...FIGURE.time} value={formatListening(history.ms)} />
					<StatTile {...FIGURE.streams} value={formatNumber(history.plays)} />
					<StatTile {...FIGURE.rankByTime} value={history.rank ? `#${history.rank}` : "–"} sub="Among your artists" />
					<StatTile {...FIGURE.first} value={history.firstTs ? formatDate(history.firstTs) : "–"} sub={history.lastTs ? `Last: ${formatDate(history.lastTs)}` : undefined} />
				</div>
				<div className={cn("mt-6 grid grid-cols-1 items-start gap-6", beside && "@4xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] @4xl:grid-rows-[auto_1fr]")}>
					{chart ? (
						<ChartFrame title="Listening over time" table={{ columns: ["Month", "Minutes"], rows: history.series.map((p) => [formatDate(p.t, { month: "short", year: "numeric" }), Math.round(p.ms / 60000)]) }}>
							<AreaChart label={`Monthly listening to ${artist.name}`} points={history.series.map((p) => ({ t: p.t, v: p.ms / 60000 }))} formatX={(t) => formatDate(t, { month: "long", year: "numeric" })} formatTick={monthTick} formatValue={(v) => `${Math.round(v)} min`} height={200} />
						</ChartFrame>
					) : null}
					{history.tracks.length ? (
						<MostPlayedSongs
							artist={artist.name}
							songs={history.tracks}
							ds={ds}
							releases={releases}
							className={beside ? "@4xl:col-start-2 @4xl:row-span-2 @4xl:row-start-1" : undefined}
						/>
					) : null}
					{played.albums.length ? <MostPlayedAlbums albums={played.albums} releases={releases} /> : null}
				</div>
				{/* Last, so that nothing being read moves as it arrives. */}
				<Suspense>
					<ArtistNote name={artist.name} uri={artist.uri} />
				</Suspense>
			</div>
		</Section>
	);
}

export default function Artist() {
	const { id } = useParams();
	const artist = useArtist(id);
	const albums = useArtistAlbums(id);
	const short = useTopTracks("short_term");
	const medium = useTopTracks("medium_term");
	const long = useTopTracks("long_term");
	const dataset = useHistory((s) => s.dataset);
	const { phase } = useHistoryPhase();
	const playContext = usePlayer((s) => s.playContext);
	const playTracks = usePlayer((s) => s.playTracks);
	const a = artist.data;
	useStartGone("artist", id, artist.error);

	const inTop = useMemo(() => {
		const seen = new Set<string>();
		const out: Track[] = [];
		for (const list of [short.data, medium.data, long.data]) {
			for (const t of list ?? []) {
				if (t.artists.some((x) => x.id === id) && !seen.has(t.id)) {
					seen.add(t.id);
					out.push(t);
				}
			}
		}
		return out;
	}, [short.data, medium.data, long.data, id]);

	const ranks = TIME_RANGES.map((r) => {
		const query = r.value === "short_term" ? short : r.value === "medium_term" ? medium : long;
		const idx = query.data?.findIndex((t) => t.artists.some((x) => x.id === id)) ?? -1;
		// Until the list arrives, or if it fails, there's no rank to tell.
		const unknown = query.isPending ? "Loading…" : query.data ? null : "Couldn't load right now";
		return { label: r.label, rank: idx >= 0 ? idx + 1 : null, unknown };
	});

	const history = useMemo(() => (dataset && a ? artistHistory(dataset, a.name) : null), [dataset, a]);
	const played = useMemo(() => {
		if (!dataset || !history) return null;
		return { ref: { kind: "artist" as const, artist: history.artist }, albums: artistAlbums(dataset, history.artist, 4).filter((al) => al.streams > 0) };
	}, [dataset, history]);
	// Without Spotify's list, the covers are looked up one by one.
	const releases = albums.data ?? (albums.isError ? [] : undefined);

	const liked = useLikedHere(id);
	const { hidden } = useSections("artist", SECTIONS);
	const settled = phase !== "loading" && liked.ready && ![short, medium, long].some((q) => q.isPending);
	const few = settled && Math.max(history?.tracks.length ?? 0, inTop.length, liked.songs.length) < ENOUGH_SONGS;
	const found = useArtistSongs(a, few && !hidden.includes("songs"));

	// Everything that failed with it, or the page would come back without its ranks and albums.
	const retry = () => {
		for (const query of [artist, albums, short, medium, long]) if (query.isError) void query.refetch();
	};
	const gone = artist.error instanceof SpotifyError && artist.error.status === 404;
	if (artist.isError && (!a || gone)) return <Page title="Artist"><ErrorState pageHeading error={artist.error} onRetry={retry} /></Page>;

	const outOfDate = [artist, albums, short, medium, long].find((q) => q.isError && q.data);
	const sections: SectionDef[] = [{ id: "ranking", title: "Your ranking", content: <Ranking ranks={ranks} /> }];
	if (a && dataset && history && played)
		sections.push({
			id: "history",
			title: "Your listening",
			content: <YourListening artist={a} ds={dataset} history={history} played={played} releases={releases} />,
		});
	else if (phase === "unavailable") sections.push({ id: "history", title: "Your listening", content: <HistoryUnavailable className="mt-8 first:mt-0" /> });
	// Nothing says there's no history until it has opened and the artist's name is here to look for in it.
	else if (phase === "loading" || (dataset?.ts.length && !a))
		sections.push({
			id: "history",
			title: "Your listening",
			content: (
				<div role="status" aria-label="Loading your history with this artist" className="@container mt-10 first:mt-0 lg:mt-12">
					<Skeleton className="mb-4 h-7 w-64 max-w-full" />
					<div className="grid grid-cols-1 gap-4 @xs:grid-cols-2 @4xl:grid-cols-4">
						{Array.from({ length: 4 }, (_, i) => (
							<StatTileSkeleton key={i} />
						))}
					</div>
				</div>
			),
		});
	else if (phase === "ready" && dataset === null)
		sections.push({
			id: "history",
			title: "Your listening",
			content: (
				<div className="card mt-8 flex flex-col items-start gap-3 p-5 first:mt-0 sm:flex-row sm:items-center">
					<p className="flex-1 text-sm text-muted">Import your listening history to see how many hours you've spent with this artist, when you first heard them and more.</p>
					<ButtonLink to="/import" size="sm" variant="outline">
						Import history
					</ButtonLink>
				</div>
			),
		});
	if (inTop.length)
		sections.push({
			id: "in-top",
			title: "In your top tracks",
			content: (
				<Section id="in-top" title="In your top tracks">
					<TrackList label={`Your top tracks by ${a?.name ?? "this artist"}`} tracks={inTop} onPlay={(t) => void playTracks(inTop, t)} />
				</Section>
			),
		});
	if (liked.songs.length) sections.push({ id: "liked", title: "Songs you've liked", content: <LikedSongs key={id} artist={a?.name ?? "this artist"} songs={liked.songs} /> });
	if (a && (few || found.data))
		sections.push({
			id: "songs",
			title: "Songs",
			content: (
				<Section id="songs" title="Songs" description="Some of their songs, from Spotify's search">
					{found.isPending ? (
						<TrackListSkeleton rows={10} />
					) : found.isError ? (
						<ErrorState error={found.error} onRetry={() => void found.refetch()} />
					) : found.data.length ? (
						<TrackList label={`Songs by ${a.name}`} tracks={found.data} onPlay={(t) => void playTracks(found.data, t)} />
					) : (
						<p className="text-sm text-muted">Spotify's search didn't find any songs by this artist.</p>
					)}
				</Section>
			),
		});
	sections.push({
		id: "albums",
		title: "Albums and singles",
		content: (
			<Section id="albums" title="Albums and singles">
				{albums.isPending ? (
					<CardGridSkeleton count={6} />
				) : !albums.data ? (
					<ErrorState error={albums.error} onRetry={() => void albums.refetch()} />
				) : !albums.data.length ? (
					<EmptyState icon={<Disc3 />} title="No albums found" className="py-8">
						Spotify didn't return any albums or singles for this artist.
					</EmptyState>
				) : (
					<CardGrid>
						{albums.data.map((al) => (
							<MediaCard
								key={al.id}
								to={`/album/${al.id}`}
								images={al.images}
								title={al.name}
								subtitle={[al.releaseYear, al.albumType === "single" ? "Single" : al.albumType === "compilation" ? "Compilation" : "Album"].filter(Boolean).join(" · ")}
								onPlay={() => void playContext(al.uri)}
							/>
						))}
					</CardGrid>
				)}
			</Section>
		),
	});

	return (
		<Page title={a?.name ?? "Artist"}>
			<header className="relative mb-10 flex flex-col items-center gap-6 text-center sm:@md:flex-row sm:@md:items-end sm:@md:text-left">
				{a ? (
					<TiltCover className="w-fit shrink-0 rounded-full">
						<Artwork images={a.images} size={224} round priority alt={a.name} className="size-44 shadow-pop sm:size-56" />
					</TiltCover>
				) : (
					<Skeleton className="size-44 rounded-full sm:size-56" />
				)}
				<div className="min-w-0 flex-1">
					<p className="eyebrow">Artist</p>
					<h1 tabIndex={-1} data-page-heading className="mt-2 text-4xl font-extrabold tracking-tight text-balance outline-none sm:text-6xl">
						{/* Focus lands here on navigation: until the name arrives, it says what's coming. */}
						{a?.name ?? (
							<>
								<span className="sr-only">Loading artist</span>
								{/* A set width on phones: centred, the heading is only as wide as what's in it. */}
								<Skeleton className="mx-auto h-12 w-56 max-w-full sm:@md:mx-0 sm:@md:w-1/2" />
							</>
						)}
					</h1>
					<div className="mt-4 flex flex-wrap justify-center gap-2 sm:@md:justify-start">
						{a?.genres.slice(0, 4).map((g) => <Badge key={g}>{g}</Badge>)}
						{a?.followers != null ? <Badge tone="accent">{formatCompact(a.followers)} followers</Badge> : null}
					</div>
				</div>
			</header>

			<div className="mb-8 flex flex-wrap items-center justify-center gap-3 sm:@md:justify-start">
				<PlayButton size="lg" icon={<Play aria-hidden className="size-5 fill-current" />} disabled={!a} onPlay={() => a && void playContext(a.uri)}>
					Play
				</PlayButton>
				{a ? (
					<>
						<Button size="lg" variant="ghost" wrap icon={<ExternalLink aria-hidden className="size-4" />} onClick={() => void openExternal(a.uri)}>
							Open in Spotify
						</Button>
						<ItemMenu item={{ kind: "artist", id: a.id, name: a.name }} />
					</>
				) : null}
				<div className="sm:@md:ml-auto">
					<CustomiseButton page="artist" />
				</div>
			</div>

			<div>
				{outOfDate ? <KeptCopyNotice error={outOfDate.error} onRetry={retry} /> : null}
				<CustomisableSections page="artist" defaults={SECTIONS} sections={sections} />
			</div>
		</Page>
	);
}
