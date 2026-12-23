import { useEffect, useRef } from "react";
import { create } from "zustand";
import { useInterval, usePageVisible } from "../lib/hooks";
import { liveProgress, usePlayer } from "./store";

/**
 * Views that need a tighter playback position (lyrics) ask for faster polling while they are
 * on screen. A count, so overlapping views don't cancel each other.
 */
const useBoost = create<{ count: number }>(() => ({ count: 0 }));

export function usePollingBoost(active: boolean): void {
	useEffect(() => {
		if (!active) return;
		useBoost.setState((s) => ({ count: s.count + 1 }));
		return () => useBoost.setState((s) => ({ count: Math.max(0, s.count - 1) }));
	}, [active]);
}

export function usePollingBoosted(): boolean {
	return useBoost((s) => s.count > 0);
}

/**
 * Polls playback gently: 5 s while visible (3 s while lyrics are playing), 30 s in the background
 * or the tray, and once more right when the song should end, so the next one shows promptly.
 * Mounted once, in the app shell's BackgroundWork, which it re-renders only when playback starts
 * or stops: each poll's new snapshot is read outside React.
 */
export function usePlaybackPolling(): void {
	const visible = usePageVisible();
	const boosted = usePollingBoosted();
	const playing = usePlayer((s) => Boolean(s.state?.isPlaying));
	const started = useRef(false);
	useEffect(() => {
		// The first look as the app starts. On the way into the tray or back, a look now even with a
		// routine one out: that one may have started before a press and be dropped (see refresh).
		if (started.current) void usePlayer.getState().refresh();
		else void usePlayer.getState().poll();
		started.current = true;
	}, [visible]);
	useInterval(() => void usePlayer.getState().poll(), !visible ? 30_000 : boosted && playing ? 3_000 : 5_000);
	useEffect(() => {
		let timer = 0;
		const atSongEnd = () => {
			window.clearTimeout(timer);
			const state = usePlayer.getState().state;
			if (!state?.isPlaying || !state.item) return;
			const remaining = state.item.durationMs - liveProgress(state);
			if (remaining <= 0 || remaining > 60_000) return;
			timer = window.setTimeout(() => void usePlayer.getState().refresh(), remaining + 600);
		};
		atSongEnd();
		const stop = usePlayer.subscribe((s, prev) => {
			if (s.state !== prev.state) atSongEnd();
		});
		return () => {
			stop();
			window.clearTimeout(timer);
		};
	}, []);
}
