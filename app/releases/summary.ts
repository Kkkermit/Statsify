import { create } from "zustand";

/** How many releases are new to the user. Set by the releases code once it has loaded, so start-up reads nothing for it. */
export const useReleasesSummary = create<{ unseen: number }>(() => ({ unseen: 0 }));
