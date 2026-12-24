import { Play } from "lucide-react";
import { Fragment, useRef } from "react";
import { Link } from "react-router";
import { formatReleaseDate } from "../../lib/format";
import { usePlayer } from "../../player/store";
import { kindLabel, type Release } from "../../releases/releases";
import { Artwork } from "../media/Artwork";
import { TILT_LIMITS, usePointerTilt } from "../media/tilt";
import { TiltSurface } from "../media/TiltCover";
import { Badge } from "../ui/Controls";

/** When it came out, as a `<time>`: the day, or the month for a release known only by its month. */
export function ReleaseDate({ release }: { release: Release }) {
	return <time dateTime={release.date}>{formatReleaseDate(release.date)}</time>;
}

/** Links to a release's first two artists, each a target of its own above the card's link. */
export function ArtistLinks({ release }: { release: Release }) {
	const artists = release.artists.filter((a) => a.id).slice(0, 2);
	if (!artists.length) return <span className="truncate">{release.artists[0]?.name ?? "Unknown artist"}</span>;
	return (
		<>
			{artists.map((a, i) => (
				<Fragment key={a.id}>
					{i > 0 ? <span aria-hidden>,&nbsp;</span> : null}
					{/* 24 px high (WCAG 2.5.8), and its ring drawn inside: the line truncates long names. */}
					<Link
						to={`/artist/${a.id}`}
						className="relative z-10 min-w-6 truncate leading-6 hover:text-fg hover:underline focus-visible:outline-offset-[-2px]"
					>
						{a.name}
					</Link>
				</Fragment>
			))}
		</>
	);
}

/**
 * A new release in a grid: the card opens the album, the play button plays it from the start, and
 * the artist's name opens the artist.
 */
export function ReleaseCard({ release, isNew, priority }: { release: Release; isNew?: boolean; priority?: boolean }) {
	const playContext = usePlayer((s) => s.playContext);
	const cardRef = useRef<HTMLDivElement>(null);
	const coverRef = useRef<HTMLDivElement>(null);
	usePointerTilt(cardRef, TILT_LIMITS.gentle, coverRef);
	return (
		// The title link covers the whole card, so the card shows its keyboard focus.
		<div
			ref={cardRef}
			className="group card-interactive relative rounded-2xl p-3 hover:bg-surface-2 has-[[data-card-link]:focus-visible]:bg-surface-2 has-[[data-card-link]:focus-visible]:outline-2 has-[[data-card-link]:focus-visible]:outline-offset-2 has-[[data-card-link]:focus-visible]:outline-accent-text"
		>
			<div ref={coverRef} className="relative">
				<TiltSurface className="rounded-xl">
					<Artwork
						images={release.images}
						size={200}
						priority={priority}
						className="aspect-square w-full rounded-xl shadow-card"
					/>
				</TiltSurface>
				<button
					type="button"
					aria-label={`Play ${release.name}`}
					data-tip="Play"
					onClick={() => void playContext(release.uri)}
					className="absolute right-2 bottom-2 z-10 grid size-12 translate-y-2 place-items-center rounded-full bg-accent text-accent-ink opacity-0 shadow-pop transition-all duration-200 group-hover:translate-y-0 group-hover:opacity-100 hover:scale-105 focus-visible:translate-y-0 focus-visible:opacity-100 [@media(hover:none)]:translate-y-0 [@media(hover:none)]:opacity-100"
				>
					<Play aria-hidden className="size-5 translate-x-px fill-current" />
				</button>
			</div>
			<div className="mt-3 min-w-0 px-1">
				<Link
					to={`/album/${release.id}`}
					data-card-link
					className="block truncate font-semibold text-fg after:absolute after:inset-0 after:rounded-2xl focus-visible:outline-none"
				>
					{release.name}
				</Link>
				<p className="flex min-w-0 text-sm text-muted">
					<ArtistLinks release={release} />
				</p>
				<p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted">
					{isNew ? <Badge tone="accent">New</Badge> : null}
					<span>{kindLabel(release.kind)}</span>
					<span aria-hidden>·</span>
					<ReleaseDate release={release} />
				</p>
			</div>
		</div>
	);
}
