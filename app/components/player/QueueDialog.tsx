import { PanelRight } from "lucide-react";
import { useState } from "react";
import { useClosesOnMove } from "../../lib/hooks";
import { closeQueueWindow, moveQueue, useQueueFits, useQueueWindow } from "../../player/queueView";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { DevicesOnDemand } from "./DevicesOnDemand";
import { IssueBanner } from "./IssueBanner";
import { TransportControls } from "./PlayerControls";
import { QueueContents } from "./QueueContents";

/** Has controls of its own, as the player bar is behind it. */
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
			// "!": Dialog sets a width of its own, and cn() doesn't merge classes.
			className="!w-[min(36rem,calc(100vw-2rem))] max-h-[calc(100dvh-2rem)] overflow-y-auto"
		>
			{/* Why a song chosen here doesn't play: the player bar's banner is behind the window. */}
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
