import { create } from "zustand";
import { useAuth } from "../spotify/auth";

/** Whether the Queue panel (opened from the player bar) is open. */
export const useQueueView = create<{ open: boolean }>(() => ({ open: false }));

export const openQueue = () => useQueueView.setState({ open: true });
export const closeQueue = () => useQueueView.setState({ open: false });

// The panel shows the queue of the account that opened it.
useAuth.subscribe((state, previous) => {
	if (state.status !== previous.status || state.session !== previous.session) closeQueue();
});
