/**
 * Playback state and controls (Spotify Connect via the Web API).
 *
 * The app is a remote control for whichever Spotify device is active, normally the Spotify
 * desktop app on the same PC, so playing music costs this app almost no CPU or memory.
 * State is polled (by the app shell) and progress is interpolated locally between polls.
 */
import type { QueryState } from "@tanstack/react-query";
import { create } from "zustand";
import { errorMessage } from "../lib/errors";
import { pluralize } from "../lib/format";
import { announce, toast } from "../lib/notify";
import { IS_DESKTOP, openExternal } from "../lib/platform";
import { AuthError, useAuth } from "../spotify/auth";
import { rateLimited, SpotifyError } from "../spotify/client";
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
	/** Why the last look at the player failed, until one succeeds. */
	error: unknown;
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
	/** Play a playlist, album or artist, from `offsetUri` (or, for a song that is in it twice, from its place, counted from 0). */
	playContext: (contextUri: string, options?: { offsetUri?: string; offsetPosition?: number; shuffle?: boolean }) => Promise<void>;
	/** Play songs by their spotify:track: links (from listening history). */
	playUris: (uris: string[], label?: string) => Promise<void>;
	/** Add a song, or all of an album (`name`), to the end of the songs already queued. */
	addToQueue: (tracks: Track | Track[], name?: string) => Promise<void>;
	/**
	 * Play the song at `position` (from 0) in Up next by skipping to it, as Spotify's own queue
	 * does: the songs after it, and the playlist or album it's from, play on as before. Its place is
	 * looked up again first in a list that has been on show for a while.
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

/** How far apart two looks at the player can be while the window shows (player/polling.ts), and some. */
const POLLED_MS = 7_000;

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
 * The jump through the queue under way, and the session it's in: another press would count its
 * skips from the wrong song. Per session, so a jump stuck on a request never holds up the next
 * sign-in. `stopped`: a new list is to play, which the skips still to go would pass through.
 */
let jump: { gen: number; stopped: boolean } | null = null;
/** Songs of the queue shown and playable: Spotify lists at most 20. */
export const UP_NEXT_LENGTH = 20;
/** An answer for the queue older than this may have moved on: a song ended, or was queued on a phone. */
const QUEUE_FRESH_MS = 1_000;
/** How long after each look the next one follows, while Spotify's queue doesn't have a song just added. */
const QUEUE_LAG_MS = [0, 800, 1_600, 3_200];
/** The last list of songs Statsify had Spotify play (from a playlist or album, Spotify knows the list): its order, for Up next. */
let playedUris: string[] = [];
export const lastPlayedUris = () => playedUris;
/** The songs queued from here that haven't played yet, in order: Spotify's answers don't mark them. */
let queued: string[] = [];
export const queuedHere = (): readonly string[] => queued;
/** The song queued last, and how many times the queue has it since. */
let added: { uri: string; times: number; at: number } | null = null;
/** An album is on its way into the queue, song by song. */
let addingAlbum = false;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
/** What takes longer than this says so. */
const SLOW_MS = 1_500;
/** The song the last jump left. Spotify can still name it for a moment after the skips: it isn't shown again. */
let jumpedFrom: { uri: string; at: number } | null = null;
const JUMP_SETTLE_MS = 3_000;
/** Whether a jump through the queue is under way: until it ends, Spotify's queue lags behind what is shown. */
export const jumpingThroughQueue = () => jump?.gen === generation;
/** Settles when the latest jump through the queue has. */
let jumpDone: Promise<unknown> = Promise.resolve();
/** The look at the player that a press on an old view waits for (see STALE_MS). */
let look: Promise<void> | null = null;
/** Whether a press has to wait: for a jump to reach the song chosen, or for that look. */
const waiting = () => jumpingThroughQueue() || look !== null;
/** Presses that wait carry on in the order they were made. False if the session changed meanwhile. */
async function ready(): Promise<boolean> {
	const gen = generation;
	while (gen === generation && waiting()) await (jumpingThroughQueue() ? jumpDone : look);
	return gen === generation;
}
/** A new list ends the jump: no more skips, and the one still out reaches Spotify first. */
function readyForList(): Promise<boolean> {
	if (jump) jump.stopped = true;
	return ready();
}
/** When the user last changed playback locally; polls started earlier are stale. */
let lastLocalChange = 0;
let pollSeq = 0;
let lastAppliedPoll = 0;
/** When a poll's answer was last shown. */
let lastPollAt = 0;
/**
 * The last poll started before the latest change of song went out or landed (a skip, a jump, a
 * new list). Until a later one is shown, the song on show is the one skipped from.
 */
