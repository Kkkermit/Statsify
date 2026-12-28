import type { PlaybackState } from "../spotify/types";

const AD = { title: "An ad is playing", detail: "Your music carries on after it." };
const PAUSED_AD = { title: "An ad is paused", detail: "Press Play to hear it out. Your music carries on after it." };
const UNKNOWN = { title: "Playing something Spotify doesn't name", detail: "The next song shows up here as it starts." };

/** What to say where the song would show, while Spotify plays something without saying what: "nothing" would be wrong. */
export function unnamed(state: PlaybackState | null): { title: string; detail: string } | null {
	if (!state || state.item) return null;
	if (state.ad) return state.isPlaying ? AD : PAUSED_AD;
	return state.isPlaying ? UNKNOWN : null;
}
