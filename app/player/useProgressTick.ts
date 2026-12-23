import { useEffect, useState } from "react";
import { usePageVisible } from "../lib/hooks";
import type { PlaybackState } from "../spotify/types";
import { liveProgress } from "./store";

/**
 * Re-renders when the second on show turns over (not on a fixed timer, which shows "0:42" up to
 * that timer's period late, or renders twice as often to hide it). Nothing runs while paused or
 * while the window is hidden (in the tray all day): coming back into view re-renders at once.
 */
export function useProgressTick(state: PlaybackState | null): void {
	const [, setTick] = useState(0);
	const visible = usePageVisible();
	useEffect(() => {
		if (!visible || !state?.isPlaying || !state.item) return;
		const duration = state.item.durationMs;
		let timer = 0;
		const next = () => {
			const ms = liveProgress(state);
			if (ms >= duration) return;
			// Just past the next whole second, so that second is the one this render shows.
			timer = window.setTimeout(
				() => {
					setTick((t) => t + 1);
					next();
				},
				1_005 - (ms % 1_000),
			);
		};
		next();
		return () => window.clearTimeout(timer);
	}, [state, visible]);
}