let pollBeforeSkip = -1;
const markSkip = () => {
	pollBeforeSkip = pollSeq;
};
const skipUnseen = () => lastAppliedPoll <= pollBeforeSkip;
/** What a command changes: "toggle" is Play and Pause, "skip" Next and Previous, "list" a song or list played. */
type CommandKind = "toggle" | "list" | "skip" | "seek" | "shuffle" | "repeat" | "volume" | "queue" | "device";
interface Command {
	kind: CommandKind;
	/** Its place among all presses. */
	press: number;
	/** For Play and Pause, which of the two. */
	playing?: boolean;
}
/**
 * The commands on their way or waiting for their turn, in the order they were pressed. Of a Pause
 * and a Play sent together, either could be the one that lasts, so each waits for the answers to
 * those before it, unless the order makes no difference (`independent`).
 */
interface Line {
	gen: number;
	out: { kind: CommandKind; done: Promise<void> }[];
	/** The newest press of each kind. */
	latest: Map<CommandKind, number>;
	/** What a Play or Pause has just set, until anything else goes out. */
	playing?: boolean;
}
let line: Line | null = null;
let presses = 0;
/** Of these, one still waiting when a newer one is pressed never goes out: only the last counts. */
const LAST_COUNTS = new Set<CommandKind>(["toggle", "list", "seek", "shuffle", "repeat", "volume", "device"]);
/** Skips go out together: any order gets to the same song, and sooner. */
const independent = (a: CommandKind, b: CommandKind) => (a === b ? a === "skip" : [a, b].some((k) => k === "repeat" || k === "volume"));
const currentLine = (): Line => (line?.gen === generation ? line : (line = { gen: generation, out: [], latest: new Map() }));
/**
 * A look at the player asked for while a command is out can be answered before Spotify has carried
 * it out: shown, it would take the press back, and a second press would count from there. A song
 * on its way into the queue changes nothing such a look shows, and an album is many of them.
 */
const commandOut = () => line?.gen === generation && line.out.some((c) => c.kind !== "queue");
/**
 * A command unanswered for this long (one on a dropped connection takes 20 s to fail) stops holding
 * up the presses after it, and what Spotify says is shown again.
 */
const TURN_MS = 3_000;
/** A press counts from here, even if what it sends goes out later (after a device was found, say). */
function pressed(kind: CommandKind, playing?: boolean): Command {
	const command = { kind, press: ++presses, playing };
	currentLine().latest.set(kind, command.press);
	return command;
}
/** Sends a command when its turn comes. False: a newer press took its place, or the session changed. */
async function inTurn({ kind, press, playing }: Command, send: () => Promise<unknown>): Promise<boolean> {
	const mine = currentLine();
	const before = mine.out.filter((c) => !independent(c.kind, kind)).map((c) => c.done);
	let done = () => {};
	const place = { kind, done: new Promise<void>((resolve) => (done = resolve)) };
	mine.out.push(place);
	let timer = 0;
	const leave = () => {
		mine.out = mine.out.filter((c) => c !== place);
		if (!mine.out.length) mine.playing = undefined;
		done();
	};
	const overdue = () => {
		// Spotify hasn't had it yet: let go now, those after it would reach Spotify along with it.
		if (rateLimited()) timer = window.setTimeout(overdue, TURN_MS);
		else leave();
	};
	try {
		if (before.length) await Promise.all(before);
		if (mine.gen !== generation || (LAST_COUNTS.has(kind) && mine.latest.get(kind) !== press)) return false;
		// Pause, Play, Pause: the Play never went out, and Spotify would refuse a second Pause.
		if (playing !== undefined && mine.playing === playing) return true;
		// Forgotten first: one that fails may have been carried out all the same.
		mine.playing = undefined;
		timer = window.setTimeout(overdue, TURN_MS);
		await send();
		if (mine.out.includes(place)) mine.playing = playing;
		return true;
	} finally {
		window.clearTimeout(timer);
		leave();
	}
}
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
	// Partway through a jump, Spotify's queue isn't what it will be: it's asked for once that ends.
	if (kind === "queue" && jumpingThroughQueue()) return;
	void queryClient.invalidateQueries({ predicate: (q) => q.queryKey[1] === kind });
}

