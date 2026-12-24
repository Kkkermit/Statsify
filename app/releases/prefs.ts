/**
 * The New releases choices (the period shown, albums or singles, checking once a day in the
 * background), kept with the rest of the layout (`layout.releases`) and checked as they're read.
 */
import { useLayout, type ReleasesPrefs } from "../settings/layout";
import { DEFAULT_RELEASES, sanitizeReleases, setReleasesPrefs as save } from "../settings/pageOptions";

export type { ReleasesPrefs };

export const DEFAULT_RELEASES_PREFS: ReleasesPrefs = DEFAULT_RELEASES;

/** The choices, as a hook with a selector: `useReleasesPrefs((p) => p.days)`. */
export function useReleasesPrefs<T>(select: (prefs: ReleasesPrefs) => T): T {
	return useLayout((s) => select(sanitizeReleases(s.releases)));
}

export const getReleasesPrefs = (): ReleasesPrefs => sanitizeReleases(useLayout.getState().releases);

export function setReleasesPrefs(patch: Partial<ReleasesPrefs>): void {
	save(patch);
}
