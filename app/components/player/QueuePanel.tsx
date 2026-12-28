import { PictureInPicture2, X } from "lucide-react";
import { hideQueuePanel, moveQueue } from "../../player/queueView";
import { IconButton } from "../ui/Button";
import { QueueContents } from "./QueueContents";

/** What AppShell puts in its place on the right of the page. The player bar has the controls. */
export function QueuePanel() {
	return (
		<>
			<div className="flex h-16 shrink-0 items-center gap-1 border-b border-line pr-3 pl-5 short:h-12">
				<h2 className="min-w-0 flex-1 truncate text-lg font-bold">Queue</h2>
				<IconButton label="Show the queue in a window" size="sm" onClick={() => moveQueue("window")}>
					<PictureInPicture2 aria-hidden className="size-4" />
				</IconButton>
				<IconButton label="Close queue" size="sm" onClick={hideQueuePanel}>
					<X aria-hidden className="size-4" />
				</IconButton>
			</div>
			{/* `relative` cuts off the rows' screen reader text with them, or it would make the app taller than the window. */}
			<div className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5">
				<QueueContents />
			</div>
		</>
	);
}
