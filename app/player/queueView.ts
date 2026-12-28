import { create } from "zustand";
import { useMediaQuery } from "../lib/hooks";
import { useSettings } from "../settings/store";
import { useAuth } from "../spotify/auth";
import { usePreview } from "./preview";

/** Room for a page and both sidebars. Narrower, the queue shows in its window whatever the setting. */
const DOCKS = "(min-width: 80rem)";

export const useQueueWindow = create<{ open: boolean }>(() => ({ open: false }));

export const openQueueWindow = () => useQueueWindow.setState({ open: true });
export const closeQueueWindow = () => useQueueWindow.setState({ open: false });

export const useQueueFits = () => useMediaQuery(DOCKS);

export function useQueueDocks(): boolean {
	const side = useSettings((s) => s.queueView === "side");
	return useQueueFits() && side;
}

export function useQueueBeside(): boolean {
	const open = useSettings((s) => s.queueOpen);
	return useQueueDocks() && open;
}

/** Takes the focus back from a panel or window that closes. */
export const QUEUE_BUTTON = "queue-button";
export const QUEUE_PANEL = "queue-panel";

export const hideQueuePanel = () => useSettings.getState().set("queueOpen", false);

/** The Queue button and Q. */
export function toggleQueue(): void {
	const { queueView, queueOpen, set } = useSettings.getState();
	if (queueView !== "side" || !window.matchMedia(DOCKS).matches) openQueueWindow();
	else if (queueOpen) hideQueuePanel();
	else set("queueOpen", true);
}

export function moveQueue(to: "side" | "window"): void {
	const { set } = useSettings.getState();
	if (to === "window") {
		hideQueuePanel();
		openQueueWindow();
	} else {
		closeQueueWindow();
		set("queueOpen", true);
	}
	set("queueView", to);
}

// The window shows the queue of the account that opened it.
useAuth.subscribe((state, previous) => {
	if (state.status !== previous.status || state.session !== previous.session) closeQueueWindow();
});

// It plays on the page, which the modal window would cover and make inert.
usePreview.subscribe((state, previous) => {
	if (state.track && state.track !== previous.track) closeQueueWindow();
});
