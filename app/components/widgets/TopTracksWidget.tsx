import { Music2 } from "lucide-react";
import { usePlayer } from "../../player/store";
import { useTopTracks } from "../../spotify/queries";
import { TrackList, TrackListSkeleton } from "../media/TrackList";
import { EmptyState, ErrorState } from "../ui/Feedback";
import { Section } from "../ui/Layout";
import { PERIOD } from "./period";
import type { WidgetProps } from "./registry";

/** Spotify's top tracks for the widget's period (4 weeks unless chosen), 6 or 10 of them. */
export function TopTracksWidget({ widget, options }: WidgetProps) {
	const { range = "short_term", rows = 6 } = options;
	const tracks = useTopTracks(range);
	const playTracks = usePlayer((s) => s.playTracks);
	const topTracks = tracks.data ?? [];
	const title = `Top tracks ${PERIOD[range].title}`;
	return (
		<Section
			id={widget.id}
			title={title}
			description={`Your most-played tracks over ${PERIOD[range].span}`}
			action={{ to: "/top/tracks", label: "See all" }}
		>
			{tracks.isPending ? (
				<TrackListSkeleton rows={rows} showAlbum={false} />
			) : tracks.isError ? (
				<ErrorState error={tracks.error} onRetry={() => void tracks.refetch()} />
			) : !topTracks.length ? (
				<EmptyState icon={<Music2 />} title="Not enough listening yet" className="!py-8">
					Spotify builds your top tracks from a few days of listening. Play some music and check back.
				</EmptyState>
			) : (
				<TrackList
					label={title}
					tracks={topTracks.slice(0, rows)}
					showAlbum={false}
					onPlay={(t) => void playTracks(topTracks, t)}
				/>
			)}
		</Section>
	);
}
