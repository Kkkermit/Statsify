/**
 * Playback state and controls (Spotify Connect via the Web API).
 *
 * The app is a remote control for whichever Spotify device is active, normally the Spotify
 * desktop app on the same PC, so playing music costs this app almost no CPU or memory.
 * State is polled (by the app shell) and progress is interpolated locally between polls.
 */
import { create } from "zustand";
import { errorMessage } from "../lib/errors";
import { announce, toast } from "../lib/notify";
import { IS_DESKTOP, openExternal } from "../lib/platform";
import { AuthError, useAuth } from "../spotify/auth";
import { SpotifyError } from "../spotify/client";
import * as api from "../spotify/endpoints";
import type { Device, PlaybackState, PlayerAction, Queue, RepeatState, Track } from "../spotify/types";
import { queryClient } from "../spotify/queries";
import { canAutostart, isComputer, startSpotifyHidden, type AutostartOutcome } from "./autostart";

/**
 * no_device: nothing to play on. no_spotify: the desktop app looked for Spotify to start
 * and it isn't installed. spotify_offline: Spotify was started but never came online.
 */
type PlayerIssue = "no_device" | "no_spotify" | "spotify_offline" | "premium" | "offline" | null;

interface PlayerStore {
	state: PlaybackState | null;
	devices: Device[];
	issue: PlayerIssue;
	loaded: boolean;
	webDeviceId: string | null;
	webPlayerStatus: "off" | "starting" | "ready" | "unsupported";
	webPlayerError: string | null;
	/** The Spotify app is being started in the background (desktop). */
	launching: boolean;
	refresh: () => Promise<void>;
	/** A routine poll: skipped while another look at the player is still waiting for Spotify. */
	poll: () => Promise<void>;
	refreshDevices: () => Promise<Device[]>;
	togglePlay: () => Promise<void>;
	next: () => Promise<void>;
	previous: () => Promise<void>;
	seek: (ms: number) => Promise<void>;
	toggleShuffle: () => Promise<void>;
	cycleRepeat: () => Promise<void>;
	setVolume: (percent: number) => Promise<void>;
	/** Move playback to a device. Resolves false if Spotify refused. */
	transfer: (deviceId: string, play?: boolean, name?: string) => Promise<boolean>;
	playTracks: (tracks: Track[], startAt?: Track) => Promise<void>;
	playContext: (contextUri: string, options?: { offsetUri?: string; shuffle?: boolean }) => Promise<void>;
	/** Play songs by their spotify:track: links (from listening history). */
	playUris: (uris: string[], label?: string) => Promise<void>;
	addToQueue: (track: Track) => Promise<void>;
	/**
	 * Play the song at `position` (from 0) in Up next by skipping to it, as Spotify's own queue
	 * does: the songs after it, and the playlist or album it's from, play on as before.
	 */
	playFromQueue: (track: Track, position: number) => Promise<void>;
	openSpotifyApp: () => Promise<void>;
	/** Desktop: start Spotify hidden and make it the active device (without playing). */
	startSpotify: () => Promise<boolean>;
	clearIssue: () => void;
	resetAll: () => void;
}

const REPEAT_CYCLE: RepeatState[] = ["off", "context", "track"];

/** Past this far into a song, Previous starts it again rather than going back a song. */
const RESTART_AFTER_MS = 3_000;

/**
 * A snapshot older than this (the window has been in the tray, polled every 30 s) is looked at
 * again before a press that depends on it: Play/Pause there must do what is heard, not what was.
 */
const STALE_MS = 10_000;
/** How long such a press waits for that look before it acts on what it has. */
const FRESHEN_WAIT_MS = 1_500;

let refreshTimers: number[] = [];
/** Presses that wait for Spotify to start share that start; only the latest one carries on. */
let launchWaiter = 0;
/** Bumped on every change of session: results from an older session are dropped. */
let generation = 0;
/**
 * The session a jump through the queue is under way in: another press would count its skips from
 * the wrong song. Per session, so a jump stuck on a request never holds up the next sign-in.
 */
