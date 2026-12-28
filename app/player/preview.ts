/**
 * 30-second previews that leave the main player alone: the track's preview MP3 where Spotify gives
 * one (deprecated in November 2024), otherwise its embed player.
 */
import { create } from "zustand";
import type { Track } from "../spotify/types";

interface PreviewStore {
	track: Track | null;
	startedAt: number;
	open: (track: Track) => void;
	close: () => void;
}

export const usePreview = create<PreviewStore>()((set) => ({
	track: null,
	startedAt: 0,
	open: (track) => set({ track, startedAt: Date.now() }),
	close: () => set({ track: null }),
}));

export function embedUrl(track: Track): string {
	const kind = track.kind === "episode" ? "episode" : "track";
	return `https://open.spotify.com/embed/${kind}/${encodeURIComponent(track.id)}?utm_source=statsify&theme=0`;
}
