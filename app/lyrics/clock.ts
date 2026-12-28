/**
 * The playback position the lyrics follow, updated every animation frame. Between polls it is
 * worked out, and each poll lands a little off (network jitter). Jumping there would make the words
 * flicker back and forth, so small corrections are eased in; a seek or a skip snaps to its place.
 */
import { useEffect, useRef } from "react";
import { useSongOffset } from "./offsets";
import { usePageVisible } from "../lib/hooks";
import { liveProgress, usePlayer } from "../player/store";
import { useSettings } from "../settings/store";

/** A word lit just as it is heard feels late. */
const LEAD_MS = 80;
/** Further off than this is a seek or a skip, not drift. */
const SNAP_MS = 1_200;
/** How long a small correction takes to ease in. */
const EASE_MS = 400;
/** A frame gap this long means that the page was hidden or busy. */
const STALL_MS = 500;

export interface Clock {
	shown: number;
	at: number;
	key: string | null;
}

export function stepClock(prev: Clock | null, target: number, now: number, playing: boolean, key: string | null): Clock {
	if (!prev || prev.key !== key || !playing) return { shown: target, at: now, key };
	const dt = now - prev.at;
	if (dt <= 0) return prev;
	if (dt > STALL_MS) return { shown: target, at: now, key };
	const predicted = prev.shown + dt;
	const error = target - predicted;
	if (Math.abs(error) > SNAP_MS) return { shown: target, at: now, key };
	const eased = predicted + error * Math.min(1, dt / EASE_MS);
	// Never slower than half speed, so no word goes out again.
	return { shown: Math.max(prev.shown + dt * 0.5, eased), at: now, key };
}

/** Calls `onTick` with the position on every frame while playing and visible, otherwise on every player update. */
export function usePlaybackClock(onTick: (ms: number) => void): void {
	const offset = useSettings((s) => s.lyricsOffsetMs) + useSongOffset().ms;
	const visible = usePageVisible();
	const playing = usePlayer((s) => Boolean(s.state?.isPlaying));
	const tick = useRef(onTick);
	useEffect(() => {
		tick.current = onTick;
	});

	useEffect(() => {
		const loop = playing && visible;
		let clock: Clock | null = null;
		let raf = 0;
		let stopped = false;
		const frame = () => {
			if (stopped) return;
			const state = usePlayer.getState().state;
			const now = Date.now();
			const target = liveProgress(state, now) + offset + (state?.isPlaying ? LEAD_MS : 0);
			clock = stepClock(clock, target, now, Boolean(state?.isPlaying), state?.item ? state.item.id || state.item.uri : null);
			tick.current(clock.shown);
			if (loop) raf = requestAnimationFrame(frame);
		};
		frame();
		const unsubscribe = loop ? null : usePlayer.subscribe((s, prev) => s.state !== prev.state && frame());
		return () => {
			stopped = true;
			cancelAnimationFrame(raf);
			unsubscribe?.();
		};
	}, [playing, visible, offset]);
}
