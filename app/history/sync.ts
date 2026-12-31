/** Saves the plays Spotify lists as "recently played", so a history builds up without an export. */
import { create } from "zustand";
import { askRecentlyPlayed, showRecentlyPlayed } from "../spotify/queries";
import { pickImage } from "../lib/images";
import type { RecentPlay } from "../spotify/types";
import { FLAG, lowerBound, songKey, UNKNOWN_ARTIST, type Dataset } from "./dataset";
import { DatasetBuilder } from "./datasetBuilder";
import { historyErasures, historySession, mutate, StaleSessionError, useHistory } from "./store";

/** Whether `base` has each play just as an earlier sync saved it. */
function allSaved(base: Dataset, plays: RecentPlay[]): boolean {
	return plays.every(({ playedAt, track }) => {
		const ts = Date.parse(playedAt);
		const song = songKey(track.name, track.artists[0]?.name ?? "");
		for (let i = lowerBound(base.ts, ts); base.ts[i] === ts; i++) {
			const saved = base.tracks[base.track[i]];
			if ((track.uri && saved.u === track.uri) || songKey(saved.n, base.artists[saved.a] ?? "") === song) return true;
		}
		return false;
	});
}

export function mergeRecentPlays(base: Dataset, plays: RecentPlay[]): { dataset: Dataset; added: number } {
	const music = plays.filter((p) => p.track.kind === "track" && Number.isFinite(Date.parse(p.playedAt)));
	// Most syncs find nothing new, and a merge starts by copying the whole history.
	if (allSaved(base, music)) return { dataset: base, added: 0 };
	const earliest = Math.min(...music.map((p) => Date.parse(p.playedAt)));
	const builder = new DatasetBuilder(base, earliest - 2 * 3_600_000);
	for (const p of music) {
		builder.add({
			ts: Date.parse(p.playedAt),
			ms: p.track.durationMs,
			track: p.track.name,
			artist: p.track.artists[0]?.name ?? UNKNOWN_ARTIST,
			album: p.track.album.name,
			uri: p.track.uri || null,
			flags: FLAG.estimated,
			platform: null,
			country: null,
			image: pickImage(p.track.album.images, 300) ?? null,
			duration: p.track.durationMs,
		});
	}
	if (builder.added === 0) return { dataset: base, added: 0 };
	const apiSource = builder.ds.sources.find((s) => s.kind === "api");
	if (apiSource) {
		apiSource.plays += builder.added;
		apiSource.importedAt = Date.now();
	} else {
		builder.addSource({ kind: "api", label: "Tracked by this app", plays: builder.added, importedAt: Date.now() });
	}
	const added = builder.added;
	return { dataset: builder.finish(), added };
}

interface SyncStatus {
	/** When plays were last fetched and saved. */
	lastSync: number | null;
	syncing: boolean;
	/** What the last sync threw, or null when it worked. */
	error: unknown;
	/** The error came from saving the plays, not from asking Spotify for them. */
	saveFailed: boolean;
}

const NOT_SYNCED: SyncStatus = { lastSync: null, syncing: false, error: null, saveFailed: false };

export const useSyncStatus = create<SyncStatus>(() => NOT_SYNCED);

export function resetSyncStatus(): void {
	useSyncStatus.setState(NOT_SYNCED);
}

// Once a history that couldn't be read is gone, or read after all, that is no longer why plays aren't saved.
useHistory.subscribe((s, prev) => {
	if (prev.storageError !== null && s.storageError === null && useSyncStatus.getState().saveFailed) resetSyncStatus();
});

let inFlight: { session: number; promise: Promise<number> } | null = null;

/**
 * Saves the recently played songs `owner`'s history doesn't have, and says how many. Spotify lists
 * only the last 50 plays, so this has to run often.
 */
export function syncRecentPlays(owner: string): Promise<number> {
	if (owner === "demo") return Promise.resolve(0);
	const session = historySession();
	// "Save new plays now" during an automatic sync gets that one's answer, not "nothing new".
	if (inFlight?.session === session) return inFlight.promise;
	const promise = runSync(owner, session).finally(() => {
		if (inFlight?.promise === promise) inFlight = null;
	});
	inFlight = { session, promise };
	return promise;
}

async function runSync(owner: string, session: number): Promise<number> {
	const erasures = historyErasures();
	useSyncStatus.setState({ syncing: true });
	let saving = false;
	try {
		const plays = await askRecentlyPlayed("sync");
		if (historySession() === session) showRecentlyPlayed(plays);
		let added = 0;
		saving = true;
		await mutate(owner, (base) => {
			if (historyErasures() !== erasures) throw new StaleSessionError();
			const result = mergeRecentPlays(base, plays);
			added = result.added;
			return result.added > 0 ? result.dataset : null;
		}, session);
		if (historySession() === session) useSyncStatus.setState({ lastSync: Date.now(), error: null, saveFailed: false });
		return added;
	} catch (err) {
		if (err instanceof StaleSessionError) return 0;
		if (historySession() === session) useSyncStatus.setState({ error: err, saveFailed: saving });
		throw err;
	} finally {
		if (historySession() === session) useSyncStatus.setState({ syncing: false });
	}
}
