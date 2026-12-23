import { useEffect, useRef, useState } from "react";
import { toast } from "./notify";

/**
 * Code that nothing needs until it's wanted (a dialog any page can open): loaded the first time
 * it is, then kept, so after that it opens and closes as if it had always been there. `load`
 * should share one load with the idle preload (`once` in routes.ts), so the module is usually
 * here already. Returns the module once it has loaded. If it can't be loaded (offline before it
 * was fetched), `onFailed` runs, and the next time it's wanted it's tried again.
 */
export function useOnDemand<T>(load: () => Promise<T>, wanted: boolean, onFailed: () => void): T | null {
	const [loaded, setLoaded] = useState<{ module: T } | null>(null);
	const failed = useRef(onFailed);
	useEffect(() => {
		failed.current = onFailed;
	});
	useEffect(() => {
		if (!wanted || loaded) return;
		let live = true;
		load().then(
			(module) => {
				if (live) setLoaded({ module });
			},
			() => {
				if (live) failed.current();
			},
		);
		return () => {
			live = false;
		};
	}, [wanted, loaded, load]);
	return loaded?.module ?? null;
}

/** Says that `what` couldn't open because its code couldn't be downloaded, with a way to try again. */
export function couldNotOpen(what: string, retry: () => void): void {
	toast(`Couldn't open ${what}`, {
		tone: "error",
		description: "Part of the app couldn't be downloaded. Check your connection, then try again.",
		action: { label: "Try again", run: retry },
	});
}
