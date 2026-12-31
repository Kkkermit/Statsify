import { ChevronLeft, Disc3, Folder as FolderIcon, FolderPlus, Heart, ListMusic, Mic2, Pencil, Pin, PinOff, Play, Search, Shuffle, Trash2 } from "lucide-react";
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { KeptCopyNotice } from "../components/library/KeptCopyNotice";
import { AddToFolderDialog, FolderNameDialog, PlaylistCardMenu } from "../components/library/PlaylistFolders";
import { CardItem, CardView, CardViewSkeleton } from "../components/pageOptions/CardView";
import { CardViewOptions, SongViewOptions } from "../components/pageOptions/ViewOptions";
import { AlbumFacts } from "../components/media/ArtistNames";
import { TrackList, TrackListSkeleton } from "../components/media/TrackList";
import { Button } from "../components/ui/Button";
import { Segmented } from "../components/ui/Controls";
import { Dialog, DialogActions } from "../components/ui/Dialog";
import { EmptyState, ErrorState } from "../components/ui/Feedback";
import { FilterInput } from "../components/ui/FilterInput";
import { Page, PageHeader } from "../components/ui/Layout";
import { formatDate, formatNumber, pluralize } from "../lib/format";
import { useBackState } from "../lib/backState";
import { useDebounced } from "../lib/hooks";
import { toast } from "../lib/notify";
import { compareNames, matchesText, matchesTrack } from "../lib/search";
import { shuffled } from "../lib/shuffle";
import { useShelf, type Folder, type PlaylistLabel } from "../library/shelf";
import { useCardOptions, useSongListOptions } from "../settings/pageOptions";
import { usePinToggle } from "../library/usePinToggle";
import { usePlayer } from "../player/store";
import { useFollowedArtists, useMe, useMyPlaylists, useSavedAlbums, useSavedTracks } from "../spotify/queries";
import type { Playlist } from "../spotify/types";

type Tab = "playlists" | "liked" | "albums" | "artists";
type Sort = "recent" | "name" | "size";
type Owner = "all" | "mine" | "others";

const TABS: { value: Tab; label: string }[] = [
	{ value: "playlists", label: "Playlists" },
	{ value: "liked", label: "Liked songs" },
	{ value: "albums", label: "Albums" },
	{ value: "artists", label: "Artists" },
];
const isTab = (v: string | null): v is Tab => TABS.some((t) => t.value === v);

export default function Library() {
	const [params, setParams] = useSearchParams();
	// Kept here, since the list starts afresh in each folder: the order carries over, its search doesn't.
	const [sort, setSort] = useBackState<Sort>("sort", "recent");
	const [owner, setOwner] = useBackState<Owner>("owner", "all");
	// An old or hand-typed ?tab= falls back to playlists, so that one tab is always selected.
	const requested = params.get("tab");
	const tab: Tab = isTab(requested) ? requested : "playlists";
	const setTab = (t: Tab) => setParams(t === "playlists" ? {} : { tab: t }, { replace: true });

	// Deleting a folder takes the focused button with it, and the app shell moves no focus when a page changes its own
	// address. A tab pressed here keeps focus.
	const folder = params.get("folder");
	const shown = useRef(folder);
	useEffect(() => {
		if (shown.current === folder) return;
		shown.current = folder;
		if (document.activeElement?.parentElement?.closest("main")) return;
		(
			document.querySelector<HTMLElement>("[data-folder-heading]") ??
			document.querySelector<HTMLElement>("[data-page-heading]")
		)?.focus({ preventScroll: true });
	}, [folder]);

	return (
		<Page title="Library">
			<PageHeader
				title="Library"
				actions={
					// One line on a phone: the choices scroll sideways rather than push the button under them.
					<div className="flex max-w-full min-w-0 items-center gap-2">
						<Segmented label="Library section" value={tab} onChange={setTab} options={TABS} />
						{tab === "liked" ? <SongViewOptions columns={["album", "added", "duration"]} /> : <CardViewOptions page="library" />}
					</div>
				}
			/>
			{/* Keyed by folder: a search in the library mustn't hide what's in a folder opened from it. */}
			{tab === "playlists" ? <Playlists key={folder} sort={sort} onSort={setSort} owner={owner} onOwner={setOwner} /> : tab === "liked" ? <Liked /> : tab === "albums" ? <Albums /> : <Artists />}
		</Page>
	);
}

