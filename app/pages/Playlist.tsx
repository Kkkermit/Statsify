import { ArrowDownUp, ChartColumn, ExternalLink, FolderPlus, ListMusic, Pin, PinOff, Play, Shuffle } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useParams } from "react-router";
import { decades, trackStats } from "../analytics/topLists";
import { ChartFrame } from "../components/charts/ChartFrame";
import { AreaChart, BarList, ColumnChart, Meter, StatTile } from "../components/charts/Charts";
import { FIGURE } from "../components/charts/figures";
import { Artwork } from "../components/media/Artwork";
import { TiltCover } from "../components/media/TiltCover";
import { TrackList, TrackListSkeleton } from "../components/media/TrackList";
import { PlayButton } from "../components/player/PlayButton";
import { Button, ROUND_OUTLINE } from "../components/ui/Button";
import { Badge, Select } from "../components/ui/Controls";
import { EmptyState, ErrorState, Skeleton, SkeletonRows } from "../components/ui/Feedback";
import { Page } from "../components/ui/Layout";
import { cn } from "../lib/cn";
import { formatDate, formatDuration, formatListening, formatNumber, formatPercent, pluralize } from "../lib/format";
import { useBackState } from "../lib/backState";
import { useDebounced } from "../lib/hooks";
import { openExternal } from "../lib/platform";
import { usePlayer } from "../player/store";
import { usePlaylistSort, type PlaylistSort } from "../settings/playlistPrefs";
import { PLAYLIST_MAX } from "../spotify/endpoints";
import { usePlaylist, usePlaylistItems } from "../spotify/queries";
import type { PlaylistItem, Track } from "../spotify/types";
import { FilterInput } from "../components/ui/FilterInput";
import { AddToFolderDialog } from "../components/library/PlaylistFolders";
import { KeptCopyNotice } from "../components/library/KeptCopyNotice";
import { SpotifyError } from "../spotify/client";
import { useShelf } from "../library/shelf";
import { usePinToggle } from "../library/usePinToggle";
import { compareNames, matchesTrack } from "../lib/search";
import { ItemMenu } from "../components/pageOptions/StartHere";
import { useStartGone } from "../components/pageOptions/useStartGone";
import { SongViewOptions } from "../components/pageOptions/ViewOptions";
import { useSongListOptions } from "../settings/pageOptions";

const SORTS: { value: PlaylistSort; label: string }[] = [
	{ value: "position", label: "Playlist order" },
	{ value: "title", label: "Title" },
	{ value: "artist", label: "Artist" },
	{ value: "album", label: "Album" },
	{ value: "added", label: "Date added" },
	{ value: "duration", label: "Duration" },
];

const addedAt = (i: PlaylistItem) => (i.addedAt ? Date.parse(i.addedAt) : 0);

function sortItems(items: PlaylistItem[], key: PlaylistSort, desc: boolean): PlaylistItem[] {
	if (key === "position") return desc ? [...items].reverse() : items;
	const by: Record<Exclude<PlaylistSort, "position">, (a: PlaylistItem, b: PlaylistItem) => number> = {
		title: (a, b) => compareNames(a.track.name, b.track.name),
		artist: (a, b) => compareNames(a.track.artists[0]?.name ?? "", b.track.artists[0]?.name ?? ""),
		album: (a, b) => compareNames(a.track.album.name, b.track.album.name),
		added: (a, b) => addedAt(a) - addedAt(b),
		duration: (a, b) => a.track.durationMs - b.track.durationMs,
	};
	const sorted = [...items].sort(by[key]);
	return desc ? sorted.reverse() : sorted;
}

/** "Add to folder", "In Chill", or "In Chill +2". */
function FolderLabel({ names }: { names: string[] }) {
	if (!names.length) return "Add to folder";
	return (
		<>
			<span className="max-w-64 truncate">In {names[0]}</span>
			{names.length > 1 ? ` +${names.length - 1}` : null}
		</>
	);
}

