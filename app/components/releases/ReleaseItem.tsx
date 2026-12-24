import { Fragment } from "react";
import { Link } from "react-router";
import { formatReleaseDate } from "../../lib/format";
import { usePlayer } from "../../player/store";
import { kindLabel, type Release } from "../../releases/releases";
import { CardItem } from "../pageOptions/CardView";
import { Badge } from "../ui/Controls";

/** Links to a release's first two artists, each a target of its own above the card's link. */
function ReleaseArtists({ release }: { release: Release }) {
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

/** A new release in a `CardView`: it opens the album, Play plays it, and an artist's name opens the artist. */
export function ReleaseItem({ release, isNew, priority }: { release: Release; isNew: boolean; priority: boolean }) {
	const playContext = usePlayer((s) => s.playContext);
	return (
		<CardItem
			to={`/album/${release.id}`}
			images={release.images}
			title={release.name}
			priority={priority}
			subtitle={
				<span className="flex min-w-0">
					<ReleaseArtists release={release} />
				</span>
			}
			badge={
				<span className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted">
					{isNew ? <Badge tone="accent">New</Badge> : null}
					<span>{kindLabel(release.kind)}</span>
					<span aria-hidden>·</span>
					<time dateTime={release.date}>{formatReleaseDate(release.date)}</time>
				</span>
			}
			onPlay={() => void playContext(release.uri)}
		/>
	);
}
