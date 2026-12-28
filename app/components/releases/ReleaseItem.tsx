import { formatReleaseDate } from "../../lib/format";
import { usePlayer } from "../../player/store";
import { kindLabel, type Release } from "../../releases/releases";
import { ArtistNames } from "../media/ArtistNames";
import { CardItem } from "../pageOptions/CardView";
import { Badge } from "../ui/Controls";

/** A new release in a `CardView`: it opens the album, Play plays it, and an artist's name opens the artist. */
export function ReleaseItem({ release, isNew, priority }: { release: Release; isNew: boolean; priority: boolean }) {
	const playContext = usePlayer((s) => s.playContext);
	return (
		<CardItem
			to={`/album/${release.id}`}
			images={release.images}
			title={release.name}
			priority={priority}
			subtitle={release.artists.length ? <ArtistNames artists={release.artists} /> : "Unknown artist"}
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