/** What a folder shows: one from Search needn't be in the library, one deleted in Spotify no longer is. Neither can be shown without its name. */
const inFolder = (folder: Folder, library: Playlist[], labels: Record<string, PlaylistLabel>): Playlist[] => {
	const byId = new Map(library.map((p) => [p.id, p]));
	return folder.playlists.flatMap((id) => {
		const label = labels[id];
		return (
			byId.get(id) ??
			(label
				? {
						id,
						name: label.name,
						description: "",
						images: label.image ? [{ url: label.image, width: null, height: null }] : [],
						owner: { id: "", name: "Not in your library" },
						public: null,
						collaborative: false,
						trackCount: null,
						uri: `spotify:playlist:${id}`,
						snapshotId: null,
					}
				: [])
		);
	});
};

const FolderTiles = memo(function FolderTiles({ folders, library, onNew }: { folders: Folder[]; library: Playlist[]; onNew: () => void }) {
	const shelf = useShelf();
	return (
		<section aria-label="Folders" className="mb-6">
			<ul className="flex flex-wrap gap-2">
				{folders.map((f) => (
					<li key={f.id} className="max-w-full">
						<Link
							to={`/library?folder=${encodeURIComponent(f.id)}`}
							className="flex h-11 items-center gap-2.5 rounded-xl border border-line bg-[var(--card)] px-3.5 text-sm font-semibold transition-colors hover:border-line-strong hover:bg-surface-2"
						>
							<FolderIcon aria-hidden className="size-4 shrink-0 text-accent-text" />
							<span className="max-w-48 truncate">{f.name}</span>
							<span className="text-xs font-medium text-subtle tabular-nums">{inFolder(f, library, shelf.labels).length}</span>
							{shelf.isPinned({ kind: "folder", id: f.id }) ? <Pin aria-label="Pinned" className="size-3.5 shrink-0 text-muted" /> : null}
						</Link>
					</li>
				))}
				<li>
					<button
						type="button"
						onClick={onNew}
						className="flex h-11 items-center gap-2 rounded-xl border border-dashed border-line-strong px-3.5 text-sm font-semibold text-muted transition-colors hover:border-fg hover:text-fg"
					>
						<FolderPlus aria-hidden className="size-4" /> New folder
					</button>
				</li>
			</ul>
		</section>
	);
});

function FolderHeader({ folder, count, onRename, onDelete }: { folder: Folder; count: number; onRename: () => void; onDelete: () => void }) {
	const shelf = useShelf();
	const togglePin = usePinToggle();
	const pinned = shelf.isPinned({ kind: "folder", id: folder.id });
	return (
		<div className="mb-6 flex flex-col gap-3 sm:@md:flex-row sm:@md:items-end sm:@md:justify-between">
			<div className="min-w-0">
				<Link to="/library" className="inline-flex items-center gap-1 text-sm font-semibold text-muted hover:text-fg">
					<ChevronLeft aria-hidden className="size-4" /> All playlists
				</Link>
				<h2 tabIndex={-1} data-folder-heading className="mt-1 flex items-center gap-2 text-2xl font-extrabold tracking-tight outline-none">
					<FolderIcon aria-hidden className="size-6 shrink-0 text-accent-text" />
					<span className="truncate">{folder.name}</span>
				</h2>
				<p className="mt-0.5 text-sm text-muted">
					{pluralize(count, "playlist")}
				</p>
			</div>
			<div className="flex flex-wrap gap-2 sm:@md:shrink-0">
				<Button variant="outline" size="sm" icon={pinned ? <PinOff aria-hidden className="size-4" /> : <Pin aria-hidden className="size-4" />} onClick={() => togglePin({ kind: "folder", folder })}>
					{pinned ? "Unpin" : "Pin to sidebar"}
				</Button>
				<Button variant="ghost" size="sm" icon={<Pencil aria-hidden className="size-4" />} onClick={onRename}>
					Rename
				</Button>
				<Button variant="ghost" size="sm" icon={<Trash2 aria-hidden className="size-4" />} onClick={onDelete}>
					Delete
				</Button>
			</div>
		</div>
	);
}

