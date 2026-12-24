import { create } from "zustand";

/**
 * How many releases are new to the user, for the New releases link's badge: kept up to date by
 * the releases code once it has loaded (the page, the widget or the daily check), so nothing is
 * read for it at start-up.
 */
export const useReleasesSummary = create<{ unseen: number }>(() => ({ unseen: 0 }));
