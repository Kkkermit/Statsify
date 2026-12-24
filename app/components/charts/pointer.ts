import type { PointerEvent } from "react";

/**
 * The pointer has left a chart: drop what it had picked, unless it is a finger. Lifting one "leaves"
 * too, right after the tap, so what was tapped stays until the next tap, or until the chart loses
 * focus. (A tap that turns into scrolling the page is cancelled, and picks nothing.)
 */
export const leaveUnlessTouch = (clear: () => void) => (e: PointerEvent) => {
	if (e.pointerType !== "touch") clear();
};