/** Drawn again only when something about it changes: a key in the filter mustn't redraw a thousand of these. */
const PlaylistCard = memo(function PlaylistCard({
	playlist,
	priority,
	inRow,
	pinned,
	folder,
	onPin,
	onAddToFolder,
	onRemove,
}: {
	playlist: Playlist;
	priority: boolean;
	inRow: boolean;
	pinned: boolean;
	/** The name of the folder it's shown in. */
	folder?: string;
	onPin: (playlist: Playlist) => void;
	onAddToFolder: (playlist: Playlist) => void;
	onRemove: (playlist: Playlist) => void;
}) {
	const playContext = usePlayer((s) => s.playContext);
	return (
		<CardItem
			to={`/playlist/${playlist.id}`}
			images={playlist.images}
			title={playlist.name}
			priority={priority}
			subtitle={`${playlist.trackCount != null ? `${pluralize(playlist.trackCount, "song")} · ` : ""}${playlist.owner.name}`}
			onPlay={() => void playContext(playlist.uri)}
			menu={
				<PlaylistCardMenu
					playlist={playlist}
					pinned={pinned}
					folder={folder}
					onPin={() => onPin(playlist)}
					onAddToFolder={() => onAddToFolder(playlist)}
					onRemove={() => onRemove(playlist)}
					inRow={inRow}
				/>
			}
		/>
	);
});

function Playlists({ sort, onSort, owner, onOwner }: { sort: Sort; onSort: (sort: Sort) => void; owner: Owner; onOwner: (owner: Owner) => void }) {
	const { data, isPending, isError, error, refetch } = useMyPlaylists();
	const { data: me } = useMe();
	const [params] = useSearchParams();
	const shelf = useShelf();
	const togglePin = usePinToggle();
	const folder = shelf.folders.find((f) => f.id === params.get("folder"));
	const folderId = folder?.id;
	const [q, setQ] = useBackState("q", "");
	const [addTo, setAddTo] = useState<Playlist | null>(null);
	/** Apart from `addTo`: the dialog has to close, not vanish, to give focus back to the menu it came from. */
	const [adding, setAdding] = useState(false);
	const [naming, setNaming] = useState<"new" | "rename" | null>(null);
	const [deleting, setDeleting] = useState(false);
	const wanted = useDebounced(q, 150).trim();
	const query = useDeferredValue(wanted);
	const { rememberLabels, setInFolder } = shelf;
	const cards = useCardOptions("library");
	const pinned = useMemo(() => new Set(shelf.pins.filter((p) => p.kind === "playlist").map((p) => p.id)), [shelf.pins]);
	const onPin = useCallback((playlist: Playlist) => togglePin({ kind: "playlist", playlist }), [togglePin]);
	const onRemove = useCallback((playlist: Playlist) => folderId && setInFolder(folderId, playlist, false), [folderId, setInFolder]);
	const onAddToFolder = useCallback((playlist: Playlist) => {
		setAddTo(playlist);
		setAdding(true);
	}, []);
	const onNewFolder = useCallback(() => setNaming("new"), []);

	// The sidebar shows pinned and foldered playlists by the names and pictures kept here.
	useEffect(() => {
		if (data) rememberLabels(data);
	}, [data, rememberLabels]);

	const all = useMemo(() => (folder ? inFolder(folder, data ?? [], shelf.labels) : (data ?? [])), [data, folder, shelf.labels]);
	const list = useMemo(() => {
		let items = [...all];
		if (owner !== "all" && me) items = items.filter((p) => p.owner.id && (owner === "mine") === (p.owner.id === me.id));
		if (query) items = items.filter((p) => matchesText(query, p.name, p.description, p.owner.name));
		if (sort === "name") items.sort((a, b) => compareNames(a.name, b.name));
		else if (sort === "size") items.sort((a, b) => (b.trackCount ?? 0) - (a.trackCount ?? 0));
		return items;
	}, [all, query, sort, owner, me]);

	if (isPending) return <CardViewSkeleton options={cards} />;
	if (isError && !data) return <ErrorState error={error} onRetry={() => void refetch()} />;
	const none = <EmptyState icon={<ListMusic />} title="No playlists yet">Create or follow playlists in Spotify and they'll show up here.</EmptyState>;
	if (!data.length && !shelf.folders.length) return none;

	return (
		<>
			{isError ? <KeptCopyNotice error={error} onRetry={() => void refetch()} /> : null}
			{folder ? (
				<FolderHeader folder={folder} count={all.length} onRename={() => setNaming("rename")} onDelete={() => setDeleting(true)} />
			) : (
				<FolderTiles folders={shelf.folders} library={data} onNew={onNewFolder} />
			)}
			<div className="mb-6 flex flex-col gap-3 lg:@md:flex-row lg:@md:items-center lg:@md:justify-between">
				<FilterInput value={q} onChange={setQ} label="Filter playlists" placeholder={`Search ${pluralize(all.length, "playlist")}${folder ? ` in ${folder.name}` : ""}`} />
				<div className="flex flex-wrap gap-2">
					<Segmented size="sm" label="Owner" value={owner} onChange={onOwner} options={[{ value: "all", label: "All" }, { value: "mine", label: "By you" }, { value: "others", label: "Followed" }]} />
					<Segmented size="sm" label="Sort playlists" value={sort} onChange={onSort} options={[{ value: "recent", label: folder ? "Added" : "Recent" }, { value: "name", label: "A–Z" }, { value: "size", label: "Size" }]} />
				</div>
			</div>
			<p className="sr-only" role="status">
				{pluralize(list.length, "playlist")} shown
			</p>
			{list.length ? (
				<div aria-busy={query !== wanted}>
					<CardView options={cards}>
						{list.map((p, i) => (
							<PlaylistCard
								key={p.id}
								playlist={p}
								priority={i < 8}
								inRow={cards.view === "list"}
								pinned={pinned.has(p.id)}
								folder={folder?.name}
								onPin={onPin}
								onAddToFolder={onAddToFolder}
								onRemove={onRemove}
							/>
						))}
					</CardView>
				</div>
			) : folder && !all.length ? (
				<EmptyState icon={<FolderIcon />} title="This folder is empty">
					Open a playlist's ⋯ menu and choose Add to folder.
				</EmptyState>
			) : !all.length ? (
				none
			) : (
				<EmptyState icon={<Search />} title="No matching playlists">Try a different search or filter.</EmptyState>
			)}
			<AddToFolderDialog playlist={addTo} open={adding} onClose={() => setAdding(false)} />
			<FolderNameDialog open={naming === "new" || (naming === "rename" && Boolean(folder))} folder={naming === "rename" ? folder : undefined} onClose={() => setNaming(null)} />
			{folder ? (
				<Dialog open={deleting} onClose={() => setDeleting(false)} title={`Delete ${folder.name}?`} description="The folder goes; its playlists stay in your library and in Spotify.">
					<DialogActions>
						<Button variant="ghost" onClick={() => setDeleting(false)}>
							Cancel
						</Button>
						<DeleteFolderButton folder={folder} onDone={() => setDeleting(false)} />
					</DialogActions>
				</Dialog>
			) : null}
		</>
	);
}

