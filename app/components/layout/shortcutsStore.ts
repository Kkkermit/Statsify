import { create } from "zustand";
import { useAuth } from "../../spotify/auth";

/** Apart from the shell, so the right-click menu can open the list too. */
export const useShortcutsList = create<{ open: boolean }>(() => ({ open: false }));

export const openShortcuts = () => useShortcutsList.setState({ open: true });
export const closeShortcuts = () => useShortcutsList.setState({ open: false });

// The next session doesn't open with the list over it.
useAuth.subscribe((s, prev) => {
	if (s.session !== prev.session) closeShortcuts();
});
