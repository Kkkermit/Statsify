import { Folder, Heart, Library, ListMusic, Search as SearchIcon, X } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigationType, useSearchParams } from "react-router";
import { ArtistNames } from "../components/media/ArtistNames";
import { Artwork } from "../components/media/Artwork";
import { CardGrid, MediaCard } from "../components/media/Cards";
import { TrackList, TrackListSkeleton } from "../components/media/TrackList";
import { findPlaces } from "../components/search/places";
import { Button } from "../components/ui/Button";
import { EmptyState, ErrorState, Spinner } from "../components/ui/Feedback";
import { Page, PageHeader, Section } from "../components/ui/Layout";
import { cn } from "../lib/cn";
import { formatNumber } from "../lib/format";
import { useBackState } from "../lib/backState";
import { useDebounced } from "../lib/hooks";
import { matchesText, matchesTrack } from "../lib/search";
import { useShelf } from "../library/shelf";
import { usePlayer } from "../player/store";
import { useMyPlaylists, useRecentlyPlayed, useSavedTracks, useSearch, useTopTracks } from "../spotify/queries";
import type { Playlist, Track } from "../spotify/types";

// An extra: without it (its code couldn't be fetched) the page is still whole.
const PastSearches = lazy(() => import("../components/search/PastSearches").catch(() => ({ default: () => null })));

export default function Search() {
	const { key } = useLocation();
	// What's typed replaces the address it's typed at.
	const typed = useNavigationType() === "REPLACE";
	const [view, setView] = useState(key);
	// Another search over this one's results (the Search link, a song's "Find on Spotify", Back): it
	// starts from its own address, where these results would put theirs back.
	if (!typed && view !== key) setView(key);
	return <SearchView key={view} />;
}

/** Its sides go with what it starts with, an icon or a cover. */
const CHIP = "flex h-9 max-w-full items-center gap-2 rounded-full border border-line-strong text-sm font-semibold transition-colors hover:border-fg hover:bg-surface-2";

