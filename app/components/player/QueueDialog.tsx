import { useEffect, useRef } from "react";
import { useLocation } from "react-router";
import { closeQueue, useQueueView } from "../../player/queueView";
import { usePlayer } from "../../player/store";
import { TrackList } from "../media/TrackList";
import { Dialog } from "../ui/Dialog";
import { ErrorState, Spinner } from "../ui/Feedback";
import { TransportControls } from "./PlayerControls";
import { IN_PADDING, PlayingFrom, UpNext } from "./UpNext";

/**
 * The queue, from the player bar: the song playing, where it's from, and what plays next, with
 * the controls to move through it (the player bar is behind the dialog meanwhile).
 */
export function QueueDialog() {
	const open = useQueueView((s) => s.open);
	// The song and where it's from, not the whole state: that's a new object on every poll.
	const item = usePlayer((s) => s.state?.item ?? null);
	const context = usePlayer((s) => s.state?.context ?? null);
	const loaded = usePlayer((s) => s.loaded);
	const failure = usePlayer((s) => s.error);
	const refresh = usePlayer((s) => s.refresh);
	const togglePlay = usePlayer((s) => s.togglePlay);
	// A link in it (an artist, the playlist, a song menu's "Go to album") opens a page behind it, so
	// the queue makes way once the app has moved: every move has a new key, even to the page already
	// open. Closing it on the click instead would take the link away before the router handled it,
	// and the browser would load the whole app again.
	const { key } = useLocation();
	const openedAt = useRef(key);
	useEffect(() => {
		if (open && openedAt.current !== key) closeQueue();
		openedAt.current = key;
	}, [open, key]);

	return (
		<Dialog
			open={open}
			onClose={closeQueue}
			title="Queue"
			// `!`: Dialog sets its own width, and cn() doesn't merge Tailwind classes.
			className="!w-[min(36rem,calc(100vw-2rem))] max-h-[calc(100dvh-2rem)] overflow-y-auto"
		>
			{item ? (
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
						<div className="mt-3">
							<TransportControls shortcuts={false} />
						</div>
					</section>
					<section aria-labelledby="queue-next">
						<h3 id="queue-next" className="eyebrow mb-2">
							Up next
						</h3>
						<UpNext />
					</section>
				</div>
			) : !loaded ? (
				// The first poll hasn't answered yet: "Nothing is playing" would be a guess.
				<div className="grid h-40 place-items-center">
					<Spinner label="Checking your player" />
				</div>
			) : failure ? (
				// Spotify didn't say what's playing: "Nothing is playing" would be a guess too.
				<ErrorState error={failure} onRetry={() => void refresh()} />
			) : (
				<p className="text-sm text-muted">Nothing is playing. Play something, and what comes next shows here.</p>
			)}
		</Dialog>
	);
}
