import type { PointerEvent } from "react";

/**
 * Clears what a chart has picked as the pointer leaves, except for a finger, which "leaves" as it lifts: what was
 * tapped stays until the next tap, or until the chart loses focus.
 */
export const leaveUnlessTouch = (clear: () => void) => (e: PointerEvent) => {
	if (e.pointerType !== "touch") clear();
};
