/**
 * Picks songs up where they stopped: one that stopped part-way jumps back there the next time it
 * starts, and Play with nothing loaded continues the last song. Songs only: Spotify resumes podcasts
 * itself.
 */
import { useEffect } from "react";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { formatDuration } from "../lib/format";
import { anyVersion, appStorage, followOtherTabs } from "../lib/storage";
import { toast } from "../lib/notify";
import { useSettings } from "../settings/store";
import { useAuth } from "../spotify/auth";
import type { PlaybackState } from "../spotify/types";
import type { PlayRequest } from "../spotify/endpoints";
import { canControl, liveProgress, setResumeFallback, songAwaited, usePlayer } from "./store";

/** A stop this near either end doesn't count. */
const EDGE_MS = 20_000;
const KEEP_MS = 14 * 86_400_000;
const MAX_SONGS = 200;
/** Having played less than this, a song is starting from the top. */
const FRESH_START_MS = 10_000;

interface LastPlayback {
	uri: string;
	contextUri: string | null;
	positionMs: number;
	durationMs: number;
	name: string;
	at: number;
}

interface ResumeStore {
	/** Where unfinished songs stopped, by link. */
	songs: Record<string, { ms: number; at: number }>;
	last: LastPlayback | null;
	remember: (uri: string, ms: number, durationMs: number) => void;
	forget: (uri: string) => void;
	setLast: (last: LastPlayback | null) => void;
	clear: () => void;
}

const isSong = (uri: string | null | undefined): uri is string => typeof uri === "string" && /^spotify:track:[A-Za-z0-9]+$/.test(uri);
const unfinished = (ms: number, durationMs: number) => durationMs > 2 * EDGE_MS && ms >= EDGE_MS && ms <= durationMs - EDGE_MS;

export const useResume = create<ResumeStore>()(
	persist(
		(set) => ({
			songs: {},
			last: null,
			remember: (uri, ms, durationMs) =>
				set((s) => {
					if (!isSong(uri)) return s;
					const songs = { ...s.songs };
					if (!unfinished(ms, durationMs)) delete songs[uri];
					else songs[uri] = { ms: Math.round(ms), at: Date.now() };
					const keys = Object.keys(songs);
					if (keys.length > MAX_SONGS) {
						keys.sort((a, b) => songs[a].at - songs[b].at)
							.slice(0, keys.length - MAX_SONGS)
							.forEach((k) => delete songs[k]);
					}
					return { songs };
				}),
			forget: (uri) =>
				set((s) => {
					if (!(uri in s.songs)) return s;
					const songs = { ...s.songs };
					delete songs[uri];
					return { songs };
				}),
			setLast: (last) => set({ last }),
			clear: () => set({ songs: {}, last: null }),
		}),
		{
			name: "ss.resume",
			migrate: anyVersion,
			storage: createJSONStorage(() => appStorage),
			partialize: ({ songs, last }) => ({ songs, last }),
			merge: (persisted, current) => {
				const p = (persisted ?? {}) as Partial<ResumeStore>;
				const now = Date.now();
				const songs: ResumeStore["songs"] = {};
				if (p.songs && typeof p.songs === "object") {
					for (const [uri, v] of Object.entries(p.songs)) {
						if (isSong(uri) && v && typeof v.ms === "number" && typeof v.at === "number" && now - v.at < KEEP_MS) songs[uri] = { ms: v.ms, at: v.at };
					}
				}
				const l = p.last;
				const last =
					l && isSong(l.uri) && typeof l.positionMs === "number" && typeof l.durationMs === "number" && now - l.at < KEEP_MS
						? { uri: l.uri, contextUri: typeof l.contextUri === "string" ? l.contextUri : null, positionMs: l.positionMs, durationMs: l.durationMs, name: String(l.name ?? ""), at: l.at }
						: null;
				return { ...current, songs, last };
			},
		},
	),
);
followOtherTabs(useResume);

/**
 * This is listening history, and not kept per account. The demo's songs go too: Spotify has none of
 * them to play.
 */
useAuth.subscribe((s, prev) => {
	if (s.status === prev.status && s.session === prev.session) return;
	// Another tab can sign in as someone else without the status changing here.
	if (s.session !== prev.session || s.status === "signed-out" || s.status === "demo" || prev.status === "demo") useResume.getState().clear();
});

