import { useEffect, useEffectEvent, useState } from "react";
import { toast } from "./notify";

/** Loads a module once (`once` in routes.ts). */
export interface LoadOnDemand<T> {
	(): Promise<T>;
	/** The module once it's here, so a view can draw it at once: awaiting it would cost a frame. */
	ready?: T;
	loading?: boolean;
}

/**
 * The module `load` gives, loaded the first time `wanted` is true and kept from then on: for code
 * nothing needs until then, such as a dialog. If it can't be loaded `onFailed` runs, and it's tried
 * again the next time it's wanted.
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

/** Why code loaded on demand is missing, and what to do about it. */
export const CODE_UNAVAILABLE =
	"Part of the app couldn't be downloaded. Check your connection, then try again. If the app was just updated, reload it.";

/** Says that `what` couldn't open because its code couldn't be downloaded. */
export function couldNotOpen(what: string, retry: () => void): void {
	toast(`Couldn't open ${what}`, {
		tone: "error",
		description: CODE_UNAVAILABLE,
		action: { label: "Try again", run: retry },
	});
}
