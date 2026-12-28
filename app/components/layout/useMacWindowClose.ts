import { useEffect } from "react";
import { IS_MAC, onWindowCloseRequested, windowControl } from "../../lib/platform";
import { useSettings } from "../../settings/store";
import { leaveWindowFullscreen } from "../../visuals/fullscreen";

/** On its way out of full screen, to be hidden: more requests change nothing. */
let hiding = false;

/**
 * Hides the window instead of closing it, as "Keep running in the menu bar" asks. It leaves full screen first:
 * hidden in its own Space, it would leave that Space behind, empty.
 */
function keepOpen(): boolean {
	if (hiding) return true;
	if (!useSettings.getState().closeToTray) return false;
	hiding = true;
	void leaveWindowFullscreen()
		.then(() => windowControl("hide"))
		.catch(() => undefined)
		.finally(() => {
			hiding = false;
		});
	return true;
}

/**
 * The red traffic light and ⌘W follow "Keep running in the menu bar", as the title bar's Close does on Windows
 * and Linux. When the window does close, the app quits with it. Called in App, for the landing and set-up pages too.
 */
export function useMacWindowClose(): void {
	useEffect(() => {
		if (!IS_MAC) return;
		let disposed = false;
		let stop: (() => void) | undefined;
		void onWindowCloseRequested(keepOpen)
			.then((fn) => {
				if (disposed) fn();
				else stop = fn;
			})
			.catch(() => undefined);
		return () => {
			disposed = true;
			stop?.();
		};
	}, []);
}