function SearchView() {
	const [params, setParams] = useSearchParams();
	const [q, setQ] = useState(params.get("q") ?? "");
	const [includeLiked, setIncludeLiked] = useBackState("liked", false);
	const term = useDebounced(q, 300).trim();
	const inputRef = useRef<HTMLInputElement>(null);
	const playTracks = usePlayer((s) => s.playTracks);
	const playContext = usePlayer((s) => s.playContext);

	useEffect(() => {
		inputRef.current?.focus();
	}, []);
	useEffect(() => {
		// A link followed while the last letters settle has the address already: writing here would undo it.
		if (window.location.pathname === "/search") setParams(term ? { q: term } : {}, { replace: true });
	}, [term, setParams]);

	const remote = useSearch(term);
	const playlists = useMyPlaylists();
	const s1 = useTopTracks("short_term");
	const s2 = useTopTracks("medium_term");
	const s3 = useTopTracks("long_term");
	const recent = useRecentlyPlayed();
	const liked = useSavedTracks(includeLiked);
	const sources = [s1, s2, s3, recent, playlists, liked];
	const unread = sources.find((query) => query.isError);

	const local = useMemo(() => {
		if (term.length < 2) return { tracks: [] as Track[], playlists: [] as Playlist[] };
		const seen = new Set<string>();
		const pool: Track[] = [];
		for (const t of [...(s1.data ?? []), ...(s2.data ?? []), ...(s3.data ?? []), ...(recent.data ?? []).map((r) => r.track), ...(liked.data?.items ?? []).map((s) => s.track)]) {
			if (!seen.has(t.id)) {
				seen.add(t.id);
				pool.push(t);
			}
		}
		return {
			tracks: pool.filter((t) => matchesTrack(t, term)).slice(0, 30),
			playlists: (playlists.data ?? []).filter((p) => matchesText(term, p.name, p.description)),
		};
	}, [term, s1.data, s2.data, s3.data, recent.data, liked.data, playlists.data]);

	const { folders } = useShelf();
	const places = findPlaces(term);
	const ownFolders = term.length < 2 ? [] : folders.filter((f) => matchesText(term, f.name));
	const r = remote.data;
	return (
		<Page title={term ? `Search: ${term}` : "Search"}>
			<PageHeader eyebrow="Find anything" title="Search" description="Your library and playlists, the whole Spotify catalogue, and Statsify's own pages and settings." />
			<form role="search" onSubmit={(e) => e.preventDefault()} className="mb-8">
				<label className="flex h-14 items-center gap-3 rounded-full border border-line-strong bg-surface-2 px-5 transition-colors focus-within:border-fg">
					<SearchIcon aria-hidden className="size-5 text-muted" />
					<input
						ref={inputRef}
						id="search-page-input"
						type="search"
						// Its label would read "Search Clear search", and "Searching" while it does: it holds those too.
						aria-label="Search"
						value={q}
						onChange={(e) => setQ(e.target.value)}
						placeholder="What do you want to find?"
						className="min-w-0 flex-1 bg-transparent text-lg placeholder:text-subtle focus:outline-none [&::-webkit-search-cancel-button]:hidden"
					/>
					{/* Until the first results come, their rows below are what's loading. */}
					{remote.isFetching && !remote.isPending ? <Spinner label="Searching" /> : null}
					{q ? (
						<button
							type="button"
							aria-label="Clear search"
							data-tip="Clear search"
							onClick={() => {
								setQ("");
								// The button goes with the text: without this, focus falls to the page, and the next
								// search typed there would be read as shortcuts (L opens the lyrics, S shuffles).
								inputRef.current?.focus();
							}}
							className="grid size-9 place-items-center rounded-full text-muted hover:bg-surface-3 hover:text-fg"
						>
							<X aria-hidden className="size-5" />
						</button>
					) : null}
				</label>
			</form>

			{term.length < 2 ? (
				<>
					<EmptyState icon={<SearchIcon />} title="Start typing to search">
						Search songs, artists, albums and playlists. Results from your own library show first. Statsify's pages and settings are here too, by name.
					</EmptyState>
					<Suspense>
						<PastSearches
							onPick={(query) => {
								setQ(query);
								// The chip goes as its results come. On a touch screen the box would bring the keyboard up over them.
								const touch = window.matchMedia("(pointer: coarse)").matches;
								(touch ? document.querySelector<HTMLElement>("[data-page-heading]") : inputRef.current)?.focus();
							}}
						/>
					</Suspense>
				</>
			) : (
				<>
					{places.length ? (
						<nav aria-label="Pages and settings" className="mb-8 flex flex-wrap items-center gap-2">
							{places.map(({ to, name, in: part, icon: Icon }) => (
								<Link key={to} to={to} className={cn(CHIP, "px-3.5")}>
									<Icon aria-hidden className="size-4 shrink-0 text-accent-text" />
									<span className="truncate">{name}</span>
									{part ? <span className="font-normal text-muted">{part}</span> : null}
								</Link>
							))}
						</nav>
					) : null}
					<Section
						id="library-results"
						title="In your library"
						description="Top tracks, recent plays, playlists and liked songs"
						action={
							!includeLiked ? (
								<Button size="sm" variant="outline" icon={<Heart aria-hidden className="size-4" />} onClick={() => setIncludeLiked(true)}>
									Include liked songs
								</Button>
							) : liked.isFetching && !liked.data ? (
								<span role="status" className="text-sm text-muted">
									Loading liked songs {liked.progress.total ? `${formatNumber(liked.progress.loaded)}/${formatNumber(liked.progress.total)}` : ""}
								</span>
							) : null
						}
					>
						{local.playlists.length || ownFolders.length ? (
							<ul className="mb-6 flex flex-wrap gap-2">
								{ownFolders.map((f) => (
									<li key={f.id} className="max-w-full min-w-0">
										<Link to={`/library?folder=${encodeURIComponent(f.id)}`} className={cn(CHIP, "px-3.5")}>
											<Folder aria-hidden className="size-4 shrink-0 text-accent-text" />
											<span className="truncate">{f.name}</span>
										</Link>
									</li>
								))}
								{local.playlists.slice(0, 12).map((p) => (
									// A name too long for the row (one long word, even) is cut with an ellipsis
									// rather than pushing the page sideways.
									<li key={p.id} className="max-w-full min-w-0">
										<Link to={`/playlist/${p.id}`} className={cn(CHIP, "pr-4 pl-1")}>
											<Artwork images={p.images} size={28} className="size-7 rounded-full" />
											<span className="truncate">{p.name}</span>
										</Link>
									</li>
								))}
							</ul>
						) : null}
						{local.tracks.length ? (
							<TrackList label="Matching tracks in your library" tracks={local.tracks} onPlay={(t) => void playTracks(local.tracks, t)} />
						) : [s1, s2, s3, recent, playlists].some((query) => query.isPending) ? (
							// Not "nothing matches" before your library has even arrived.
							<TrackListSkeleton rows={3} />
						) : unread ? (
							// Nor when part of it couldn't be read.
							<ErrorState error={unread.error} onRetry={() => sources.forEach((query) => query.isError && void query.refetch())} />
						) : (
							<EmptyState icon={<Library />} title="Nothing in your library matches" className="py-8" />
						)}
					</Section>

					<Section id="spotify-results" title="On Spotify">
						{remote.isPending ? (
							<TrackListSkeleton rows={5} />
						) : remote.isError ? (
							<ErrorState error={remote.error} onRetry={() => void remote.refetch()} />
						) : r && (r.tracks.length || r.artists.length || r.albums.length || r.playlists.length) ? (
							<div className="space-y-10">
								{r.tracks.length ? <TrackList label="Songs on Spotify" tracks={r.tracks} onPlay={(t) => void playTracks(r.tracks, t)} /> : null}
								{r.artists.length ? (
									<div>
										<h3 className="mb-3 text-lg font-bold">Artists</h3>
										<CardGrid dense>
											{r.artists.map((a) => (
												<MediaCard key={a.id} to={`/artist/${a.id}`} images={a.images} title={a.name} subtitle="Artist" round onPlay={() => void playContext(a.uri)} />
											))}
										</CardGrid>
									</div>
								) : null}
								{r.albums.length ? (
									<div>
										<h3 className="mb-3 text-lg font-bold">Albums</h3>
										<CardGrid dense>
											{r.albums.map((a) => (
												<MediaCard key={a.id} to={`/album/${a.id}`} images={a.images} title={a.name} subtitle={<ArtistNames artists={a.artists} />} onPlay={() => void playContext(a.uri)} />
											))}
										</CardGrid>
									</div>
								) : null}
								{r.playlists.length ? (
									<div>
										<h3 className="mb-3 text-lg font-bold">Playlists</h3>
										<CardGrid dense>
											{r.playlists.map((p) => (
												<MediaCard key={p.id} to={`/playlist/${p.id}`} images={p.images} title={p.name} subtitle={p.owner.name} onPlay={() => void playContext(p.uri)} />
											))}
										</CardGrid>
									</div>
								) : null}
							</div>
						) : (
							// It quotes what was typed, which may be one long word.
							<EmptyState icon={<ListMusic />} title={`No results for “${term}”`} className="[overflow-wrap:anywhere]">
								Check the spelling or try fewer words.
							</EmptyState>
						)}
					</Section>
				</>
			)}
		</Page>
	);
}
