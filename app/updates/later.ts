import { IS_DESKTOP } from "../lib/env";

/**
 * All that start-up runs of updates: ten seconds in, it loads the code that looks for a new version.
 * Returns the cleanup, for an effect.
 */
export function checkForUpdatesLater(open: () => void): () => void {
	if (!IS_DESKTOP) return () => undefined;
	let stop: (() => void) | null = null;
	let ended = false;
	const timer = setTimeout(() => {
		import("./updates").then(
			({ keepChecking }) => {
				if (!ended) stop = keepChecking(open);
			},
			() => undefined,
		);
	}, 10_000);
	return () => {
		ended = true;
		clearTimeout(timer);
		stop?.();
	};
}