/** Smaller on a phone, so that the secondary actions take two short rows, not four tall ones. */
const SECONDARY = "max-sm:h-9 max-sm:px-3";

export default function Playlist() {
	const { id } = useParams();
	// A search or an open panel mustn't carry over to the next playlist.
	return <PlaylistView key={id} id={id} />;
}

function PlaylistView({ id }: { id: string | undefined }) {
	const playlist = usePlaylist(id);
	const items = usePlaylistItems(id);
	const playContext = usePlayer((s) => s.playContext);
	const playTracks = usePlayer((s) => s.playTracks);
	const [q, setQ] = useBackState("q", "");
	const { sort, desc, setSort, setDesc } = usePlaylistSort(id);
	const [showStats, setShowStats] = useBackState("stats", false);
	const [foldering, setFoldering] = useState(false);
	const shelf = useShelf();
	const togglePin = usePinToggle();
	const songs = useSongListOptions();
	const query = useDebounced(q, 120).trim();
	useStartGone("playlist", id, playlist.error);

	// Until every song has loaded, those that have arrived.
	const all = items.data ?? items.progress.rows;
	const complete = items.data !== undefined;
	const view = useMemo(() => sortItems(all.filter((i) => matchesTrack(i.track, query)), sort, desc), [all, query, sort, desc]);
	const tracks = useMemo(() => view.map((i) => i.track), [view]);
	const positions = useMemo(() => new Map(all.map((item, i) => [item, i + 1])), [all]);
	const totalMs = useMemo(() => all.reduce((n, i) => n + i.track.durationMs, 0), [all]);
	const p = playlist.data;
	// Spotify counts songs it no longer has, which aren't in the list: said beside its count, or the two wouldn't match.
	// Not while the list is a kept copy: what it lacks may only be new.
	const missing = complete && !items.isFetching && !items.isError && all.length < PLAYLIST_MAX ? Math.max(0, (p?.trackCount ?? 0) - all.length) : 0;
	const pinned = p ? shelf.isPinned({ kind: "playlist", id: p.id }) : false;

	// The sidebar shows a pinned or foldered playlist by the name kept here: this one's may have changed in Spotify.
	// Not from the copy that stands in when Spotify couldn't be asked: its name may be the older of the two.
	const current = playlist.isSuccess && !playlist.failureReason && !playlist.isPlaceholderData && !playlist.isFetching ? playlist.data : undefined;
	const { rememberLabels } = shelf;
	useEffect(() => {
		if (current) rememberLabels([current]);
		// eslint-disable-next-line react-hooks/exhaustive-deps -- rememberLabels is rebuilt each render; the account is what matters
	}, [current, shelf.account]);

	// A copy kept on this device still shows offline, but not once Spotify says the playlist is gone.
	const gone = playlist.error instanceof SpotifyError && playlist.error.status === 404;
	if (playlist.isError && (!p || gone)) return <Page title="Playlist"><ErrorState pageHeading error={playlist.error} onRetry={() => void playlist.refetch()} /></Page>;

	// In its own order Spotify plays the playlist itself. Any other order, or a search, plays the songs on screen, so Play
	// waits until they have all arrived.
	const inOrder = sort === "position" && !desc && !query;
	const waits = !inOrder && !complete;
	const playFrom = (start?: Track) => {
		if (!p || !inOrder) return void playTracks(tracks, start);
		// For a song that is in the playlist twice, only its place says which one to go on from. Its place here is Spotify's
		// only while no song is missing.
		const at = start ? tracks.indexOf(start) : -1;
		const again = at > 0 && all.length === p.trackCount && tracks.findIndex((t) => t.uri === start?.uri) < at;
		void playContext(p.uri, { offsetUri: start?.uri, offsetPosition: again ? at : undefined, song: start });
	};

	return (
		<Page title={p?.name ?? "Playlist"}>
			<header className="mb-8 flex flex-col gap-6 sm:@md:flex-row sm:@md:items-end">
				{p ? (
					<TiltCover className="w-fit shrink-0 rounded-xl">
						<Artwork images={p.images} size={224} priority className="size-44 shadow-pop sm:size-56" alt={`Cover of ${p.name}`} />
					</TiltCover>
				) : (
					<Skeleton className="size-44 rounded-xl sm:size-56" />
				)}
				<div className="min-w-0 flex-1">
					<p className="eyebrow">{p?.collaborative ? "Collaborative playlist" : p?.public === false ? "Private playlist" : "Playlist"}</p>
					<h1 tabIndex={-1} data-page-heading className="mt-2 text-3xl font-extrabold tracking-tight text-balance outline-none sm:text-5xl">
						{/* Focus lands here on navigation: until the name arrives, it says what's coming. */}
						{p?.name ?? (
							<>
								<span className="sr-only">Loading playlist</span>
								<Skeleton className="h-10 w-2/3" />
							</>
						)}
					</h1>
					{p?.description ? <p className="mt-3 line-clamp-2 max-w-3xl text-muted [overflow-wrap:anywhere]">{p.description}</p> : null}
					<p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted [overflow-wrap:anywhere]">
						{p ? (
							<>
								<span className="font-semibold text-fg">{p.owner.name}</span>
								<span aria-hidden>·</span>
								<span>{pluralize(p.trackCount ?? all.length, "song")}</span>
								{missing ? (
									<>
										<span aria-hidden>·</span>
										<span>{formatNumber(missing)} unavailable</span>
									</>
								) : null}
							</>
						) : (
							// Not "0 tracks" while the playlist is still on its way.
							<Skeleton className="h-4 w-40" />
						)}
						{complete && all.length ? (
							<>
								<span aria-hidden>·</span>
								<span>{formatListening(totalMs)}</span>
							</>
						) : null}
					</p>
				</div>
			</header>

			<div className="mb-6 flex flex-wrap items-center gap-3">
				<PlayButton size="lg" icon={<Play aria-hidden className="size-5 fill-current" />} onPlay={() => playFrom()} disabled={!p || waits} aria-describedby={waits ? "playlist-wait" : undefined}>
					Play
				</PlayButton>
				<PlayButton size="lg" variant="outline" icon={<Shuffle aria-hidden className="size-5" />} disabled={!p} onPlay={() => p && void playContext(p.uri, { shuffle: true })}>
					Shuffle
				</PlayButton>
				{/* On a phone these wrap under Play and Shuffle, their icons in line with the page's edge. */}
				<div className="flex flex-wrap items-center gap-1 max-sm:-ml-3 max-sm:w-full sm:gap-3">
					<Button variant="ghost" className={SECONDARY} icon={<ChartColumn aria-hidden className="size-4" />} aria-expanded={showStats} aria-controls="playlist-stats" onClick={() => setShowStats(!showStats)}>
						{showStats ? "Hide stats" : "Playlist stats"}
					</Button>
					{p && shelf.account ? (
						<>
							<Button
								variant="ghost"
								className={SECONDARY}
								icon={pinned ? <PinOff aria-hidden className="size-4" /> : <Pin aria-hidden className="size-4" />}
								onClick={() => togglePin({ kind: "playlist", playlist: p })}
							>
								{pinned ? "Unpin" : "Pin"}
							</Button>
							<Button variant="ghost" className={cn(SECONDARY, "max-w-full")} icon={<FolderPlus aria-hidden className="size-4 shrink-0" />} onClick={() => setFoldering(true)}>
								<FolderLabel names={shelf.foldersWith(p.id).map((f) => f.name)} />
							</Button>
						</>
					) : null}
					{p ? (
						<>
							<Button variant="ghost" className={SECONDARY} icon={<ExternalLink aria-hidden className="size-4" />} onClick={() => void openExternal(p.uri)}>
								Open in Spotify
							</Button>
							<ItemMenu item={{ kind: "playlist", id: p.id, name: p.name }} className="max-sm:size-9" />
						</>
					) : null}
				</div>
			</div>
			<AddToFolderDialog playlist={p ?? null} open={foldering} onClose={() => setFoldering(false)} />

			{showStats ? (
				<div id="playlist-stats" className="mb-8 animate-rise">
					{complete && all.length ? <PlaylistStats items={all} /> : complete ? <p className="text-sm text-muted">This playlist has no songs to count.</p> : <SkeletonRows rows={3} />}
				</div>
			) : null}

			<div className="mb-4 flex flex-col gap-3 md:@md:flex-row md:@md:items-center md:@md:justify-between">
				<FilterInput value={q} onChange={setQ} label="Search this playlist" placeholder="Search in playlist" />
				<div className="flex flex-wrap items-center gap-2">
					<Select size="md" label="Sort by" value={sort} onChange={setSort} options={SORTS} className="w-44" />
					<button
						type="button"
						onClick={() => setDesc(!desc)}
						aria-label="Sort descending"
						aria-pressed={desc}
						data-tip="Sort descending"
						data-tip-state={desc ? "on" : "off"}
						className={cn(ROUND_OUTLINE, desc ? "text-fg" : "text-muted")}
					>
						<ArrowDownUp aria-hidden className={cn("size-4 transition-transform", desc && "rotate-180")} />
					</button>
					<SongViewOptions columns={["album", "added", "duration"]} />
				</div>
			</div>

			{items.isError && !complete ? (
				<ErrorState error={items.error} onRetry={() => void items.refetch()} />
			) : !all.length ? (
				items.isPending ? (
					<div>
						<p role="status" className="mb-2 px-2 text-sm text-muted">
							Loading songs…
						</p>
						<TrackListSkeleton rows={8} density={songs.density} showAlbum={songs.album} />
					</div>
				) : (
					<EmptyState icon={<ListMusic />} title="This playlist is empty" />
				)
			) : (
				<>
					{items.isError ? (
						<KeptCopyNotice
							error={items.error}
							onRetry={() => {
								void playlist.refetch();
								void items.refetch();
							}}
						/>
					) : null}
					<div className="mb-2 flex flex-wrap gap-x-2 px-2 text-sm text-muted">
						<p role="status">
							{!complete
								? `Loading songs · ${formatNumber(items.progress.loaded)}${items.progress.total ? ` of ${formatNumber(items.progress.total)}` : ""}`
								: query
									? `${formatNumber(view.length)} of ${pluralize(all.length, "song")} match “${query}”`
									: pluralize(all.length, "song")}
						</p>
						{waits ? <p id="playlist-wait">Play works once they're all here.</p> : null}
					</div>
					{view.length ? (
						<TrackList
							label={`Tracks in ${p?.name ?? "playlist"}`}
							tracks={tracks}
							onPlay={playFrom}
							density={songs.density}
							showAlbum={songs.album}
							showDuration={songs.duration}
							extra={
								songs.added
									? (_, i) => {
											const addedAt = view[i]?.addedAt;
											return addedAt ? formatDate(Date.parse(addedAt)) : "";
										}
									: undefined
							}
							numbering={(i) => (sort === "position" && !desc ? (positions.get(view[i]) ?? i + 1) : i + 1)}
							total={p?.trackCount ?? items.progress.total}
						/>
					) : complete ? (
						<EmptyState title="No matches">Nothing in this playlist matches “{query}”.</EmptyState>
					) : null}
				</>
			)}
		</Page>
	);
}

function PlaylistStats({ items }: { items: PlaylistItem[] }) {
	const tracks = useMemo(() => items.map((i) => i.track), [items]);
	const stats = useMemo(() => trackStats(tracks), [tracks]);
	const eras = useMemo(() => decades(tracks), [tracks]);
	const artists = useMemo(() => {
		const map = new Map<string, { name: string; id: string; count: number }>();
		for (const t of tracks) {
			const a = t.artists[0];
			if (!a) continue;
			const row = map.get(a.name) ?? { name: a.name, id: a.id, count: 0 };
			row.count++;
			map.set(a.name, row);
		}
		return [...map.values()].sort((a, b) => b.count - a.count).slice(0, 8);
	}, [tracks]);
	const added = useMemo(() => {
		const months = new Map<number, number>();
		for (const i of items) {
			if (!i.addedAt) continue;
			const d = new Date(i.addedAt);
			const key = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
			months.set(key, (months.get(key) ?? 0) + 1);
		}
		const keys = [...months.keys()].sort((a, b) => a - b);
		if (keys.length < 2) return [];
		const out: { t: number; v: number }[] = [];
		const end = new Date(keys[keys.length - 1]);
		for (let d = new Date(keys[0]); d <= end; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) out.push({ t: d.getTime(), v: months.get(d.getTime()) ?? 0 });
		return out;
	}, [items]);

	return (
		<div className="grid grid-cols-1 gap-6">
			<div className="grid grid-cols-1 gap-4 xs:grid-cols-2 @3xl:grid-cols-4">
				<StatTile label="Total length" value={formatListening(stats.totalDurationMs)} />
				<StatTile label="Average song length" value={formatDuration(stats.avgDurationMs)} />
				<StatTile {...FIGURE.artists} value={formatNumber(stats.uniqueArtists)} sub={`${formatPercent(stats.diversity)} variety`} />
				<StatTile label="Average release year" value={stats.avgReleaseYear ?? "–"} />
			</div>
			<div className="grid grid-cols-1 gap-6 @2xl:grid-cols-2">
				<ChartFrame title="Most featured artists" table={{ columns: ["Artist", "Songs"], rows: artists.map((a) => [a.name, a.count]) }}>
					<BarList label="Most featured artists" items={artists.map((a) => ({ key: a.name, label: a.name, value: a.count, display: pluralize(a.count, "song"), href: a.id ? `/artist/${a.id}` : undefined }))} />
				</ChartFrame>
				<ChartFrame title="Release decades" table={{ columns: ["Decade", "Songs"], rows: eras.map((d) => [d.label, d.count]) }}>
					{eras.length ? <ColumnChart label="Songs by release decade" formatValue={(v) => pluralize(v, "song")} formatShort={formatNumber} columns={eras.map((d) => ({ key: d.label, label: d.label, value: d.count, tooltip: d.label }))} /> : <p className="text-sm text-muted">No release dates.</p>}
					<div className="mt-6 space-y-4">
						<Meter label="Explicit" value={stats.explicitShare} valueText={formatPercent(stats.explicitShare)} />
						{stats.avgPopularity != null ? <Meter label="Mainstream score" value={stats.avgPopularity / 100} valueText={`${Math.round(stats.avgPopularity)} / 100`} /> : null}
					</div>
				</ChartFrame>
				{added.length ? (
					<ChartFrame className="@2xl:col-span-2" title="Songs added over time" table={{ columns: ["Month", "Songs added"], rows: added.map((a) => [formatDate(a.t, { month: "short", year: "numeric" }), a.v]) }}>
						<AreaChart label="Songs added per month" points={added} formatX={(t) => formatDate(t, { month: "long", year: "numeric" })} formatTick={(t) => formatDate(t, { month: "short", year: "2-digit" })} formatValue={(v) => String(Math.round(v))} height={200} />
					</ChartFrame>
				) : null}
			</div>
			<Badge className="justify-self-start">{items.length === 1 ? "Stats cover the one song" : `Stats cover all ${formatNumber(items.length)} songs`}</Badge>
		</div>
	);
}
