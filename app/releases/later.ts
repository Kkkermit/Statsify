/**
 * The only New releases code that runs at start-up: two minutes in, it loads the releases code,
 * whose daily check then starts (`startInBackground`): it waits for an idle moment, and does
 * nothing for an account that has never opened New releases. Returns the cleanup, for an effect.
 */
export function checkReleasesLater(): () => void {
	const timer = setTimeout(() => void import("./useReleases").catch(() => undefined), 120_000);
	return () => clearTimeout(timer);
}