const isQueue = (q: { queryKey: readonly unknown[] }) => q.queryKey[1] === "queue";
const cachedQueue = () => queryClient.getQueryCache().findAll({ predicate: isQueue })[0]?.state as QueryState<Queue> | undefined;

const timesIn = (upcoming: Track[] | undefined, uri: string) => upcoming?.filter((t) => t.uri === uri).length ?? 0;

/** Whether an answer for the queue is from before the song added last, a moment ago: Spotify's can lag. */
const lacksAdded = (upcoming: Track[] | undefined) =>
	added !== null && Date.now() - added.at < QUEUE_LAG_MS.reduce((sum, ms) => sum + ms, 1_000) && timesIn(upcoming, added.uri) < added.times;

/** Look at the queue on show until it has the song added last. */
async function untilAdded(): Promise<void> {
	const gen = generation;
	for (const wait of QUEUE_LAG_MS) {
		if (wait) await sleep(wait);
		// A jump asks for it when it ends.
		if (gen !== generation || jumpingThroughQueue()) return;
		await queryClient.invalidateQueries({ predicate: isQueue });
		if (!lacksAdded(cachedQueue()?.data?.upcoming)) return;
	}
}

/** The queue as Spotify has it now, to count skips on. Null if it doesn't say in time. */
async function queueNow(): Promise<Queue | null> {
	let now: Queue | null = null;
	for (const wait of QUEUE_LAG_MS) {
		if (wait) await sleep(wait);
		now = await Promise.race([api.getQueue().catch(() => null), sleep(FRESHEN_WAIT_MS).then(() => null)]);
		if (!now || !lacksAdded(now.upcoming)) break;
	}
	return now;
}

/** A song has started: it, and those queued before it, are out of the queue. */
function played(uri: string): void {
	queued = queued.slice(queued.indexOf(uri) + 1);
	if (added?.uri === uri) added = null;
}

/** The place of a song in the queue nearest to where it was shown; -1 if it's gone. */
function nearest(upcoming: Track[], uri: string, position: number): number {
	const places = upcoming.flatMap((t, i) => (t.uri === uri ? [i] : []));
	return places.sort((a, b) => Math.abs(a - position) - Math.abs(b - position))[0] ?? -1;
}

/** Spotify refuses to play what the skip has already started playing. */
function unlessPlaying(err: unknown): void {
	if (!(err instanceof SpotifyError && err.code === "restricted")) throw err;
}

/** Change the cached queue at once, before Spotify is asked for it again. */
function updateQueue(currentUri: string, change: (upcoming: Track[]) => Track[]): void {
	const predicate = isQueue;
	// An answer already on its way predates the change. Cancelling puts the cache back at once (not
	// when the promise settles), so the change below holds.
	void queryClient.cancelQueries({ predicate });
	queryClient.setQueriesData<Queue>({ predicate }, (old) => (old ? { upcoming: change(old.upcoming), currentUri, full: old.full } : old));
}

/**
 * Show the device picked as the active one in the cached list at once: until Spotify answers, the
 * picker would still name the last one, and ignore a press to go back to it. Returns the way back.
 */
function markPicked(deviceId: string): () => void {
	const predicate = (q: { queryKey: readonly unknown[] }) => q.queryKey[1] === "devices";
	const before = queryClient.getQueriesData<Device[]>({ predicate });
	void queryClient.cancelQueries({ predicate });
	queryClient.setQueriesData<Device[]>({ predicate }, (old) => old?.map((d) => ({ ...d, isActive: d.id === deviceId })));
	return () => before.forEach(([key, list]) => queryClient.setQueryData(key, list));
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
	command: Command;
	/** It means "play something": the desktop app may start Spotify hidden for it. */
	autostart?: boolean;
	/** Whether Spotify's state already is what the command asks for (see `failed`). */
	already?: (state: PlaybackState | null) => boolean;
}