let jumpingIn = -1;
/** Songs of the queue shown and playable: Spotify lists at most 20. */
export const UP_NEXT_LENGTH = 20;
/** Whether a jump through the queue is under way: until it ends, Spotify's queue lags behind what is shown. */
export const jumpingThroughQueue = () => jumpingIn === generation;
/** Settles when the latest jump through the queue has. */
let jumpDone: Promise<unknown> = Promise.resolve();
/**
 * Adding to the queue or shuffling changes which songs the skips still to go would pass, and so
 * where the jump lands: they wait for it. False if the session changed meanwhile.
 */
async function waitForJump(): Promise<boolean> {
	const gen = generation;
	if (jumpingIn === gen) await jumpDone;
	return gen === generation;
}
/** When the user last changed playback locally; polls started earlier are stale. */
let lastLocalChange = 0;
let pollSeq = 0;
let lastAppliedPoll = 0;
/** When a poll's answer was last shown. */
let lastPollAt = 0;
/** Polls still waiting for Spotify to answer (this session's). */
const pollsOut = new Set<number>();
/**
 * A seek this app just made. Spotify can report the old position for a moment afterwards;
 * for a few seconds, a poll that disagrees keeps our position instead of jumping back.
 */
let pendingSeek: { ms: number; at: number; uri: string | null } | null = null;
const SEEK_SETTLE_MS = 3_000;
/**
 * Spotify reports a playing song's position a moment late, so a poll can put it a few hundred
 * milliseconds behind what is on show; the time would step back a second now and then. Less
 * than this behind, the time on show holds (`shownProgress`) until the song catches up.
 */
const HOLD_MS = 1_000;
const held = new WeakMap<PlaybackState, number>();

/** Set by resume.ts: what to play when Play is pressed with nothing (or a fresh start) loaded. */
let resumeFallback: ((state: PlaybackState | null) => Omit<api.PlayRequest, "deviceId"> | null) | null = null;
export function setResumeFallback(fn: typeof resumeFallback): void {
	resumeFallback = fn;
}

/**
 * The auth store's session changes as soon as someone signs out or in; the reset of this store
 * follows a render later. Counting it here drops a command's late result (or its error toast) at
 * once, not after the next account's first poll.
 */
useAuth.subscribe((s, prev) => {
	if (s.session !== prev.session) generation++;
});

/**
 * Whether Spotify would accept `action` now: it isn't one Spotify disallows at the moment, and the
 * device isn't one Spotify lets no app control (`is_restricted`). Without `action`, only the latter.
 */
export function canControl(state: PlaybackState | null, action?: PlayerAction): boolean {
	return !state?.device?.isRestricted && !(action && state?.disallows?.[action]);
}

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/**
 * A new snapshot with the parts the last one already had (the song, device, context) kept as they
 * were, so views that show only those don't render again on every poll.
 */
function reuseUnchanged(prev: PlaybackState | null, next: PlaybackState | null): PlaybackState | null {
	if (!prev || !next) return next;
	return {
		...next,
		item: same(prev.item, next.item) ? prev.item : next.item,
		device: same(prev.device, next.device) ? prev.device : next.device,
		context: same(prev.context, next.context) ? prev.context : next.context,
		...(next.disallows ? { disallows: same(prev.disallows, next.disallows) ? prev.disallows : next.disallows } : {}),
	};
}

/** Spotify applies a command a moment after accepting it: look again shortly after, twice. */
function scheduleRefresh(get: () => PlayerStore) {
	refreshTimers.forEach((t) => window.clearTimeout(t));
	refreshTimers = [450, 1600].map((ms) => window.setTimeout(() => void get().refresh(), ms));
}

/** Refetch the cached device list or queue. Query keys are [session scope, kind, ...]. */
function invalidate(kind: "devices" | "queue"): void {
	void queryClient.invalidateQueries({ predicate: (q) => q.queryKey[1] === kind });
}

