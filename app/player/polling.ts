import { useEffect, useRef } from "react";
import { create } from "zustand";
import { useInterval, usePageVisible } from "../lib/hooks";
import { liveProgress, usePlayer } from "./store";

/** How many views on screen need a tighter position (lyrics). */
const useBoost = create<{ count: number }>(() => ({ count: 0 }));

export function usePollingBoost(active: boolean): void {
	useEffect(() => {
		if (!active) return;
		useBoost.setState((s) => ({ count: s.count + 1 }));
		return () => useBoost.setState((s) => ({ count: Math.max(0, s.count - 1) }));
	}, [active]);
}

const usePollingBoosted = () => useBoost((s) => s.count > 0);

/**
 * Asks Spotify what plays, and once more when the song should end, so the next one shows promptly.
 * Mounted once, in the app shell's BackgroundWork.
 */
export function usePlaybackPolling(): void {
	const visible = usePageVisible();
	const boosted = usePollingBoosted();
	const playing = usePlayer((s) => Boolean(s.state?.isPlaying));
	const started = useRef(false);
	useEffect(() => {
		// Into the tray or back, even with a routine look out: that one may predate a press and be dropped.
		if (started.current) void usePlayer.getState().refresh();
		else void usePlayer.getState().poll();
		started.current = true;
	}, [visible]);
	useEffect(() => {
		const again = () => void usePlayer.getState().refresh();
		window.addEventListener("online", again);
		return () => window.removeEventListener("online", again);
	}, []);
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
