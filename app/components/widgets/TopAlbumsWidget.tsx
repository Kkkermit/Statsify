import { Disc3 } from "lucide-react";
import { useMemo } from "react";
import { topAlbumsFromTracks } from "../../analytics/topLists";
import { useTopTracks } from "../../spotify/queries";
import { ArtistNames } from "../media/ArtistNames";
import { EmptyState, ErrorState, SkeletonRows } from "../ui/Feedback";
import { Section } from "../ui/Layout";
import { AlbumRow } from "./AlbumRow";
import { PERIOD } from "./period";
import type { WidgetProps } from "./registry";

/** Spotify has no top albums list: these are ranked from the top tracks, those with more and higher-ranked ones first. */
export function TopAlbumsWidget({ widget, options }: WidgetProps) {
	const { range = "short_term", rows = 6 } = options;
	const tracks = useTopTracks(range);
	const albums = useMemo(() => (tracks.data ? topAlbumsFromTracks(tracks.data) : []), [tracks.data]);
	return (
		<Section
			id={widget.id}
			title="Top albums"
			description={`Ranked from your top tracks over ${PERIOD[range].span}`}
			action={{ to: `/top/albums?range=${range}`, label: "See all" }}
		>
			{tracks.isPending ? (
				<div className="card p-2">
					<SkeletonRows rows={rows} />
				</div>
			) : tracks.isError ? (
				<ErrorState error={tracks.error} onRetry={() => void tracks.refetch()} />
			) : !albums.length ? (
				<EmptyState icon={<Disc3 />} title="No top albums yet" className="card !py-8">
					Albums are ranked from your top tracks. Listen a bit more, or pick a longer period from the widget's options.
				</EmptyState>
			) : (
				<ol aria-label="Top albums" className="card grid grid-cols-1 gap-1 p-2">
					{albums.slice(0, rows).map((a, i) => (
						<AlbumRow
							key={a.id || a.name}
							album={a}
							rank={i + 1}
							facts={[
								a.artists.length > 0 && <ArtistNames key="artists" artists={a.artists} />,
								a.releaseYear,
								a.tracks === 1 ? "1 top track" : `${a.tracks} top tracks`,
							]}
						/>
					))}
				</ol>
			)}
		</Section>
	);
}
