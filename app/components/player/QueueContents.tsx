import type { ReactNode } from "react";
import { usePlayer } from "../../player/store";
import { unnamed } from "../../player/unnamed";
import { TrackList } from "../media/TrackList";
import { ErrorState, Spinner } from "../ui/Feedback";
import { PlayingFrom } from "./PlayingFrom";
import { IN_PADDING, UpNext } from "./UpNext";

export function QueueContents({ controls }: { controls?: ReactNode }) {
	// Not the whole state, which is a new object on every poll.
	const item = usePlayer((s) => s.state?.item ?? null);
	const context = usePlayer((s) => s.state?.context ?? null);
	const loaded = usePlayer((s) => s.loaded);
	const failure = usePlayer((s) => s.error);
	const mystery = usePlayer((s) => unnamed(s.state));
	const refresh = usePlayer((s) => s.refresh);
	const togglePlay = usePlayer((s) => s.togglePlay);

	if (item)
		return (
			<div className="space-y-6">
				<section aria-labelledby="queue-now">
					<div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
						<h3 id="queue-now" className="eyebrow">
							Now playing
						</h3>
						<PlayingFrom context={context} item={item} />
					</div>
					<div className={IN_PADDING}>
						<TrackList label="Now playing" tracks={[item]} showAlbum={false} onPlay={() => void togglePlay()} />
					</div>
					{controls}
				</section>
				<section aria-labelledby="queue-next">
					<h3 id="queue-next" className="eyebrow mb-2">
						Up next
					</h3>
					<UpNext />
				</section>
			</div>
		);
	// Until the first poll answers, "Nothing is playing" would be a guess.
	if (!loaded)
		return (
			<div className="grid h-40 place-items-center">
				<Spinner label="Checking your player" />
			</div>
		);
	// Spotify didn't say what's playing.
	if (failure) return <ErrorState error={failure} onRetry={() => void refresh()} />;
	return (
		<p className="text-sm text-muted">
			{mystery ? `${mystery.title}. ${mystery.detail}` : "Nothing is playing. Play something, and what comes next shows here."}
		</p>
	);
}