/** Where a song stopped, from the last snapshot of it and the first one of what came after. */
export function stoppedAt(prev: PlaybackState, next: PlaybackState | null): number {
	const duration = prev.item?.durationMs ?? 0;
	if (!prev.isPlaying) return prev.progressMs;
	// `fetchedAt` is to come for a song shown before Spotify starts it.
	const at = Math.min(next?.fetchedAt ?? Number.POSITIVE_INFINITY, Date.now());
	const switchedAt = next?.item && next.isPlaying ? at - next.progressMs : at;
	const ms = prev.progressMs + Math.max(0, switchedAt - prev.fetchedAt);
	return Math.min(duration || Number.POSITIVE_INFINITY, Math.max(prev.progressMs, ms));
}

/** Continues the last song, when Spotify has nothing loaded. */
export function resumeRequest(last: LastPlayback): Pick<PlayRequest, "contextUri" | "uris" | "offset" | "positionMs"> {
	const positionMs = unfinished(last.positionMs, last.durationMs) ? Math.round(last.positionMs) : 0;
	// Spotify takes no starting song for an artist: play the song on its own then.
	if (last.contextUri && /^spotify:(playlist|album):/.test(last.contextUri)) return { contextUri: last.contextUri, offset: { uri: last.uri }, positionMs };
	return { uris: [last.uri], offset: { uri: last.uri }, positionMs };
}

/** Play with nothing loaded, or with that same song loaded back at its very start. */
setResumeFallback((state) => {
	if (!useSettings.getState().resumeSongs) return null;
	const last = useResume.getState().last;
	if (!last) return null;
	if (state?.ad) return null;
	if (!state?.item) return resumeRequest(last);
	if (state.item.uri === last.uri && state.progressMs < 3_000 && unfinished(last.positionMs, last.durationMs)) return resumeRequest({ ...last, contextUri: state.context?.uri ?? last.contextUri });
	return null;
});

/** Returns a stop function. */
export function watchPlayback(): () => void {
	let lastSaved = 0;
	/** A song shown at the press that starts it, which Spotify may not have started yet, or may refuse to. */
	let awaited: string | null = null;
	return usePlayer.subscribe((state, prevState) => {
		const next = state.state;
		const prev = prevState.state;
		if (next === prev) return;
		const r = useResume.getState();
		const enabled = useSettings.getState().resumeSongs;
		const prevUri = prev?.item?.uri ?? null;
		const nextUri = next?.item?.uri ?? null;

		if (prev?.item && isSong(prevUri) && prevUri !== nextUri && prevUri !== awaited) {
			r.remember(prevUri, stoppedAt(prev, next), prev.item.durationMs);
		}
		if (nextUri !== prevUri) awaited = songAwaited() ? nextUri : null;

		// At most every few seconds, and not while paused: each change is written to storage.
		if (next?.item && isSong(nextUri)) {
			const now = Date.now();
			const last = { uri: nextUri, contextUri: next.context?.uri ?? null, positionMs: liveProgress(next), durationMs: next.item.durationMs, name: next.item.name, at: now };
			const moved = last.positionMs !== r.last?.positionMs || last.contextUri !== r.last.contextUri;
			if (nextUri !== r.last?.uri || (moved && now - lastSaved > 4_000)) {
				lastSaved = now;
				r.setLast(last);
			}
		}

		if (!enabled || !next?.item || !isSong(nextUri) || !next.isPlaying) return;
		// A seek now would move whatever song plays meanwhile.
		if (songAwaited()) return;
		if (nextUri === prevUri && prev?.isPlaying && nextUri !== awaited) return;
		awaited = null;
		const saved = r.songs[nextUri];
		if (!saved || !canControl(next, "seek")) return;
		if (liveProgress(next) > FRESH_START_MS || !unfinished(saved.ms, next.item.durationMs)) return;
		r.forget(nextUri);
		void usePlayer.getState().seek(saved.ms);
		toast(`Picked up “${next.item.name}” at ${formatDuration(saved.ms)}`, {
			description: "Where it stopped last time.",
			action: {
				label: "Start over",
				// The toast can outlive the song.
				run: () => {
					if (usePlayer.getState().state?.item?.uri === nextUri) void usePlayer.getState().seek(0);
				},
			},
		});
	});
}

export function useResumePlayback(): void {
	useEffect(() => watchPlayback(), []);
}
