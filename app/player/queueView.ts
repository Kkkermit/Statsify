import { create } from "zustand";
import { useMediaQuery } from "../lib/hooks";
import { useSettings } from "../settings/store";
import { useAuth } from "../spotify/auth";
import { usePreview } from "./preview";

/**
 * Where the queue shows: docked on the right of every page (`queueView: "side"`, open or not in
 * `queueOpen`, kept like the sidebar's state), or in a window over the page. A window too narrow for
 * a page and both sidebars has the queue over the page, whatever the setting.
 */
const DOCKS = "(min-width: 80rem)";

/** Whether the Queue window is open. */
export const useQueueWindow = create<{ open: boolean }>(() => ({ open: false }));

export const openQueueWindow = () => useQueueWindow.setState({ open: true });
export const closeQueueWindow = () => useQueueWindow.setState({ open: false });

/** Whether there's room for the queue beside the page. */
export const useQueueFits = () => useMediaQuery(DOCKS);

/** Whether the Queue button shows and hides the side panel, rather than opening the window. */
export function useQueueDocks(): boolean {
	const side = useSettings((s) => s.queueView === "side");
	return useQueueFits() && side;
}

/** Whether the side panel is on screen. */
export function useQueueBeside(): boolean {
	const open = useSettings((s) => s.queueOpen);
	return useQueueDocks() && open;
}

/** The player bar's Queue button, which focus goes back to from a panel or window that closes. */
export const QUEUE_BUTTON = "queue-button";
export const QUEUE_PANEL = "queue-panel";

/** Hide the side panel. Focus inside it would go with it, to the top of the page. */
export function hideQueuePanel(): void {
	if (document.getElementById(QUEUE_PANEL)?.contains(document.activeElement)) document.getElementById(QUEUE_BUTTON)?.focus();
	useSettings.getState().set("queueOpen", false);
}

/** The Queue button and Q: the side panel shown or hidden, or the window opened. */
export function toggleQueue(): void {
	const { queueView, queueOpen, set } = useSettings.getState();
	if (queueView !== "side" || !window.matchMedia(DOCKS).matches) openQueueWindow();
	else if (queueOpen) hideQueuePanel();
	else set("queueOpen", true);
}

/** Move the queue from the window to the side, or back, from its own header. */
export function moveQueue(to: "side" | "window"): void {
	const { set } = useSettings.getState();
	if (to === "window") {
		// First, so the window gives focus back to the button when it closes, not to the panel that went.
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

// A preview plays in its dock on the page, which the modal window would cover (and make inert).
usePreview.subscribe((state, previous) => {
	if (state.track && state.track !== previous.track) closeQueueWindow();
});
