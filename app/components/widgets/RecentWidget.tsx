import { Clock3 } from "lucide-react";
import { formatRelative } from "../../lib/format";
import { useNow } from "../../lib/hooks";
import { usePlayer } from "../../player/store";
import { useRecentlyPlayed } from "../../spotify/queries";
import { TrackList, TrackListSkeleton } from "../media/TrackList";
import { EmptyState, ErrorState } from "../ui/Feedback";
import { Section } from "../ui/Layout";
import type { WidgetProps } from "./registry";

/** The latest plays on any device, 6 or 10 of them. */
export function RecentWidget({ widget, options }: WidgetProps) {
	const { rows = 6 } = options;
	const recent = useRecentlyPlayed();
	const playTracks = usePlayer((s) => s.playTracks);
	const plays = recent.data ?? [];
	const now = useNow(60_000);
	return (
		<Section
			id={widget.id}
			title="Recently played"
			description="Your latest plays on any device"
			action={{ to: "/recent", label: "See all" }}
		>
			{recent.isPending ? (
				<TrackListSkeleton rows={rows} showAlbum={false} />
			) : recent.isError ? (
				<ErrorState error={recent.error} onRetry={() => void recent.refetch()} />
			) : !plays.length ? (
				<EmptyState icon={<Clock3 />} title="No plays yet" className="!py-8">
					Your latest plays on any device appear here.
				</EmptyState>
			) : (
				<TrackList
					label="Recently played"
					tracks={plays.slice(0, rows).map((p) => p.track)}
					showAlbum={false}
					onPlay={(t) =>
						void playTracks(
							plays.map((p) => p.track),
							t,
						)
					}
					extra={(_, i) => formatRelative(Date.parse(plays[i].playedAt), now)}
				/>
			)}
		</Section>
	);
}
