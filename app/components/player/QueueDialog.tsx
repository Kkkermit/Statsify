import { useEffect, useRef } from "react";
import { useLocation } from "react-router";
import { closeQueue, useQueueView } from "../../player/queueView";
import { usePlayer } from "../../player/store";
import { TrackList } from "../media/TrackList";
import { Dialog } from "../ui/Dialog";
import { TransportControls } from "./PlayerControls";
import { PlayingFrom, UpNext } from "./UpNext";

/**
 * The queue, from the player bar: the song playing, where it's from, and what plays next, with
 * the controls to move through it (the player bar is behind the dialog meanwhile).
 */
export function QueueDialog() {
	const open = useQueueView((s) => s.open);
	// The song and where it's from, not the whole state: that's a new object on every poll.
	const item = usePlayer((s) => s.state?.item ?? null);
	const context = usePlayer((s) => s.state?.context ?? null);
	const togglePlay = usePlayer((s) => s.togglePlay);
	// A link in it (an artist, the playlist) opens a page behind it, so the queue makes way: on the
	// click, and on any change of page (a song menu's "Go to album").
	const { pathname, search } = useLocation();
	const at = `${pathname}${search}`;
	const openedAt = useRef(at);
	useEffect(() => {
		if (open && openedAt.current !== at) closeQueue();
		openedAt.current = at;
	}, [open, at]);

	return (
		<Dialog
			open={open}
			onClose={closeQueue}
			title="Queue"
			// `!`: Dialog sets its own width, and cn() doesn't merge Tailwind classes.
			className="!w-[min(36rem,calc(100vw-2rem))] max-h-[calc(100dvh-2rem)] overflow-y-auto"
		>
			{item ? (
				// Notices clicks on the links inside (Enter on a link is a click too), in the capture phase:
				// artist links stop theirs from bubbling. It handles nothing itself.
				<div className="space-y-6" onClickCapture={(e) => (e.target as Element).closest("a[href]") && closeQueue()}>
					<section aria-labelledby="queue-now">
						<div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
							<h3 id="queue-now" className="eyebrow">
								Now playing
							</h3>
							<PlayingFrom context={context} item={item} />
						</div>
						<TrackList label="Now playing" tracks={[item]} showAlbum={false} onPlay={() => void togglePlay()} />
						<div className="mt-3">
							<TransportControls />
						</div>
					</section>
					<section aria-labelledby="queue-next">
						<h3 id="queue-next" className="eyebrow mb-2">
							Up next
						</h3>
						<UpNext />
					</section>
				</div>
			) : (
				<p className="text-sm text-muted">Nothing is playing. Play something, and what comes next shows here.</p>
			)}
		</Dialog>
	);
}
