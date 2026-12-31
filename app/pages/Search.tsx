import { Folder, Heart, Library, ListMusic, Search as SearchIcon, X } from "lucide-react";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { ArtistNames } from "../components/media/ArtistNames";
import { Artwork } from "../components/media/Artwork";
import { CardGrid, MediaCard } from "../components/media/Cards";
import { TrackList, TrackListSkeleton } from "../components/media/TrackList";
import { BestMatch } from "../components/search/BestMatch";
import { bestMatch, songKey, type Match } from "../components/search/pickBest";
import { PlaceChip } from "../components/search/PlaceChip";
import { findPlaces, isAway, needsImport } from "../components/search/places";
import { Button } from "../components/ui/Button";
import { EmptyState, ErrorState, Spinner } from "../components/ui/Feedback";
import { Page, PageHeader, Section } from "../components/ui/Layout";
import { useHistoryPhase } from "../components/history/useHistoryPhase";
import { useHistory } from "../history/store";
import { cn } from "../lib/cn";
import { formatNumber } from "../lib/format";
import { useBackState } from "../lib/backState";
import { useArrival, useDebounced } from "../lib/hooks";
import { matchesText, matchesTrack } from "../lib/search";
import { useShelf } from "../library/shelf";
import { usePlayer } from "../player/store";
import { useMyPlaylists, useRecentlyPlayed, useSavedTracks, useSearch, useTopTracks } from "../spotify/queries";
import type { Playlist, Track } from "../spotify/types";

// Optional: the page is whole without it if its code can't be fetched.
const PastSearches = lazy(() => import("../components/search/PastSearches").catch(() => ({ default: () => null })));

const ExportPlaceChip = lazy(() => import("../components/search/ExportPlaceChip").catch(() => ({ default: PlaceChip })));

/** Songs of the library's before "Show all". */
const OWN_SONGS = 5;

export default function Search() {
	// Another search over this one's results (the Search link, "Find on Spotify", Back) starts from its own address, where
	// these results would put theirs back.
	return <SearchView key={useArrival()} />;
}

/** The padding at its sides depends on what it starts with, an icon or a cover. */
const CHIP = "flex h-9 max-w-full items-center gap-2 rounded-full border border-line-strong text-sm font-semibold transition-colors hover:border-fg hover:bg-surface-2";

