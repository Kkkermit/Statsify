/**
 * The New releases choices: the period shown, albums or singles, and checking once a day in the
 * background. Their home is the layout store (`layout.releases` in `settings/layout.ts`): until it
 * takes them, they're kept here, for as long as the page is open.
 */
import { create } from "zustand";
import type { KindFilter, Period } from "./releases";

export interface ReleasesPrefs {
	days: Period;
	kinds: KindFilter;
	background: boolean;
}

export const DEFAULT_RELEASES_PREFS: ReleasesPrefs = { days: 30, kinds: "all", background: true };

/** The choices, as a hook with a selector: `useReleasesPrefs((p) => p.days)`. */
export const useReleasesPrefs = create<ReleasesPrefs>(() => ({ ...DEFAULT_RELEASES_PREFS }));

export const getReleasesPrefs = (): ReleasesPrefs => useReleasesPrefs.getState();

export function setReleasesPrefs(patch: Partial<ReleasesPrefs>): void {
	useReleasesPrefs.setState(patch);
}