/** Change the cached queue at once, before Spotify is asked for it again. */
function updateQueue(currentUri: string, change: (upcoming: Track[]) => Track[]): void {
	const predicate = (q: { queryKey: readonly unknown[] }) => q.queryKey[1] === "queue";
	// An answer already on its way predates the change. Cancelling puts the cache back at once (not
	// when the promise settles), so the change below holds.
	void queryClient.cancelQueries({ predicate });
	queryClient.setQueriesData<Queue>({ predicate }, (old) => (old ? { upcoming: change(old.upcoming), currentUri } : old));
}

function pickDevice(devices: Device[], preferredId: string | null): Device | undefined {
	const usable = devices.filter((d) => d.id && !d.isRestricted);
	return (
		usable.find((d) => d.id === preferredId) ??
		usable.find((d) => d.isActive) ??
		usable.find((d) => d.type.toLowerCase() === "computer") ??
		usable[0]
	);
}

interface CommandOptions {
	/** It means "play something": the desktop app may start Spotify hidden for it. */
	autostart?: boolean;
	/** Whether Spotify's state already is what the command asks for (see `failed`). */
	already?: (state: PlaybackState | null) => boolean;
}

export const usePlayer = create<PlayerStore>()((set, get) => {
	/**
	 * Run a control call; if Spotify has no active device, pick one and retry once. With
	 * `autostart` (actions that mean "play something"), the desktop app may start Spotify hidden
	 * first; pausing, seeking, volume and the like never start it.
	 */
	async function withDevice(action: (deviceId?: string | null) => Promise<unknown>, { autostart = false, already }: CommandOptions = {}): Promise<boolean> {
		const gen = generation;
		lastLocalChange = Date.now();
		try {
			await action(undefined);
			if (gen !== generation) return false;
			// Polls that started before Spotify applied this change would show the old state.
			lastLocalChange = Date.now();
			set({ issue: null });
			return true;
		} catch (err) {
			if (!(err instanceof SpotifyError && err.code === "no_active_device")) return failed(err, gen, already);
		}
		const device = await retryTarget(gen, autostart);
		if (device === null) return false;
		if (!device?.id) {
			set({ issue: "no_device" });
			return false;
		}
		try {
			await api.transferPlayback(device.id, false);
			await action(device.id);
			if (gen !== generation) return false;
			lastLocalChange = Date.now();
			set({ issue: null });
			return true;
		} catch (retryErr) {
			return failed(retryErr, gen, already);
		}
	}

	/**
	 * Where to retry a command Spotify found no active device for: undefined when there is
	 * nowhere to play, null to stop quietly (the session changed, a newer press took over, or a
	 * failed launch was already reported).
	 */
	async function retryTarget(gen: number, autostart: boolean): Promise<Device | undefined | null> {
		const devices = await get().refreshDevices().catch((): Device[] => []);
		if (gen !== generation) return null;
		const device = pickDevice(devices, get().webDeviceId);
		// Music belongs on this PC: use it if it's online after all, else start Spotify hidden. A
		// phone or speaker that happens to be online (even one flagged active) is only the fallback.
		if (!autostart || isComputer(device) || device?.id === get().webDeviceId || !canAutostart()) return device;
		const computer = devices.find(isComputer);
		if (computer) return computer;
		const waiter = ++launchWaiter;
		const started = await launchInBackground(gen);
		if (gen !== generation || waiter !== launchWaiter) return null;
		if ("device" in started) return started.device;
		if (device?.id) return device;
		reportLaunchFailure(started);
		return null;
	}

	function reportLaunchFailure(started: Exclude<AutostartOutcome, { device: unknown }>) {
		if (started.error === "cancelled") return;
		set({ issue: started.error === "not_installed" ? "no_spotify" : started.error === "timeout" ? "spotify_offline" : "no_device" });
		if (started.error === "failed") toast("Couldn't start Spotify", { description: started.message, tone: "error" });
	}

	/** Start Spotify hidden and wait for it (shared by Play and the devices dialog). */
	async function launchInBackground(gen: number) {
		set({ launching: true });
		announce("Starting Spotify in the background");
		try {
			return await startSpotifyHidden(() => gen !== generation);
		} finally {
			if (gen === generation) set({ launching: false });
			invalidate("devices");
		}
	}

	/**
	 * A command Spotify refused: say why, and show its real state again. Resolves true when the
	 * refusal turns out not to matter: Spotify refuses ("Restriction violated") to pause what is
	 * already paused, which a press on a snapshot a few seconds old can ask for; `already` says
	 * whether its state is what the command wanted, and then nothing is said.
	 */
	async function failed(err: unknown, gen: number, already?: (state: PlaybackState | null) => boolean): Promise<boolean> {
		// A command cut short by a sign-out or a switch of account: nothing to say to the next one.
		if (gen !== generation || (err instanceof AuthError && err.code === "cancelled")) return false;
		// The local change didn't happen, so no poll is too old to show any more.
		lastLocalChange = 0;
		const code = err instanceof SpotifyError ? err.code : null;
		if (code === "restricted") {
			await get().refresh();
			if (gen !== generation) return false;
			if (already?.(get().state)) return true;
			// A device that takes no commands at all says so in the player bar, once.
			if (canControl(get().state)) toast("Not available on this device", { description: "Spotify doesn't allow that control there right now.", tone: "error" });
			return false;
		}
		if (code === "premium_required") set({ issue: "premium" });
		else if (code === "no_active_device") set({ issue: "no_device" });
		else if (code === "network") set({ issue: "offline" });
		else {
			const { title, detail } = errorMessage(err);
			toast(title, { description: detail, tone: "error" });
		}
		void get().refresh();
		return false;
	}

	/**
	 * Show a change before Spotify confirms it. The returned function takes it back (a refusal),
	 * unless something has changed those fields since: a newer press, or Spotify's own state.
	 */
	function optimistic(update: Partial<PlaybackState>): () => void {
		lastLocalChange = Date.now();
		const before = get().state;
		if (!before) return () => undefined;
		const gen = generation;
		set({ state: { ...before, ...update } });
		const keys = Object.keys(update) as (keyof PlaybackState)[];
		return () => {
			const now = get().state;
			if (gen !== generation || !now || keys.some((k) => now[k] !== update[k])) return;
			set({ state: { ...now, ...Object.fromEntries(keys.map((k) => [k, before[k]])) } });
		};
	}

	/** Look at the player again first if what it shows is out of date (see STALE_MS), unless offline. */
	async function freshen(): Promise<void> {
		if (!get().loaded || get().issue === "offline" || Date.now() - lastPollAt < STALE_MS) return;
		let timer = 0;
		await Promise.race([get().refresh(), new Promise<void>((resolve) => (timer = window.setTimeout(resolve, FRESHEN_WAIT_MS)))]);
		window.clearTimeout(timer);
	}

	return {
		state: null,
		devices: [],
		issue: null,
		loaded: false,
		webDeviceId: null,
		webPlayerStatus: "off",
		webPlayerError: null,
		launching: false,

		refresh: async () => {
			const gen = generation;
			const seq = ++pollSeq;
			const startedAt = Date.now();
			pollsOut.add(seq);
			try {
				const state = await api.getPlaybackState();
				// Spotify measured the position partway through the request, not when the answer
				// arrived: date it to the middle of the round trip so progress isn't shown late.
				if (state) {
					const finishedAt = Date.now();
					state.fetchedAt = finishedAt - Math.min(400, Math.max(0, (finishedAt - startedAt) / 2));
				}
				// Drop results from a previous session, older than one already shown, taken before the
				// user's latest local change reached Spotify, or in the middle of a jump through the queue.
				if (gen !== generation || seq < lastAppliedPoll || startedAt < lastLocalChange || jumpingIn === gen) return;
				if (state && pendingSeek && state.fetchedAt - pendingSeek.at < SEEK_SETTLE_MS && (state.item?.uri ?? null) === pendingSeek.uri) {
					const expected = pendingSeek.ms + (state.isPlaying ? state.fetchedAt - pendingSeek.at : 0);
					if (Math.abs(state.progressMs - expected) > 2_500) state.progressMs = Math.max(0, Math.round(expected));
					else pendingSeek = null;
				}
				lastAppliedPoll = seq;
				lastPollAt = Date.now();
				const shown = get().state;
				const next = reuseUnchanged(shown, state);
				if (shown?.isPlaying && next?.isPlaying && shown.item?.uri === next.item?.uri) {
					const before = shownProgress(shown, lastPollAt);
					const after = liveProgress(next, lastPollAt);
					if (before > after && before - after < HOLD_MS) held.set(next, before);
				}
				set({ state: next, loaded: true, issue: get().issue === "offline" ? null : get().issue });
			} catch (err) {
				if (gen !== generation) return;
				set({ loaded: true });
				if (err instanceof SpotifyError && err.code === "network") set({ issue: "offline" });
			} finally {
				pollsOut.delete(seq);
			}
		},

		poll: async () => {
			if (pollsOut.size === 0) await get().refresh();
		},

		refreshDevices: async () => {
			const gen = generation;
			const devices = await api.getDevices();
			if (gen === generation) set({ devices });
			return devices;
		},

		togglePlay: async () => {
			await freshen();
			const s = get().state;
			if (!canControl(s)) return;
			const playing = Boolean(s?.isPlaying);
			const now = Date.now();
			const resume = playing ? null : (resumeFallback?.(s) ?? null);
			const progress = s ? (resume?.positionMs ?? (playing ? liveProgress(s, now) : s.progressMs)) : 0;
			const undo = optimistic({ isPlaying: !playing, progressMs: progress, fetchedAt: now });
			// Pausing never starts Spotify; playing may (desktop, nothing to play on).
			const ok = await withDevice((deviceId) => (playing ? api.pause(deviceId) : api.play({ deviceId, ...resume })), {
				autostart: !playing,
				// Paused (or playing) already, on another device a moment ago: what was asked for.
				already: (state) => !resume && Boolean(state?.isPlaying) !== playing,
			});
			if (ok) scheduleRefresh(get);
			else undo();
		},

		next: async () => {
			await freshen();
			if (!canControl(get().state, "next")) return announce("Spotify doesn't allow skipping right now");
			if (await withDevice((deviceId) => api.next(deviceId), { autostart: true })) scheduleRefresh(get);
		},

		previous: async () => {
			await freshen();
			const s = get().state;
			// As in Spotify's own apps: a few seconds in, or with no song before this one, Previous
			// starts the song again (Spotify refuses a skip back from the first song of a playlist).
			if (s?.item && (!canControl(s, "previous") || liveProgress(s) > RESTART_AFTER_MS)) return get().seek(0);
			const ok = await withDevice(
				async (deviceId) => {
					try {
						await api.previous(deviceId);
					} catch (err) {
						if (!(err instanceof SpotifyError && err.code === "restricted")) throw err;
						await api.seek(0);
					}
				},
				{ autostart: true },
			);
			if (ok) scheduleRefresh(get);
		},

		seek: async (ms) => {
			const s = get().state;
			if (!canControl(s, "seek")) return announce("Spotify doesn't allow seeking right now");
			const mine = { ms, at: Date.now(), uri: s?.item?.uri ?? null };
			pendingSeek = mine;
			const undo = optimistic({ progressMs: ms, fetchedAt: mine.at });
			const ok = await withDevice(() => api.seek(ms));
			if (ok) return scheduleRefresh(get);
			// Refused: the position Spotify reports is the real one, so stop overriding it.
			if (pendingSeek === mine) pendingSeek = null;
			undo();
		},

		toggleShuffle: async () => {
			if (jumpingThroughQueue() && !(await waitForJump())) return;
			const s = get().state;
			if (!canControl(s, "shuffle")) return;
			const next = !s?.shuffle;
			const undo = optimistic({ shuffle: next });
			const ok = await withDevice(() => api.setShuffle(next), { already: (state) => state?.shuffle === next });
			if (!ok) return undo();
			announce(next ? "Shuffle on" : "Shuffle off");
			// What plays next is in a new order.
			invalidate("queue");
			scheduleRefresh(get);
		},

		cycleRepeat: async () => {
			const s = get().state;
			// Skips a mode Spotify refuses for this item; with neither, repeat can't be changed.
			const modes = REPEAT_CYCLE.filter((r) => r === "off" || canControl(s, r === "context" ? "repeatContext" : "repeatTrack"));
			if (modes.length === 1 || !canControl(s)) return;
			const current = s?.repeat ?? "off";
			const next = modes[(modes.indexOf(current) + 1) % modes.length];
			const undo = optimistic({ repeat: next });
			const ok = await withDevice(() => api.setRepeat(next), { already: (state) => state?.repeat === next });
			if (!ok) return undo();
			announce(next === "off" ? "Repeat off" : next === "track" ? "Repeat one" : "Repeat all");
			// What follows the last song of the list changes.
			invalidate("queue");
			scheduleRefresh(get);
		},

		setVolume: async (percent) => {
			const s = get().state;
			if (!canControl(s)) return;
			const undo = s?.device ? optimistic({ device: { ...s.device, volumePercent: percent } }) : () => undefined;
			if (!(await withDevice(() => api.setVolume(percent)))) undo();
		},

		transfer: async (deviceId, playNow = true, name) => {
			const gen = generation;
			lastLocalChange = Date.now();
			const label = name ?? get().devices.find((d) => d.id === deviceId)?.name;
			try {
				await api.transferPlayback(deviceId, playNow);
				if (gen !== generation) return false;
				lastLocalChange = Date.now();
				set({ issue: null });
				if (label) toast(playNow ? `Playing on ${label}` : `Ready to play on ${label}`, { tone: "success" });
				scheduleRefresh(get);
				return true;
			} catch (err) {
				// Picked from a list a moment old: the device has gone offline since.
				if (err instanceof SpotifyError && err.code === "not_found" && gen === generation) {
					lastLocalChange = 0;
					toast(`${label ?? "That device"} isn't online any more`, { description: "Open Spotify on it, or choose another device.", tone: "error" });
					return false;
				}
				return failed(err, gen);
			} finally {
				invalidate("devices");
			}
		},

		playTracks: async (tracks, startAt) => {
			const playable = tracks.filter((t) => t.uri && !t.isLocal);
			// Spotify plays no local file through its Web API (a row's Play is disabled for one).
			if (!playable.length || startAt?.isLocal) return;
			// The API accepts up to 100 URIs per request; centre the window on the chosen track.
			const startIndex = startAt ? Math.max(0, playable.findIndex((t) => t.id === startAt.id)) : 0;
			const windowStart = Math.max(0, Math.min(startIndex - 10, playable.length - 100));
			const uris = playable.slice(windowStart, windowStart + 100).map((t) => t.uri);
			const target = startAt?.uri ?? uris[0];
			const ok = await withDevice((deviceId) => api.play({ deviceId, uris, offset: { uri: target } }), { autostart: true });
			if (!ok) return;
			const t = startAt ?? playable[0];
			announce(`Playing ${t.name} by ${t.artists[0]?.name ?? "unknown artist"}`);
			scheduleRefresh(get);
		},

		playContext: async (contextUri, { offsetUri, shuffle } = {}) => {
			// What plays now (a podcast) may refuse shuffle, which the list will take once it plays.
			const s = get().state;
			const afterwards = shuffle !== undefined && canControl(s) && !canControl(s, "shuffle");
			// Part of "play this", so it may start Spotify; the play below then finds it ready. Refused
			// (no Premium, offline), the play would only be refused again.
			if (shuffle !== undefined && !afterwards && !(await withDevice(() => api.setShuffle(shuffle), { autostart: true }))) return;
			const ok = await withDevice((deviceId) => api.play({ deviceId, contextUri, offset: offsetUri ? { uri: offsetUri } : undefined }), { autostart: true });
			if (!ok) return;
			if (afterwards) await withDevice(() => api.setShuffle(shuffle));
			announce(shuffle ? "Shuffle playing" : "Playing");
			scheduleRefresh(get);
		},

		playUris: async (uris, label) => {
			const valid = uris.filter((u) => /^spotify:track:[A-Za-z0-9]+$/.test(u)).slice(0, 100);
			if (!valid.length) return;
			const ok = await withDevice((deviceId) => api.play({ deviceId, uris: valid }), { autostart: true });
			if (!ok) return;
			if (label) announce(`Playing ${label}`);
			scheduleRefresh(get);
		},

		addToQueue: async (track) => {
			if (jumpingThroughQueue() && !(await waitForJump())) return;
			const ok = await withDevice(() => api.addToQueue(track.uri));
			if (ok) toast(`Added “${track.name}” to the queue`, { tone: "success" });
			invalidate("queue");
		},

		playFromQueue: async (track, position) => {
			if (jumpingIn === generation || position < 0 || position >= UP_NEXT_LENGTH) return;
			if (!canControl(get().state, "next")) return announce("Spotify doesn't allow skipping right now");
			const gen = generation;
			jumpingIn = gen;
			// The Web API has no "skip to": one skip per song before this one.
			const skips = position + 1;
			const takeBack = optimistic({ item: track, progressMs: 0, fetchedAt: Date.now() });
			updateQueue(track.uri, (upcoming) => upcoming.slice(skips));
			let done = 0;
			// Polls answered meanwhile are dropped (see refresh): they'd show the songs passed over.
			const run = withDevice(async (deviceId) => {
				// Counted outside, so a retry on another device carries on rather than starts over.
				for (; done < skips && gen === generation; done++) await api.next(deviceId);
			}).finally(() => {
				if (jumpingIn === gen) jumpingIn = -1;
				invalidate("queue");
			});
			jumpDone = run.catch(() => undefined);
			const ok = await run;
			if (gen !== generation) return;
			if (ok) {
				announce(`Playing ${track.name}`);
				scheduleRefresh(get);
			} else {
				// Some skips may have been carried out: what Spotify plays now is the one to show.
				takeBack();
				void get().refresh();
			}
		},

		openSpotifyApp: async () => {
			const gen = generation;
			await openExternal("spotify:");
			// Spotify takes a few seconds to register as a Connect device; poll and auto-select it.
			for (let i = 0; i < 8; i++) {
				await new Promise((r) => setTimeout(r, 1500));
				if (gen !== generation) return;
				const devices = await get().refreshDevices().catch(() => []);
				if (gen !== generation) return;
				const device = pickDevice(devices, null);
				if (device?.id) {
					await get().transfer(device.id, false);
					return;
				}
			}
			if (!IS_DESKTOP) toast("No Spotify device to play on", { description: "Open Spotify on any device, then try again." });
		},

		startSpotify: async () => {
			const gen = generation;
			const online = (await get().refreshDevices().catch((): Device[] => [])).find(isComputer);
			if (gen !== generation) return false;
			if (online) return get().transfer(online.id, false, online.name);
			const started = await launchInBackground(gen);
			if (gen !== generation) return false;
			if (!("device" in started)) {
				reportLaunchFailure(started);
				return false;
			}
			return get().transfer(started.device.id, false, started.device.name);
		},

		clearIssue: () => set({ issue: null }),
		resetAll: () => {
			generation++;
			lastLocalChange = 0;
			lastPollAt = 0;
			pollsOut.clear();
			pendingSeek = null;
			refreshTimers.forEach((t) => window.clearTimeout(t));
			refreshTimers = [];
			set({ state: null, devices: [], issue: null, loaded: false, webDeviceId: null, webPlayerStatus: "off", webPlayerError: null, launching: false });
		},
	};
});

/** Current progress, interpolated from the last snapshot. */
export function liveProgress(state: PlaybackState | null, now = Date.now()): number {
	if (!state) return 0;
	const elapsed = state.isPlaying ? Math.max(0, now - state.fetchedAt) : 0;
	return Math.min(state.progressMs + elapsed, state.item?.durationMs ?? Number.POSITIVE_INFINITY);
}

/** The position to show: `liveProgress`, never a moment behind what was on show (see HOLD_MS). */
export function shownProgress(state: PlaybackState | null, now = Date.now()): number {
	const live = liveProgress(state, now);
	const hold = state ? held.get(state) : undefined;
	return hold !== undefined && hold > live ? hold : live;
}
