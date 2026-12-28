import { Disc3, ExternalLink, ListPlus, Play } from "lucide-react";
import { Fragment } from "react";
import { Link, useParams } from "react-router";
import { Artwork } from "../components/media/Artwork";
import { TiltCover } from "../components/media/TiltCover";
import { TrackList, TrackListSkeleton } from "../components/media/TrackList";
import { Button } from "../components/ui/Button";
import { EmptyState, ErrorState, Skeleton } from "../components/ui/Feedback";
import { Page } from "../components/ui/Layout";
import { formatListening, formatReleaseDate, pluralize } from "../lib/format";
import { openExternal } from "../lib/platform";
import { usePlayer } from "../player/store";
import { useAlbum } from "../spotify/queries";
import { ItemMenu } from "../components/pageOptions/StartHere";
import { useStartGone } from "../components/pageOptions/useStartGone";
import { SongViewOptions } from "../components/pageOptions/ViewOptions";
import { useSongListOptions } from "../settings/pageOptions";

export default function Album() {
	const { id } = useParams();
	const album = useAlbum(id);
	const playContext = usePlayer((s) => s.playContext);
	const addToQueue = usePlayer((s) => s.addToQueue);
	const songs = useSongListOptions();
	const al = album.data;
	useStartGone("album", id, album.error);
	if (album.isError) return <Page title="Album"><ErrorState pageHeading error={album.error} onRetry={() => void album.refetch()} /></Page>;
	const total = al?.tracks.reduce((n, t) => n + t.durationMs, 0) ?? 0;

	return (
		<Page title={al?.name ?? "Album"}>
			<header className="mb-8 flex flex-col gap-6 sm:flex-row sm:items-end">
				{al ? (
					<TiltCover className="w-fit shrink-0 rounded-xl">
						<Artwork images={al.images} size={224} priority className="size-44 shadow-pop sm:size-56" alt={`Cover of ${al.name}`} />
					</TiltCover>
				) : (
					<Skeleton className="size-44 rounded-xl sm:size-56" />
				)}
				<div className="min-w-0">
					<p className="eyebrow">{al?.albumType === "single" ? "Single" : al?.albumType === "compilation" ? "Compilation" : "Album"}</p>
					<h1 tabIndex={-1} data-page-heading className="mt-2 text-3xl font-extrabold tracking-tight text-balance outline-none sm:text-5xl">
						{/* Focus lands here on navigation: until the name arrives, it says what's coming. */}
						{al?.name ?? (
							<>
								<span className="sr-only">Loading album</span>
								<Skeleton className="h-10 w-2/3" />
							</>
						)}
					</h1>
					{al ? (
						// Laid out like the playlist header: each fact its own item, the dots between them
						// spaced evenly, and the artists one item (a gap would open before each comma).
						<p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted [overflow-wrap:anywhere]">
							{[
								al.artists.length
									? al.artists.map((a, i) => (
											<Fragment key={`${a.id}-${i}`}>
												{i > 0 ? ", " : null}
												{a.id ? (
													<Link to={`/artist/${a.id}`} className="font-semibold text-fg hover:underline">
														{a.name}
													</Link>
												) : (
													<span className="font-semibold text-fg">{a.name}</span>
												)}
											</Fragment>
										))
									: null,
								al.releaseDate ? formatReleaseDate(al.releaseDate) : null,
								`${pluralize(al.tracks.length, "track")}, ${formatListening(total)}`,
								al.label,
							]
								.filter(Boolean)
								.map((fact, i) => (
									<Fragment key={i}>
										{i > 0 ? <span aria-hidden>·</span> : null}
										<span>{fact}</span>
									</Fragment>
								))}
						</p>
					) : null}
				</div>
			</header>
			<div className="mb-6 flex flex-wrap items-center gap-3">
				<Button size="lg" icon={<Play aria-hidden className="size-5 fill-current" />} disabled={!al} onClick={() => al && void playContext(al.uri)}>
					Play
				</Button>
				{al ? (
					<>
						<Button size="lg" variant="ghost" icon={<ExternalLink aria-hidden className="size-4" />} onClick={() => void openExternal(al.uri)}>
							Open in Spotify
						</Button>
						<ItemMenu
							item={{ kind: "album", id: al.id, name: al.name }}
							actions={[{ label: "Add to queue", icon: <ListPlus />, onSelect: () => void addToQueue(al.tracks, al.name), disabled: !al.tracks.length }]}
						/>
						<div className="ml-auto">
							<SongViewOptions columns={["duration"]} />
						</div>
					</>
				) : null}
			</div>
			{album.isPending ? (
				<TrackListSkeleton rows={8} showAlbum={false} density={songs.density} />
			) : !al?.tracks.length ? (
				<EmptyState icon={<Disc3 />} title="No tracks available">
					Spotify didn't return any tracks for this release. It may not be available in your region.
				</EmptyState>
			) : (
				<TrackList
					label={`Tracks on ${al?.name}`}
					tracks={al?.tracks ?? []}
					showAlbum={false}
					density={songs.density}
					showDuration={songs.duration}
					numbering={(i) => al?.tracks[i]?.trackNumber ?? i + 1}
					onPlay={(t) => al && void playContext(al.uri, { offsetUri: t.uri })}
				/>
			)}
		</Page>
	);
}
