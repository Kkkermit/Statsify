/**
 * All that start-up runs of New releases: two minutes in, it loads the releases code, whose daily
 * check starts by itself. Returns the cleanup, for an effect.
 */
export function checkReleasesLater(): () => void {
	const timer = setTimeout(() => void import("./useReleases").catch(() => undefined), 120_000);
	return () => clearTimeout(timer);
}
