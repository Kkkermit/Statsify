/** Loads New releases' code two minutes in: its daily check then starts by itself. Returns the cleanup. */
export function checkReleasesAfterStartup(): () => void {
	const timer = setTimeout(() => void import("./useReleases").catch(() => undefined), 120_000);
	return () => clearTimeout(timer);
}
