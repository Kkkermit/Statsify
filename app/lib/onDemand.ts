import { useEffect, useEffectEvent, useState } from "react";
import { toast } from "./notify";

/**
 * Loads a module (`once` in routes.ts). `ready` is the module once it's here, so a view can draw it
 * at once: waiting for the promise again would cost it a frame.
 */
export interface LoadOnDemand<T> {
	(): Promise<T>;
	ready?: T;
	/** It's on its way. */
	loading?: boolean;
}

/**
 * The module `load` gives, loaded the first time `wanted` is true and kept from then on: for code
 * nothing needs until then, such as a dialog any page can open. Share `load` with the idle preload
 * (`once` in routes.ts) so it's usually here already. If it can't be loaded (offline before it was
 * fetched), `onFailed` runs, and it's tried again the next time it's wanted.
 */
export function useOnDemand<T>(load: LoadOnDemand<T>, wanted: boolean, onFailed: () => void): T | null {
	const [loaded, setLoaded] = useState<{ module: T } | null>(null);
	const failed = useEffectEvent(onFailed);
	useEffect(() => {
		if (!wanted || loaded) return;
		let live = true;
		load().then(
			(module) => {
				if (live) setLoaded({ module });
			},
			() => {
				if (live) failed();
			},
		);
		return () => {
			live = false;
		};
	}, [wanted, loaded, load]);
	return loaded?.module ?? (wanted ? load.ready : null) ?? null;
}

/** Says that `what` couldn't open because its code couldn't be downloaded, with a way to try again. */
export function couldNotOpen(what: string, retry: () => void): void {
	toast(`Couldn't open ${what}`, {
		tone: "error",
		description: "Part of the app couldn't be downloaded. Check your connection, then try again. If the app was just updated, reload it.",
		action: { label: "Try again", run: retry },
	});
}