function DeleteFolderButton({ folder, onDone }: { folder: Folder; onDone: () => void }) {
	const shelf = useShelf();
	const [, setParams] = useSearchParams();
	return (
		<Button
			icon={<Trash2 aria-hidden className="size-4" />}
			onClick={() => {
				shelf.deleteFolder(folder.id);
				onDone();
				setParams({}, { replace: true });
				toast(`Deleted ${folder.name}`, { tone: "success" });
			}}
		>
			Delete folder
		</Button>
	);
}

/** The most songs one request plays (`playTracks`). */
const PLAYED_AT_ONCE = 100;

function Liked() {
	const { data, isPending, isError, error, refetch, progress } = useSavedTracks();
	const playTracks = usePlayer((s) => s.playTracks);
	const [q, setQ] = useBackState("liked-q", "");
	const query = useDebounced(q, 150).trim();
	// Until every song has loaded, those that have arrived.
	const saved = data?.items ?? progress.rows;
	const tracks = useMemo(() => saved.map((s) => s.track), [saved]);
	const filtered = useMemo(() => tracks.filter((t) => matchesTrack(t, query)), [tracks, query]);
	const addedAt = useMemo(() => new Map(saved.map((s) => [s.track.id, s.addedAt])), [saved]);
	const songs = useSongListOptions();
	// Shuffle draws from every song and a search looks through them all, but Play sends the first ones as they are.
	const enough = useMemo(() => tracks.filter((t) => t.uri && !t.isLocal).length >= PLAYED_AT_ONCE, [tracks]);
	const canPlay = Boolean(data) || (!query && enough);

	if (isError && !data) return <ErrorState error={error} onRetry={() => void refetch()} />;
	if (!tracks.length)
		return isPending ? (
			<div>
				<p role="status" className="mb-2 px-2 text-sm text-muted">
					Loading liked songs…
				</p>
				<TrackListSkeleton rows={8} density={songs.density} showAlbum={songs.album} />
			</div>
		) : (
			<EmptyState icon={<Heart />} title="No liked songs">Tap the heart on a song, here or in Spotify, to save it.</EmptyState>
		);
	// Spotify's count: past the most Statsify loads, the list holds only the newest.
	const total = data?.total ?? null;

	return (
		<>
			{isError ? <KeptCopyNotice error={error} onRetry={() => void refetch()} /> : null}
			<div className="mb-6 flex flex-col gap-3 sm:@md:flex-row sm:@md:items-center sm:@md:justify-between">
				{/* Until every song has arrived, the search covers those that have. */}
				<FilterInput value={q} onChange={setQ} label="Filter liked songs" placeholder={data ? `Search ${pluralize(tracks.length, "liked song")}` : "Search liked songs"} />
				<div className="flex flex-wrap gap-2">
					<Button icon={<Play aria-hidden className="size-4 fill-current" />} disabled={!canPlay} aria-describedby={canPlay ? undefined : "liked-wait"} onClick={() => void playTracks(filtered)}>
						Play
					</Button>
					<Button variant="outline" icon={<Shuffle aria-hidden className="size-4" />} disabled={!data} aria-describedby={data ? undefined : "liked-wait"} onClick={() => void playTracks(shuffled(filtered))}>
						Shuffle
					</Button>
				</div>
			</div>
			<div className="mb-2 flex flex-wrap gap-x-2 px-2 text-sm text-muted">
				<p role="status">
					{!data
						? `Loading liked songs · ${formatNumber(progress.loaded)}${progress.total ? ` of ${formatNumber(progress.total)}` : ""}`
						: query
							? `${formatNumber(filtered.length)} of ${pluralize(tracks.length, "song")}`
							: total !== null && total > tracks.length
								? `Your newest ${formatNumber(tracks.length)} of ${formatNumber(total)} songs`
								: pluralize(tracks.length, "song")}
				</p>
				{/* Apart from the status, which would read it out again with every page of songs. */}
				{data ? null : <p id="liked-wait">{canPlay ? "Shuffle works" : "Play and Shuffle work"} once they're all here.</p>}
			</div>
			<TrackList
				label="Liked songs"
				tracks={filtered}
				onPlay={(t) => void playTracks(filtered, t)}
				density={songs.density}
				showAlbum={songs.album}
				showDuration={songs.duration}
				extra={
					songs.added
						? (t) => {
								const at = addedAt.get(t.id);
								return at ? formatDate(Date.parse(at)) : "";
							}
						: undefined
				}
				total={data?.total ?? progress.total}
			/>
		</>
	);
}

function Albums() {
	const { data, isPending, isError, error, refetch } = useSavedAlbums();
	const playContext = usePlayer((s) => s.playContext);
	const cards = useCardOptions("library");
	if (isPending) return <CardViewSkeleton options={cards} />;
	if (!data) return <ErrorState error={error} onRetry={() => void refetch()} />;
	if (!data.length) return <EmptyState icon={<Disc3 />} title="No saved albums">Albums you save in Spotify will appear here.</EmptyState>;
	return (
		<>
			{isError ? <KeptCopyNotice error={error} onRetry={() => void refetch()} /> : null}
			<CardView options={cards}>
				{data.map(({ album }, i) => (
					<CardItem
						key={album.id}
						to={`/album/${album.id}`}
						images={album.images}
						title={album.name}
						priority={i < 8}
						subtitle={<AlbumFacts artists={album.artists} year={album.releaseYear} />}
						onPlay={() => void playContext(album.uri)}
					/>
				))}
			</CardView>
		</>
	);
}

function Artists() {
	const { data, isPending, isError, error, refetch } = useFollowedArtists();
	const playContext = usePlayer((s) => s.playContext);
	const cards = useCardOptions("library");
	if (isPending) return <CardViewSkeleton options={cards} round />;
	if (!data) return <ErrorState error={error} onRetry={() => void refetch()} />;
	if (!data.length) return <EmptyState icon={<Mic2 />} title="Not following any artists">Follow artists in Spotify to see them here.</EmptyState>;
	return (
		<>
			{isError ? <KeptCopyNotice error={error} onRetry={() => void refetch()} /> : null}
			<CardView options={cards}>
				{data.map((a, i) => (
					<CardItem key={a.id} to={`/artist/${a.id}`} images={a.images} title={a.name} round priority={i < 8} subtitle={a.genres[0] ?? "Artist"} onPlay={() => void playContext(a.uri)} />
				))}
			</CardView>
		</>
	);
}