export const usePlayer = create<PlayerStore>()((set, get) => {
	/**
	 * Run a control call; if Spotify has no active device, pick one and retry once. With
	 * `autostart` (actions that mean "play something"), the desktop app may start Spotify hidden
	 * first; pausing, seeking, volume and the like never start it. Resolves false if it was refused,
	 * and null if a newer press took its place: nothing went wrong, and that press has the say.
	 */
	async function withDevice(action: (deviceId?: string | null) => Promise<unknown>, { command, autostart = false, already }: CommandOptions): Promise<boolean | null> {
		const gen = generation;
		// Until a poll shows the new song, the one on show is out of date.
		const changesSong = command.kind === "skip" || command.kind === "list";
		const changesPlayer = command.kind !== "queue";
		if (changesPlayer) lastLocalChange = Date.now();
		// A change of song is marked as it goes out and again as it lands: a poll answered between
		// the two can still show the song before.
		if (changesSong) markSkip();
		const done = () => {
			// Polls that started before Spotify applied this change would show the old state.
			if (changesPlayer) lastLocalChange = Date.now();
			if (changesSong) markSkip();
			set({ issue: null });
			return true;
		};
		try {
			const sent = await inTurn(command, () => action(undefined));
			if (gen !== generation) return false;
			return sent ? done() : null;
		} catch (err) {
			if (!(err instanceof SpotifyError && err.code === "no_active_device")) return failed(err, gen, already);
		}
		const device = await retryTarget(gen, autostart);
		if (device === null) return false;
		const target = device?.id;
		if (!target) {
			set({ issue: "no_device" });
			return false;
		}
		try {
			// One turn for both: a device picked between them would lose the music to this one.
			const sent = await inTurn(command, async () => {
				await api.transferPlayback(target, false);
				if (gen === generation) await action(target);
			});
			if (gen !== generation) return false;
			return sent ? done() : null;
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
			const shown = lastAppliedPoll;
			await get().refresh();
			if (gen !== generation) return false;
			// Only Spotify's answer can say so: without one, what's on show is the press itself.
			if (lastAppliedPoll !== shown && already?.(get().state)) return true;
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
		const keys = Object.keys(update) as (keyof PlaybackState)[];
		// The time on show stays where it was held (see HOLD_MS), unless this moves it.
		const moved = keys.some((k) => k === "progressMs" || k === "fetchedAt" || k === "item");
		const change = (from: PlaybackState, to: PlaybackState) => {
			const hold = held.get(from);
			if (hold !== undefined && !moved) held.set(to, hold);
			set({ state: to });
		};
		change(before, { ...before, ...update });
		return () => {
			const now = get().state;
			if (gen !== generation || !now || keys.some((k) => now[k] !== update[k])) return;
			change(now, { ...now, ...Object.fromEntries(keys.map((k) => [k, before[k]])) });
		};
	}

	/** Whether the first look failed: what Spotify plays isn't known, and the button says Play. */
	const unknown = () => !get().state && Boolean(get().error);

	/** Look at the player again first if what it shows is out of date (see STALE_MS), unless offline. */
	function freshen(): void {
		if (waiting() || !get().loaded || (get().issue === "offline" && !unknown()) || Date.now() - lastPollAt < STALE_MS) return;
		let timer = 0;
		const enough = new Promise<void>((resolve) => (timer = window.setTimeout(resolve, FRESHEN_WAIT_MS)));
		look = Promise.race([get().refresh(), enough]).finally(() => {
			window.clearTimeout(timer);
			look = null;
		});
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
		error: null,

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
				// user's latest local change reached Spotify, answered while a command is still on its
				// way (the look after it follows), or in the middle of a jump through the queue.
				if (gen !== generation || seq < lastAppliedPoll || startedAt < lastLocalChange || commandOut() || jumpingThroughQueue()) return;
				if (jumpedFrom && state?.item?.uri === jumpedFrom.uri && startedAt - jumpedFrom.at < JUMP_SETTLE_MS) return;
				if (state?.item && state.item.uri !== get().state?.item?.uri) played(state.item.uri);
				if (state && pendingSeek && state.fetchedAt - pendingSeek.at < SEEK_SETTLE_MS && (state.item?.uri ?? null) === pendingSeek.uri) {
					const expected = pendingSeek.ms + (state.isPlaying ? state.fetchedAt - pendingSeek.at : 0);
					// Past its end, the song has ended and plays again (repeat one, or queued twice): no old position.
					const ended = expected >= (state.item?.durationMs ?? Number.POSITIVE_INFINITY);
					if (!ended && Math.abs(state.progressMs - expected) > 2_500) state.progressMs = Math.max(0, Math.round(expected));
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
				// The same song from its start again: it was queued twice, and the queue has moved on by one.
				if (shown?.item && shown.item.uri === next?.item?.uri && next.progressMs < RESTART_AFTER_MS + POLLED_MS && shown.progressMs > next.progressMs + POLLED_MS) invalidate("queue");
				set({ state: next, loaded: true, error: null, issue: get().issue === "offline" ? null : get().issue });
			} catch (err) {
				if (gen !== generation || seq < lastAppliedPoll) return;
				set({ loaded: true, error: err });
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
			const blind = unknown();
			freshen();
			if (look && !(await ready())) return;
			const s = get().state;
			// Play pressed, and music turns out to be playing: that's no reason to pause it.
			if (!canControl(s) || (blind && s?.isPlaying)) return;
			const playing = Boolean(s?.isPlaying);
			const now = Date.now();
			const resume = playing ? null : (resumeFallback?.(s) ?? null);
			const progress = s ? (resume?.positionMs ?? (playing ? liveProgress(s, now) : s.progressMs)) : 0;
			const undo = optimistic({ isPlaying: !playing, progressMs: progress, fetchedAt: now });
			// The skips of a jump still to go would start it playing again.
			if (waiting() && !(await ready())) return;
			// Pausing never starts Spotify; playing may (desktop, nothing to play on).
			const ok = await withDevice((deviceId) => (playing ? api.pause(deviceId) : api.play({ deviceId, ...resume })), {
				command: pressed("toggle", resume ? undefined : !playing),
				autostart: !playing,
				// Paused (or playing) already, on another device a moment ago: what was asked for.
				already: (state) => !resume && Boolean(state?.isPlaying) !== playing,
			});
			if (ok) scheduleRefresh(get);
			else if (ok === false) undo();
		},

		next: async () => {
			freshen();
			if (waiting() && !(await ready())) return;
			if (!canControl(get().state, "next")) return announce("Spotify doesn't allow skipping right now");
			if (await withDevice((deviceId) => api.next(deviceId), { command: pressed("skip"), autostart: true })) scheduleRefresh(get);
		},

		previous: async () => {
			freshen();
			if (waiting() && !(await ready())) return;
			const s = get().state;
			// Just after a skip, the song on show is the one skipped from: its time and what it allows
			// say nothing of the new one. Spotify is asked to go back, and starts the song again
			// itself if there's none before it.
			const unseen = skipUnseen();
			const back = unseen ? canControl(s) : canControl(s, "previous");
			const restart = canControl(s, "seek");
			if (!back && !restart) return announce("Spotify doesn't allow going back right now");
			// As in Spotify's own apps: a few seconds in, or with no song before this one, Previous
			// starts the song again (Spotify refuses a skip back from the first song of a playlist).
			if (s?.item && !unseen && restart && (!back || liveProgress(s) > RESTART_AFTER_MS)) return get().seek(0);
			const ok = await withDevice(
				async (deviceId) => {
					try {
						await api.previous(deviceId);
					} catch (err) {
						if (!(err instanceof SpotifyError && err.code === "restricted")) throw err;
						await api.seek(0);
					}
				},
				{ command: pressed("skip"), autostart: true },
			);
			if (ok) scheduleRefresh(get);
		},

		seek: async (ms) => {
			const s = get().state;
			if (!canControl(s, "seek")) return announce("Spotify doesn't allow seeking right now");
			const mine = { ms, at: Date.now(), uri: s?.item?.uri ?? null };
			pendingSeek = mine;
			let undo = optimistic({ progressMs: ms, fetchedAt: mine.at });
			if (jumpingThroughQueue()) {
				if (!(await ready())) return;
				// Spotify moves there only now, however long the skips took: looks still showing the
				// old place are told apart from here, and the song the jump landed on starts from it.
				mine.at = Date.now();
				undo = optimistic({ progressMs: ms, fetchedAt: mine.at });
			}
			const ok = await withDevice(
				() => {
					mine.at = Date.now();
					return api.seek(ms);
				},
				{ command: pressed("seek") },
			);
			if (ok) return scheduleRefresh(get);
			if (ok === null) return;
			// Refused: the position Spotify reports is the real one, so stop overriding it.
			if (pendingSeek === mine) pendingSeek = null;
			undo();
		},

		toggleShuffle: async () => {
			if (waiting() && !(await ready())) return;
			const s = get().state;
			if (!canControl(s, "shuffle")) return;
			const next = !s?.shuffle;
			const undo = optimistic({ shuffle: next });
			const ok = await withDevice(() => api.setShuffle(next), { command: pressed("shuffle"), already: (state) => state?.shuffle === next });
			if (ok === null) return;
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
			const ok = await withDevice(() => api.setRepeat(next), { command: pressed("repeat"), already: (state) => state?.repeat === next });
			if (ok === null) return;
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
			if ((await withDevice(() => api.setVolume(percent), { command: pressed("volume") })) === false) undo();
		},

		transfer: async (deviceId, playNow = true, name) => {
			const gen = generation;
			lastLocalChange = Date.now();
			const label = name ?? get().devices.find((d) => d.id === deviceId)?.name;
			const undo = markPicked(deviceId);
			try {
				// Picked again since: that device it is.
				if (!(await inTurn(pressed("device"), () => api.transferPlayback(deviceId, playNow))) || gen !== generation) return false;
				lastLocalChange = Date.now();
				set({ issue: null });
				if (label) toast(playNow ? `Playing on ${label}` : `Ready to play on ${label}`, { tone: "success" });
				scheduleRefresh(get);
				return true;
			} catch (err) {
				if (gen === generation) undo();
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
			if (!playable.length || startAt?.isLocal || (waiting() && !(await readyForList()))) return;
			// The API accepts up to 100 URIs per request; centre the window on the chosen track.
			const place = startAt ? playable.indexOf(startAt) : 0;
			const startIndex = place >= 0 ? place : Math.max(0, playable.findIndex((t) => t.id === startAt?.id));
			const windowStart = Math.max(0, Math.min(startIndex - 10, playable.length - 100));
			const uris = playable.slice(windowStart, windowStart + 100).map((t) => t.uri);
			const target = startAt?.uri ?? uris[0];
			// A song that is in the list twice: by its link Spotify would start from the first one.
			const position = startIndex - windowStart;
			const offset = uris.indexOf(target) < position ? { position } : { uri: target };
			const ok = await withDevice((deviceId) => api.play({ deviceId, uris, offset }), { command: pressed("list"), autostart: true });
			if (!ok) return;
			playedUris = uris;
			const t = startAt ?? playable[0];
			announce(`Playing ${t.name} by ${t.artists[0]?.name ?? "unknown artist"}`);
			scheduleRefresh(get);
		},

		playContext: async (contextUri, { offsetUri, offsetPosition, shuffle } = {}) => {
			if (waiting() && !(await readyForList())) return;
			const command = pressed("list");
			// What plays now (a podcast) may refuse shuffle, which the list will take once it plays.
			const s = get().state;
			const afterwards = shuffle !== undefined && canControl(s) && !canControl(s, "shuffle");
			// Part of "play this", so it may start Spotify; the play below then finds it ready. Refused
			// (no Premium, offline), the play would only be refused again.
			if (shuffle !== undefined && !afterwards && (await withDevice(() => api.setShuffle(shuffle), { command: pressed("shuffle"), autostart: true })) === false) return;
			const offset = offsetPosition !== undefined ? { position: offsetPosition } : offsetUri ? { uri: offsetUri } : undefined;
			const ok = await withDevice((deviceId) => api.play({ deviceId, contextUri, offset }), { command, autostart: true });
			if (!ok) return;
			if (afterwards) await withDevice(() => api.setShuffle(shuffle), { command: pressed("shuffle") });
			announce(shuffle ? "Shuffle playing" : "Playing");
			scheduleRefresh(get);
		},

		playUris: async (uris, label) => {
			const valid = uris.filter((u) => /^spotify:track:[A-Za-z0-9]+$/.test(u)).slice(0, 100);
			if (!valid.length || (waiting() && !(await readyForList()))) return;
			const ok = await withDevice((deviceId) => api.play({ deviceId, uris: valid }), { command: pressed("list"), autostart: true });
			if (!ok) return;
			playedUris = valid;
			if (label) announce(`Playing ${label}`);
			scheduleRefresh(get);
		},

		addToQueue: async (tracks, name) => {
			const songs = [tracks].flat().filter((t) => t.uri && !t.isLocal);
			const last = songs[songs.length - 1];
			if (!last) return;
			const gen = generation;
			const what = `“${name ?? last.name}”`;
			const album = songs.length > 1;
			if (album && addingAlbum) return announce("Still adding songs to the queue");
			addingAlbum ||= album;
			const slow = album ? window.setTimeout(() => toast(`Adding ${what} to the queue`, { description: `${pluralize(songs.length, "song")}, one at a time.` }), SLOW_MS) : 0;
			let done = 0;
			// Spotify takes one at a time. Each has a turn of its own, so a Pause pressed meanwhile isn't held up.
			for (const { uri } of songs) {
				if (waiting() && !(await ready())) break;
				const times = timesIn(cachedQueue()?.data?.upcoming, uri) + 1;
				if (!(await withDevice(() => api.addToQueue(uri), { command: pressed("queue") }))) break;
				queued = [...queued, uri];
				added = { uri, times, at: Date.now() };
				done++;
			}
			window.clearTimeout(slow);
			if (gen !== generation) return;
			if (album) addingAlbum = false;
			if (!done) return;
			const all = done === songs.length;
			toast(all ? `Added ${what} to the queue` : `Added ${done} of ${pluralize(songs.length, "song")} from ${what} to the queue`, { tone: all ? "success" : undefined });
			void untilAdded();
		},

		playFromQueue: async (track, position) => {
			if (jumpingThroughQueue() || position < 0 || position >= UP_NEXT_LENGTH) return;
			if (!canControl(get().state, "next")) {
				toast("Spotify doesn't allow skipping right now", { description: "It may be playing an ad." });
				return;
			}
			const gen = generation;
			const mine = { gen, stopped: false };
			jump = mine;
			// The Web API has no "skip to": one skip per song before this one.
			let skips = position + 1;
			const shown = cachedQueue();
			let counted = Date.now() - (shown?.dataUpdatedAt ?? 0) < QUEUE_FRESH_MS && !lacksAdded(shown?.data?.upcoming);
			let gone = false;
			const before = get().state;
			const paused = !before?.isPlaying;
			const takeBack = optimistic({ item: track, isPlaying: true, progressMs: 0, fetchedAt: Date.now() });
			updateQueue(track.uri, (upcoming) => upcoming.slice(nearest(upcoming, track.uri, position) + 1));
			let done = 0;
			const slow = window.setTimeout(() => rateLimited() && toast(`“${track.name}” plays in a moment`, { description: "Spotify asked Statsify to slow down." }), SLOW_MS);
			// Polls answered meanwhile are dropped (see refresh): they'd show the songs passed over.
			const run = withDevice(
				async (deviceId) => {
					if (!counted) {
						const now = await queueNow();
						counted = true;
						if (now) {
							const place = nearest(now.upcoming, track.uri, position);
							const plays = now.currentUri === track.uri;
							// It has started by itself since; unless it played already, and this is another copy of it.
							skips = plays && (before?.item?.uri !== track.uri || place < 0) ? 0 : place + 1;
							gone = !skips && !plays;
						}
					}
					// Counted outside, so a retry on another device carries on rather than starts over.
					for (; done < skips && gen === generation && !mine.stopped; done++) await api.next(deviceId);
					// A skip while paused can stay paused, and a song chosen here is to be heard.
					if (paused && !gone && gen === generation && !mine.stopped) await api.play({ deviceId }).catch(unlessPlaying);
				},
				{ command: pressed("skip") },
			).finally(() => {
				window.clearTimeout(slow);
				if (jump === mine) jump = null;
				invalidate("queue");
			});
			jumpDone = run.catch(() => undefined);
			const ok = await run;
			// Another list plays instead, and says so.
			if (gen !== generation || mine.stopped) return;
			if (ok && !gone) {
				queued = queued.slice(skips);
				jumpedFrom = before?.item && before.item.uri !== track.uri ? { uri: before.item.uri, at: Date.now() } : null;
				announce(`Playing ${track.name}`);
				scheduleRefresh(get);
			} else {
				if (gone) toast(`“${track.name}” isn't in the queue any more`, { description: "Up next shows what Spotify plays now." });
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
			look = null;
			pollsOut.clear();
			pendingSeek = null;
			playedUris = [];
			queued = [];
			added = null;
			addingAlbum = false;
			jumpedFrom = null;
			pollBeforeSkip = -1;
			refreshTimers.forEach((t) => window.clearTimeout(t));
			refreshTimers = [];
			set({ state: null, devices: [], issue: null, loaded: false, webDeviceId: null, webPlayerStatus: "off", webPlayerError: null, launching: false, error: null });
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
