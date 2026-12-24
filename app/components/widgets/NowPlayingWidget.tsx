import { useTopTracks } from "../../spotify/queries";
import { NowPlayingCard } from "../player/NowPlayingCard";

/** What's playing, with its controls; with nothing playing, a way to start your top tracks. */
export function NowPlayingWidget() {
	const tracks = useTopTracks("short_term");
	return (
		<div className="@container">
			<NowPlayingCard fallbackTracks={tracks.data} />
		</div>
	);
}
