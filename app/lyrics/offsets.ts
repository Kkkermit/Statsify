/**
 * Lyrics timing per song, on top of the default for all songs in Settings: LRCLIB's timings are made
 * by different people from different releases, so one song can run early while the next is fine.
 */
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { anyVersion, appStorage, followOtherTabs } from "../lib/storage";
import { asRecord, isNumber } from "../lib/validate";
import { usePlayer } from "../player/store";
import { LYRICS_OFFSET_LIMIT_MS } from "../settings/store";
import type { Track } from "../spotify/types";

/** The least recently changed go first. */
const MAX_SONGS = 500;

interface Store {
		/** By `offsetKey`; positive shows the lyrics sooner. */
	byTrack: Record<string, { ms: number; at: number }>;
	set: (key: string, ms: number) => void;
}

const clampOffset = (ms: number) => Math.max(-LYRICS_OFFSET_LIMIT_MS, Math.min(LYRICS_OFFSET_LIMIT_MS, Math.round(ms / 100) * 100));

/** Files on the user's device have no id. */
export const offsetKey = (track: Pick<Track, "id" | "uri"> | null | undefined): string | null => (track ? track.id || track.uri || null : null);

export const useLyricsOffsets = create<Store>()(
	persist(
		(set) => ({
			byTrack: {},
			set: (key, ms) =>
				set((s) => {
					const byTrack = { ...s.byTrack };
					const value = clampOffset(ms);
					if (value === 0) delete byTrack[key];
					else byTrack[key] = { ms: value, at: Date.now() };
					const keys = Object.keys(byTrack);
					if (keys.length > MAX_SONGS) keys.sort((a, b) => byTrack[a].at - byTrack[b].at).slice(0, keys.length - MAX_SONGS).forEach((k) => delete byTrack[k]);
					return { byTrack };
				}),
		}),
		{
			name: "ss.lyrics-offsets",
			version: 1,
			migrate: anyVersion,
			storage: createJSONStorage(() => appStorage),
			partialize: (s) => ({ byTrack: s.byTrack }),
			// Storage can hold anything.
			merge: (persisted, current) => {
				const byTrack: Store["byTrack"] = {};
				const saved = asRecord(asRecord(persisted)?.byTrack) ?? {};
				for (const [key, raw] of Object.entries(saved).slice(0, MAX_SONGS)) {
					const { ms, at } = asRecord(raw) ?? {};
					// Assigned, "__proto__" would replace the object's prototype rather than add a song.
					if (key.length > 200 || key === "__proto__" || !isNumber(ms) || clampOffset(ms) === 0) continue;
					byTrack[key] = { ms: clampOffset(ms), at: isNumber(at) ? at : 0 };
				}
				return { ...current, byTrack };
			},
		},
	),
);
followOtherTabs(useLyricsOffsets);

/** The playing song's own timing. */
export function useSongOffset(): { ms: number; set: (ms: number) => void } {
	const key = usePlayer((s) => offsetKey(s.state?.item));
	const ms = useLyricsOffsets((s) => (key ? (s.byTrack[key]?.ms ?? 0) : 0));
	const save = useLyricsOffsets((s) => s.set);
	return { ms, set: (next) => key && save(key, next) };
}
