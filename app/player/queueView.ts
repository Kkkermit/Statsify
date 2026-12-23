import { create } from "zustand";
import { useAuth } from "../spotify/auth";
import { usePreview } from "./preview";

/** Whether the Queue panel (opened from the player bar) is open. */
export const useQueueView = create<{ open: boolean }>(() => ({ open: false }));

export const openQueue = () => useQueueView.setState({ open: true });
export const closeQueue = () => useQueueView.setState({ open: false });

// The panel shows the queue of the account that opened it.
useAuth.subscribe((state, previous) => {
	if (state.status !== previous.status || state.session !== previous.session) closeQueue();
});

// A preview plays in its dock on the page, which the modal panel would cover (and make inert).
usePreview.subscribe((state, previous) => {
	if (state.track && state.track !== previous.track) closeQueue();
});
