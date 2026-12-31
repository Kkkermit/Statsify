import { Music2 } from "lucide-react";
import { usePlayer } from "../../player/store";
import { useTopTracks } from "../../spotify/queries";
import { TrackList, TrackListSkeleton } from "../media/TrackList";
import { EmptyState, ErrorState } from "../ui/Feedback";
import { Section } from "../ui/Layout";
import { PERIOD } from "./period";
import type { WidgetProps } from "./registry";

export function TopTracksWidget({ widget, options }: WidgetProps) {
	const { range = "short_term", rows = 6 } = options;
	const tracks = useTopTracks(range);
	const playTracks = usePlayer((s) => s.playTracks);
	const title = `Top tracks ${PERIOD[range].title}`;
	return (
		<Section
			id={widget.id}
			title={title}
			description={`Your most-played tracks over ${PERIOD[range].span}`}
			action={{ to: `/top/tracks?range=${range}`, label: "See all" }}
		>
			{tracks.isPending ? (
				<TrackListSkeleton rows={rows} showAlbum={false} />
			) : !tracks.data ? (
				<ErrorState error={tracks.error} onRetry={() => void tracks.refetch()} />
			) : !tracks.data.length ? (
				<EmptyState icon={<Music2 />} title="Not enough listening yet" className="!py-8">
					Spotify builds your top tracks from a few days of listening. Play some music and check back.
				</EmptyState>
			) : (
				<TrackList
					label={title}
					tracks={tracks.data.slice(0, rows)}
					showAlbum={false}
					onPlay={(t) => void playTracks(tracks.data, t)}
				/>
			)}
		</Section>
	);
}
