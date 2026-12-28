import { PanelRight } from "lucide-react";
import { useState } from "react";
import { useClosesOnMove } from "../../lib/hooks";
import { closeQueueWindow, moveQueue, useQueueFits, useQueueWindow } from "../../player/queueView";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { DevicesOnDemand } from "./DevicesOnDemand";
import { IssueBanner } from "./PlayerBar";
import { TransportControls } from "./PlayerControls";
import { QueueContents } from "./QueueContents";

/** The queue in a window over the page, with the controls to move through it: the player bar is behind it. */
export function QueueDialog() {
	const open = useQueueWindow((s) => s.open);
	const fits = useQueueFits();
	const [devicesOpen, setDevicesOpen] = useState(false);
	useClosesOnMove(open, closeQueueWindow);

	return (
		<Dialog
			open={open}
			onClose={closeQueueWindow}
			title="Queue"
			// `!`: Dialog sets its own width, and cn() doesn't merge Tailwind classes.
			className="!w-[min(36rem,calc(100vw-2rem))] max-h-[calc(100dvh-2rem)] overflow-y-auto"
		>
			{/* The player bar's, behind the window, says why a song chosen here doesn't play. */}
			<div className="-mt-2 mb-4 empty:hidden">
				<IssueBanner onDevices={() => setDevicesOpen(true)} />
			</div>
			{fits ? (
				<Button variant="outline" size="sm" className="mb-5" icon={<PanelRight aria-hidden className="size-4" />} onClick={() => moveQueue("side")}>
					Show beside the page
				</Button>
			) : null}
			<QueueContents
				controls={
					<div className="mt-3">
						<TransportControls shortcuts={false} />
					</div>
				}
			/>
			<DevicesOnDemand open={devicesOpen} onOpen={() => setDevicesOpen(true)} onClose={() => setDevicesOpen(false)} />
		</Dialog>
	);
}
