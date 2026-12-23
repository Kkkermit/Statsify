import { create } from "zustand";

/** Whether the Queue panel (opened from the player bar) is open. */
export const useQueueView = create<{ open: boolean }>(() => ({ open: false }));

export const openQueue = () => useQueueView.setState({ open: true });
export const closeQueue = () => useQueueView.setState({ open: false });