function SearchView() {
	const [params, setParams] = useSearchParams();
	const address = params.get("q") ?? "";
	const [q, setQ] = useState(address);
	const [includeLiked, setIncludeLiked] = useBackState("liked", false);
	const term = useDebounced(q, 300).trim();
	const inputRef = useRef<HTMLInputElement>(null);
	const playTracks = usePlayer((s) => s.playTracks);
	const playContext = usePlayer((s) => s.playContext);

	useEffect(() => {
		inputRef.current?.focus();
	}, []);
	useEffect(() => {
		// Back, or a link followed while the last letters settle, may have changed the address already: writing here would
		// undo it.
		const { pathname, search } = window.location;
		const own = pathname === "/search" && (new URLSearchParams(search).get("q") ?? "") === address;
		if (own && term !== address) setParams(term ? { q: term } : {}, { replace: true });
	}, [term, address, setParams]);

	const remote = useSearch(term);
	const playlists = useMyPlaylists();
	const short = useTopTracks("short_term");
	const medium = useTopTracks("medium_term");
	const long = useTopTracks("long_term");
	const recent = useRecentlyPlayed();
	const liked = useSavedTracks(includeLiked);
	const sources = [short, medium, long, recent, playlists, liked];
	const unread = sources.find((query) => query.isError && !query.data);

	const pool = useMemo(() => {
		const seen = new Set<string>();
		const pool: Track[] = [];
		for (const t of [...(short.data ?? []), ...(medium.data ?? []), ...(long.data ?? []), ...(recent.data ?? []).map((r) => r.track), ...(liked.data?.items ?? []).map((s) => s.track)]) {
			if (!seen.has(t.id)) {
				seen.add(t.id);
				pool.push(t);
			}
		}
		return pool;
	}, [short.data, medium.data, long.data, recent.data, liked.data]);
	const local = useMemo(() => {
		if (term.length < 2) return { tracks: [] as Track[], playlists: [] as Playlist[] };
		return {
			tracks: pool.filter((t) => matchesTrack(t, term)),
			playlists: (playlists.data ?? []).filter((p) => matchesText(term, p.name, p.description)),
		};
	}, [term, pool, playlists.data]);

	// Until Spotify has answered, its results are those of the search before. Your playlists can take many requests, so
	// they aren't waited for.
	const answered = !remote.isPending && !remote.isPlaceholderData && ![short, medium, long, recent].some((query) => query.isPending);
	const found = useMemo(() => {
		if (term.length < 2) return null;
		const own = { artists: pool.flatMap((t) => t.artists), albums: pool.map((t) => t.album), playlists: playlists.data ?? [], tracks: local.tracks };
		return bestMatch(term, own, answered ? remote.data : undefined);
	}, [term, pool, playlists.data, local.tracks, answered, remote.data]);
	// Once shown, it stays for that search: part of the library arriving late mustn't swap it under a finger.
	const [kept, setKept] = useState<{ term: string; match: Match } | null>(null);
	if (found && kept?.term !== term) setKept({ term, match: found });
	const best = kept?.term === term ? kept.match : found;

	const [allFor, setAllFor] = useBackState("all", "");
	const showAll = allFor === term;
	const ownSongs = showAll ? local.tracks : local.tracks.slice(0, OWN_SONGS);
	const above = new Set([...ownSongs, ...(best?.kind === "song" ? [best.item] : [])].map(songKey));

	const { folders } = useShelf();
	const history = useHistory((s) => s.dataset);
	// Until it has opened, nothing says it's empty.
	const opened = useHistoryPhase().phase === "ready";
	const places = findPlaces(term).filter((place) => !(opened && isAway(place, history)));
	const ownFolders = term.length < 2 ? [] : folders.filter((f) => matchesText(term, f.name));
	const r = remote.data;
	const spotifySongs = (r?.tracks ?? []).filter((t) => !above.has(songKey(t)));
	return (
		<Page title={term ? `Search: ${term}` : "Search"}>
			<PageHeader title="Search" description="Your library and playlists, the whole Spotify catalogue, and Statsify's own pages and settings." />
			<form role="search" onSubmit={(e) => e.preventDefault()} className="mb-8">
				<label className="flex h-14 items-center gap-3 rounded-full border border-line-strong bg-surface-2 px-5 field-focus transition-colors not-focus-within:hover:border-muted">
					<SearchIcon aria-hidden className="size-5 text-muted" />
					<input
						ref={inputRef}
						id="search-page-input"
						type="search"
						// Named here because its label holds the spinner and the button too: "Search Clear search".
						aria-label="Search"
						value={q}
						onChange={(e) => setQ(e.target.value)}
						placeholder="What do you want to find?"
						className="min-w-0 flex-1 bg-transparent text-lg text-ellipsis placeholder:text-subtle focus:outline-none [&::-webkit-search-cancel-button]:hidden"
					/>
					{/* Until the first results come, the rows below say they're loading. */}
					{remote.isFetching && !remote.isPending ? <Spinner label="Searching" /> : null}
					{q ? (
						<button
							type="button"
							aria-label="Clear search"
							data-tip="Clear search"
							onClick={() => {
								setQ("");
								// The button goes with the text. With focus on the page instead, the next search typed would be read as
								// shortcuts.
								inputRef.current?.focus();
							}}
							className="grid size-9 place-items-center rounded-full text-muted transition-colors hover:bg-surface-3 hover:text-fg"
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
								// The chip goes as its results come. On a touch screen, focus in the box would bring the keyboard up over them.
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
							{places.map((place) => {
								const chip = { place, className: cn(CHIP, "px-3.5") };
								const plain = <PlaceChip key={place.to} {...chip} missing={opened && needsImport(place, history)} />;
								return place.needs === "wrapped" || place.needs === "capsule" ? (
									<Suspense key={place.to} fallback={plain}>
										<ExportPlaceChip {...chip} />
									</Suspense>
								) : (
									plain
								);
							})}
						</nav>
					) : null}
					<BestMatch
						match={best}
						waiting={!answered}
						failed={remote.isError}
						images={best?.kind === "artist" ? r?.artists.find((a) => a.id === best.item.id)?.images : undefined}
						then={spotifySongs}
					/>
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
									// A name too long for the row is cut rather than pushing the page sideways.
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
							<>
								<TrackList label="Matching tracks in your library" tracks={ownSongs} onPlay={(t) => void playTracks(local.tracks, t)} />
								{local.tracks.length > OWN_SONGS ? (
									<Button variant="outline" size="sm" className="mt-3" aria-expanded={showAll} onClick={() => setAllFor(showAll ? "" : term)}>
										{showAll ? "Show fewer" : `Show all ${formatNumber(local.tracks.length)}`}
									</Button>
								) : null}
							</>
						) : [short, medium, long, recent, playlists].some((query) => query.isPending) ? (
							// Not "nothing matches" before your library has arrived.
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
								{spotifySongs.length ? (
									<TrackList label="Songs on Spotify" tracks={spotifySongs} onPlay={(t) => void playTracks(spotifySongs, t)} />
								) : r.tracks.length ? (
									<p className="text-sm text-muted">The songs Spotify found are above.</p>
								) : null}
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
