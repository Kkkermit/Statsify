import { useState } from "react";
import { usePlayer, type Starting } from "./store";

/**
 * For controls that play something: `press` runs a control's action, and `pressed` is that control's `key`
 * until Spotify says which song it started, or a newer press takes its place. Null when the song is shown at once.
 */
export function usePressed(): [pressed: string | null, press: (key: string, play: () => void) => void] {
	const [last, setLast] = useState<{ key: string; starting: Starting } | null>(null);
	const working = usePlayer((s) => last !== null && s.starting === last.starting && !last.starting.song);
	const press = (key: string, play: () => void) => {
		const before = usePlayer.getState().starting;
		play();
		const { starting } = usePlayer.getState();
		setLast(starting && starting !== before ? { key, starting } : null);
	};
	return [working ? (last?.key ?? null) : null, press];
}
