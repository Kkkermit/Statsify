import { create } from "zustand";

/** How many releases are new to the user. Apart from `useReleases.ts`, which sets it, so the badge loads none of that at start-up. */
export const useUnseenReleases = create<{ unseen: number }>(() => ({ unseen: 0 }));
