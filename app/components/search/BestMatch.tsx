import { Play } from "lucide-react";
import { Link } from "react-router";
import { usePlayer } from "../../player/store";
import { usePressed } from "../../player/usePressed";
import type { SpotifyImage, Track } from "../../spotify/types";
import { ArtistNames } from "../media/ArtistNames";
import { Artwork } from "../media/Artwork";
import { TrackList } from "../media/TrackList";
import { PressIcon } from "../player/PressIcon";
import { Skeleton } from "../ui/Feedback";
import type { Match } from "./pickBest";

/**
 * As tall whatever it shows, also while Spotify is still searching: what is below it stays where it is.
 * `failed`: Spotify couldn't be asked. `images`: the artist's, if they came without. `then`: what plays after a song.
 */
export function BestMatch({
	match,
	waiting,
	failed,
	images,
	then,
}: {
	match: Match | null;
	waiting: boolean;
	failed: boolean;
	images?: SpotifyImage[];
	then: Track[];
}) {
	return (
		<section
			aria-labelledby="best-match-heading"
			aria-busy={waiting}
			className="group card relative mb-8 p-4 transition-colors has-[[data-card-link]:focus-visible]:outline-2 has-[[data-card-link]:focus-visible]:outline-offset-2 has-[[data-card-link]:focus-visible]:outline-accent-text has-[[data-card-link]:hover]:border-line-strong"
		>
			<h2 id="best-match-heading" className="eyebrow mb-2">
				Best match
			</h2>
			{match ? (
				<Shown match={match} images={images} then={then} />
			) : waiting ? (
				<div className="flex h-16 items-center gap-4">
					<Skeleton className="size-16 shrink-0 rounded-xl" />
					<div className="min-w-0 flex-1 space-y-2.5">
						<Skeleton className="h-4 w-2/5 max-w-60" />
						<Skeleton className="h-3 w-1/5 max-w-28" />
					</div>
				</div>
			) : (
				<p className="flex h-16 items-center text-sm text-muted">
					{failed ? "Spotify's results didn't load." : "No music goes by that name."}
				</p>
			)}
		</section>
	);
}

function Shown({ match, images, then }: { match: Match; images?: SpotifyImage[]; then: Track[] }) {
	const playTracks = usePlayer((s) => s.playTracks);
	const playContext = usePlayer((s) => s.playContext);
	const [pressed, press] = usePressed();
	if (match.kind === "song")
		return (
			<div className="-mx-2">
				<TrackList label="Best match" tracks={[match.item]} onPlay={(t) => void playTracks([t, ...then])} />
			</div>
		);
	const { kind, item } = match;
	return (
		<div className="flex h-16 items-center gap-4">
			<Artwork images={images ?? item.images} size={64} round={kind === "artist"} priority className="size-16" />
			<div className="min-w-0 flex-1">
				<Link
					to={`/${kind}/${item.id}`}
					data-card-link
					className="block truncate text-lg font-bold after:absolute after:inset-0 after:rounded-[inherit] focus-visible:outline-none"
				>
					{item.name}
				</Link>
				{kind === "album" ? (
					<p className="flex text-sm text-muted">
						<span className="shrink-0 whitespace-pre">Album · </span>
						{/* Padded for links 24 px high, which it would cut off. */}
						<span className="-my-0.5 min-w-0 truncate py-0.5">
							<ArtistNames artists={match.item.artists} />
						</span>
					</p>
				) : (
					<p className="truncate text-sm text-muted">
						{kind === "artist" ? "Artist" : `Playlist · ${match.item.owner.name}`}
					</p>
				)}
			</div>
			<button
				type="button"
				aria-label={`Play ${item.name}`}
				data-tip="Play"
				aria-busy={pressed !== null || undefined}
				onClick={() => press("", () => void playContext(item.uri))}
				className="relative z-10 grid size-12 shrink-0 place-items-center rounded-full bg-accent text-accent-ink transition-transform hover:scale-105"
			>
				<PressIcon working={pressed !== null}>
					<Play aria-hidden className="size-5 translate-x-px fill-current" />
				</PressIcon>
			</button>
		</div>
	);
}
