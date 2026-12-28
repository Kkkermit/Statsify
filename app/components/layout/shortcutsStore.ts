import { create } from "zustand";
import { useAuth } from "../../spotify/auth";

/** Whether the list of keyboard shortcuts is open: in the app shell, but opened from outside it too (the right-click menu). */
export const useShortcutsList = create<{ open: boolean }>(() => ({ open: false }));

export const openShortcuts = () => useShortcutsList.setState({ open: true });
export const closeShortcuts = () => useShortcutsList.setState({ open: false });

// The shell goes with its session: the next one doesn't open with the list over it.
useAuth.subscribe((s, prev) => {
	if (s.session !== prev.session) closeShortcuts();
});
