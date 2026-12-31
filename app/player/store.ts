/**
 * Playback state and controls. Statsify is a remote control: music plays in a Spotify app (Spotify
 * Connect), its state is polled, and progress is worked out between polls.
 */
import { create } from "zustand";
import { errorMessage } from "../lib/errors";
import { pluralize } from "../lib/format";
import { announce, toast, useToasts } from "../lib/notify";
import { IS_DESKTOP, openExternal } from "../lib/platform";
import { sleep } from "../lib/sleep";
import { answeredAgain } from "../spotify/again";
import { AuthError, useAuth } from "../spotify/auth";
import { SpotifyError } from "../spotify/client";
import * as api from "../spotify/endpoints";
import { rateLimited } from "../spotify/pace";
import type { Device, PlaybackState, PlayerAction, RepeatState, Track } from "../spotify/types";
import { queryClient } from "../spotify/queries";
import { canAutostart, isComputer, startSpotifyHidden, type AutostartOutcome } from "./autostart";
import { commandOut, forgetCommands, inTurn, pressed, queueingSong, type Command } from "./commandOrder";
import { askAgain, changeShown, listPlayed, nearest, nextSong, reordered, resetQueue, shownQueue, skipsTo, songAdded, songsPassed, songStarted, untilAdded, UP_NEXT_LENGTH } from "./queue";

/** `no_spotify`: it isn't installed (desktop). `spotify_offline`: it was started but never came online. */
type PlayerIssue = "no_device" | "no_spotify" | "spotify_offline" | "premium" | "offline" | null;

/** All a song from the listening history has. */
type Queueable = Pick<Track, "uri" | "name"> & Partial<Pick<Track, "isLocal">>;

/** A press that starts a song, until a look at the player shows what plays. */
export interface Starting {
	by: "next" | "previous" | "play" | "list";
	/** Shown at once. Without it the control pressed shows that it is working. */
	song?: Track;
	/** When Spotify took it. */
	landedAt?: number;
	/** The name a screen reader has been told. */
	said?: string;
	/** Calls it off, while a device to play it on is being found. */
	cancel?: () => void;
}

interface PlayerStore {
	state: PlaybackState | null;
	/** The last such press. */
	starting: Starting | null;
	devices: Device[];
	issue: PlayerIssue;
	loaded: boolean;
	webDeviceId: string | null;
	webPlayerStatus: "off" | "starting" | "ready" | "unsupported";
	webPlayerError: string | null;
	/** Spotify is being started in the background (desktop). */
	launching: boolean;
	/** Why the last look at the player failed, until one succeeds. */
	error: unknown;
	refresh: () => Promise<void>;
	/** A routine poll: skipped while another look at the player is still out, and less often while Spotify can't be reached. */
	poll: () => Promise<void>;
	refreshDevices: () => Promise<Device[]>;
	togglePlay: () => Promise<void>;
	next: () => Promise<void>;
	previous: () => Promise<void>;
	seek: (ms: number) => Promise<void>;
	toggleShuffle: () => Promise<void>;
	cycleRepeat: () => Promise<void>;
	setVolume: (percent: number) => Promise<void>;
	/** Resolves false if Spotify refused. */
	transfer: (deviceId: string, play?: boolean, name?: string) => Promise<boolean>;
	playTracks: (tracks: Track[], startAt?: Track) => Promise<void>;
	/**
	 * From `offsetUri` or, for a song that is in it twice, from its place (`offsetPosition`, from 0).
	 * `song`: the one it starts with, where the caller knows it.
	 */
	playContext: (contextUri: string, options?: { offsetUri?: string; offsetPosition?: number; shuffle?: boolean; song?: Track }) => Promise<void>;
	playUris: (uris: string[], label?: string) => Promise<void>;
	/** Adds a song, or all of an album (`name`). */
	addToQueue: (tracks: Queueable | Queueable[], name?: string) => Promise<void>;
	/** Plays the song at `position` (from 0) in Up next by skipping to it, so what comes after it plays on. */
	playFromQueue: (track: Track, position: number) => Promise<void>;
	openSpotifyApp: () => Promise<void>;
	/** Desktop: starts Spotify hidden and makes it the active device, without playing. */
	startSpotify: () => Promise<boolean>;
	clearIssue: () => void;
	resetAll: () => void;
}

const REPEAT_CYCLE: RepeatState[] = ["off", "context", "track"];

/** Past this far into a song, Previous starts it again rather than going back a song. */
const RESTART_AFTER_MS = 3_000;

/** Further apart than two polls are while the window shows. */
const POLLED_MS = 7_000;

/** An older snapshot (the window was in the tray) is looked at again before a press that depends on it. */
const STALE_MS = 10_000;
/** How long such a press waits for that look. */
const FRESHEN_WAIT_MS = 1_500;

let refreshTimers: number[] = [];
/** Spotify's queue may still be the one from before a command, whatever other commands have followed it. */
let queueUnsettled = false;
/** The song a list, if that was the command, took over from: a queue about the one on show instead is the list's own. */
let listLeft: string | null | undefined;
function queueSettled(onShow = usePlayer.getState().state?.item?.uri): boolean {
	if (listLeft !== undefined && onShow && onShow !== listLeft && shownQueue()?.data?.currentUri === onShow) queueUnsettled = false;
	return !queueUnsettled;
}
/** Presses that wait for Spotify to start share that start; only the latest carries on. */
let launchWaiter = 0;
/** Bumped on every change of session, so that results from an older one are dropped. */
let generation = 0;
/**
 * The jump through the queue under way: another press would count its skips from the wrong song.
 * With its session, so one stuck on a request never holds up the next sign-in. `stopped`: a new list
 * is to play instead.
 */
let jump: { gen: number; stopped: boolean } | null = null;
/** An album is on its way into the queue, song by song. */
let addingAlbum = false;
/** Each song is a request of its own. */
const ADD_AT_ONCE = 50;
/** A jump says that it's under way when it takes longer than this. */
const SLOW_MS = 1_500;
/**
 * The songs the last jump, or a song shown at once, left: Spotify can still name them for a moment after.
 * "" stands for nothing.
 * `sure`: a jump counted its skips to the song on show, which Next only expects.
 */
let jumpedFrom: { uris: string[]; at: number; sure: boolean } | null = null;
const JUMP_SETTLE_MS = 3_000;
/** The press whose song was shown last. A refusal takes only that one back. */
let shownBy: Starting | null = null;
/** After this long, a look that names the same song means that it plays again. */
const SAME_SONG_MS = 1_000;
/** The time a song is held at 0:00 until Spotify takes it, as `fetchedAt` in the future. */
const HELD_MS = 3_600_000;
/** Until a jump ends, Spotify's queue lags behind what is shown. */
export const jumpingThroughQueue = () => jump?.gen === generation;
let jumpDone: Promise<unknown> = Promise.resolve();
/** The look at the player that a press on an old snapshot waits for (`STALE_MS`). */
let look: Promise<void> | null = null;
/** Whether a press has to wait, for a jump or for that look. */
const waiting = () => jumpingThroughQueue() || look !== null;
/** Presses that wait carry on in the order they were made. False if the session changed meanwhile. */
async function ready(): Promise<boolean> {
	const gen = generation;
	while (gen === generation && waiting()) await (jumpingThroughQueue() ? jumpDone : look);
	return gen === generation;
}
/** A new list ends the jump: its last skip reaches Spotify first, and no more follow. */
function readyForList(): Promise<boolean> {
	if (jump) jump.stopped = true;
	return ready();
}
/** Only moves forward: the wall clock can be set back, and every poll after would look older than the last press. */
const clock = () => performance.now();
/** When playback was last changed here: polls started earlier are out of date. */
let lastLocalChange = 0;
let pollSeq = 0;
let lastAppliedPoll = 0;
/** When the last look at the player was answered, by both clocks. */
let lastPoll = { at: Number.NEGATIVE_INFINITY, date: 0 };
/** `clock` can stand still while the computer sleeps, and the wall clock can be set back: the longer time counts. */
const sinceLastPoll = () => Math.max(clock() - lastPoll.at, Date.now() - lastPoll.date);
/**
 * The last poll started before the latest change of song went out or landed. Until a later one is
 * shown, the song on show is the one skipped from.
 */
let pollBeforeSkip = -1;
const markSkip = () => {
	pollBeforeSkip = pollSeq;
};
const skipUnseen = () => lastAppliedPoll <= pollBeforeSkip;
/** Whether the song on show is one a press should start, which no look has shown playing yet. */
export const songAwaited = () => jumpingThroughQueue() || skipUnseen();
const pollsOut = new Set<number>();
/** How many looks at the player in a row have failed, and when the last of them did. */
let unanswered = { times: 0, at: 0 };
/** Looked at every few seconds, a Spotify that is down would get three requests each time, and one that refuses would for good. */
const nextLookAt = () => (unanswered.times < 2 ? 0 : unanswered.at + Math.min(30_000, 5_000 * 2 ** (unanswered.times - 1)));
/** The last seek made here: for a few seconds after it, Spotify can still report the old position. */
let pendingSeek: { ms: number; at: number; uri: string | null } | null = null;
const SETTLE_MS = 3_000;
/**
 * Spotify reports the position a moment late. A poll less than this behind the time on show holds it
 * (`shownProgress`) rather than step it back.
 */
const HOLD_MS = 1_000;
const held = new WeakMap<PlaybackState, number>();

/** When a command last changed each of these (the device's volume): for as long, Spotify can report what was before it. */
let settledAt: Partial<Record<"isPlaying" | "shuffle" | "repeat" | "device", number>> = {};

/** What Spotify is known to do, for the fields a press on its way has changed on show: a refusal goes back to it. */
let confirmed: Partial<PlaybackState> = {};
const POSITION: (keyof PlaybackState)[] = ["progressMs", "fetchedAt"];
const NOTHING: PlaybackState = { device: null, isPlaying: false, progressMs: 0, shuffle: false, repeat: "off", item: null, context: null, fetchedAt: 0 };
/** What starting a list changes besides the song. What it lets be controlled isn't known yet. */
const startsList = (contextUri?: string): Partial<PlaybackState> => ({
	isPlaying: true,
	context: contextUri ? { type: contextUri.split(":")[1], uri: contextUri } : null,
	ad: undefined,
	disallows: undefined,
});
const pick = (from: Partial<PlaybackState>, keys: (keyof PlaybackState)[]): Partial<PlaybackState> => Object.fromEntries(keys.map((k) => [k, from[k]]));

/** What to play when Play is pressed with nothing loaded, set by `resume.ts` (which imports this module). */
let resumeFallback: ((state: PlaybackState | null) => Omit<api.PlayRequest, "deviceId"> | null) | null = null;
export function setResumeFallback(fn: typeof resumeFallback): void {
	resumeFallback = fn;
}

function dropSession(): void {
	generation++;
	unanswered = { times: 0, at: 0 };
	confirmed = {};
	settledAt = {};
	forgetCommands();
}

// At once: `resetAll` follows a render later, after a late result or its error toast could show.
useAuth.subscribe((s, prev) => {
	if (s.session !== prev.session) dropSession();
});

/** Whether Spotify would accept `action` now or, without one, any command (some devices take none). */
export function canControl(state: PlaybackState | null, action?: PlayerAction): boolean {
	return !state?.device?.isRestricted && !(action && state?.disallows?.[action]);
}

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** The new snapshot with its unchanged parts as they were, so views of those don't render on every poll. */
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

/** Spotify applies a command a moment after accepting it. `queue`: one that changes what plays next. */
function scheduleRefresh(get: () => PlayerStore, { queue = false } = {}) {
	queueUnsettled ||= queue;
	refreshTimers.forEach((t) => window.clearTimeout(t));
	refreshTimers = [450, 1600].map((ms) => window.setTimeout(() => void get().refresh(), ms));
	if (queueUnsettled)
		refreshTimers.push(
			window.setTimeout(() => {
				// What came before now can still be in the old order.
				if (!queueSettled()) reordered();
				queueUnsettled = false;
				queueChanged();
			}, 1600),
		);
}

const isDevices = (q: { queryKey: readonly unknown[] }) => q.queryKey[1] === "devices";
const saySong = (song: Track, playing = true) => announce(`${playing ? "Playing " : ""}${song.name} by ${song.artists[0]?.name ?? "unknown artist"}${playing ? "" : ", paused"}`);

const devicesChanged = () => void queryClient.invalidateQueries({ predicate: isDevices });

/** Asks for the queue again, unless a jump is under way: it asks when it ends. */
function queueChanged(): void {
	if (!jumpingThroughQueue()) void askAgain();
}

/** Whether what plays next may differ between two looks at the player. */
function movesQueue(before: PlaybackState | null, now: PlaybackState | null): boolean {
	const differs = (["shuffle", "repeat"] as const).some((k) => before?.[k] !== now?.[k]) || before?.item?.uri !== now?.item?.uri || before?.context?.uri !== now?.context?.uri;
	// The same song starting over: queued twice.
	return differs || Boolean(before && now && now.progressMs < RESTART_AFTER_MS + POLLED_MS && before.progressMs > now.progressMs + POLLED_MS);
}

function leftQueue(track: Track): void {
	toast(`“${track.name}” isn't in the queue any more`, { description: "Up next shows what Spotify plays now." });
}

/** Spotify refuses to play what a skip has already started. */
function unlessPlaying(err: unknown): void {
	if (!(err instanceof SpotifyError && err.code === "restricted")) throw err;
}

/** Shows a device as the active one before Spotify answers, for the picker. Returns the way back. */
function markPicked(deviceId: string): () => void {
	const before = queryClient.getQueriesData<Device[]>({ predicate: isDevices });
	void queryClient.cancelQueries({ predicate: isDevices });
	queryClient.setQueriesData<Device[]>({ predicate: isDevices }, (old) => old?.map((d) => ({ ...d, isActive: d.id === deviceId })));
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
	/** It means "play something", for which the desktop app may start Spotify hidden. */
	autostart?: boolean;
	/** Whether the state already is what the command asks for (see `failed`). */
	already?: (state: PlaybackState | null) => boolean;
	/** The press it is for, if that starts a song. */
	press?: Press;
	/** Told why Spotify refused, in place of a toast. */
	refused?: (why: string) => void;
}

interface Press {
	starting: Starting;
	show: (song: Track, update?: Partial<PlaybackState>) => void;
	done: (sent: boolean | null, name?: string) => void;
}

export const usePlayer = create<PlayerStore>()((set, get) => {
	/**
	 * Runs a command and, if Spotify has no active device, picks one and tries once more. Resolves
	 * false if it was refused, null if a newer press took its place.
	 */
	async function withDevice(action: (deviceId?: string | null) => Promise<unknown>, { command, autostart = false, already, press, refused }: CommandOptions): Promise<boolean | null> {
		const gen = generation;
		const changesSong = ["skip", "jump", "list"].includes(command.kind);
		const changesPlayer = command.kind !== "queue";
		if (changesPlayer) lastLocalChange = clock();
		if (["list", "shuffle", "repeat", "queue"].includes(command.kind)) {
			reordered();
			const played = "item" in confirmed ? confirmed.item : get().state?.item;
			listLeft = command.kind === "list" ? (played?.uri ?? null) : undefined;
		}
		// Marked as it goes out and again as it lands: a poll answered in between can show the song before.
		if (changesSong) {
			markSkip();
			// Previous, or a list, can go back to the song a jump left.
			if (!press?.starting.song) jumpedFrom = null;
		}
		const done = () => {
			if (changesPlayer) lastLocalChange = clock();
			if (changesSong) markSkip();
			if (changesSong && !press?.starting.song) jumpedFrom = null;
			// Another song can start the music, and a list set shuffle, without showing it first.
			if (changesSong) delete settledAt.isPlaying;
			if (command.kind === "shuffle") delete settledAt.shuffle;
			set({ issue: null });
			return true;
		};
		try {
			const sent = await inTurn(command, () => action(undefined));
			if (gen !== generation) return false;
			return sent ? done() : null;
		} catch (err) {
			if (!(err instanceof SpotifyError && err.code === "no_active_device")) return failed(err, gen, already, refused);
		}
		let cancelled = false;
		if (press)
			press.starting.cancel = () => {
				cancelled = true;
				press.done(false);
			};
		const device = await retryTarget(gen, autostart);
		if (press) delete press.starting.cancel;
		if (device === null || cancelled) return false;
		const target = device?.id;
		if (!target) {
			set({ issue: "no_device" });
			return false;
		}
		try {
			// In one turn: a device picked between the two would lose the music to this one.
			const sent = await inTurn(command, async () => {
				await api.transferPlayback(target, false);
				if (gen === generation) await action(target);
			});
			if (gen !== generation) return false;
			return sent ? done() : null;
		} catch (retryErr) {
			return failed(retryErr, gen, already, refused);
		}
	}

	/** Where to try a command again: undefined with nowhere to play, null to stop without a word. */
	async function retryTarget(gen: number, autostart: boolean): Promise<Device | undefined | null> {
		const devices = await get().refreshDevices().catch((): Device[] => []);
		if (gen !== generation) return null;
		const device = pickDevice(devices, get().webDeviceId);
		// Music belongs on this PC; a phone or speaker that happens to be online is only the fallback.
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

	async function launchInBackground(gen: number) {
		set({ launching: true });
		announce("Starting Spotify in the background");
		try {
			return await startSpotifyHidden(() => gen !== generation);
		} finally {
			if (gen === generation) set({ launching: false });
			devicesChanged();
		}
	}

	/**
	 * Says why Spotify refused a command, and shows its real state again. Resolves true when the
	 * refusal doesn't matter: Spotify refuses to pause what is already paused (`already`). Null when
	 * newer presses keep that from being known: they show the state once they're through.
	 */
	async function failed(err: unknown, gen: number, already?: CommandOptions["already"], refused?: CommandOptions["refused"]): Promise<boolean | null> {
		if (gen !== generation || (err instanceof AuthError && err.code === "cancelled")) return false;
		const say = (title: string, description: string) => (refused ? refused(`${title}. ${description}`) : toast(title, { description, tone: "error" }));
		// The change didn't happen, so no poll is too old to show.
		lastLocalChange = 0;
		settledAt = {};
		jumpedFrom = null;
		const code = err instanceof SpotifyError ? err.code : null;
		if (code === "restricted") {
			const shown = lastAppliedPoll;
			await get().refresh();
			if (gen !== generation) return false;
			const looked = lastAppliedPoll !== shown;
			// Another press since, or one still out, for which the look was dropped.
			if (already && (lastLocalChange || (!looked && !get().error))) return null;
			// Without Spotify's answer, what's on show is the press itself.
			if (looked && already?.(get().state)) return true;
			// For a device that takes no commands at all, the player bar has a notice.
			if (canControl(get().state)) say("Not available on this device", "Spotify doesn't allow that control there right now.");
			return false;
		}
		if (code === "premium_required") set({ issue: "premium" });
		else if (code === "no_active_device") set({ issue: "no_device" });
		else if (code === "network") set({ issue: "offline" });
		else {
			const { title, detail } = errorMessage(err);
			say(title, detail);
		}
		void get().refresh().then(() => {
			// Its notice goes with the first answer, too soon to say why the press did nothing.
			if (code === "network" && gen === generation && get().issue === null)
				say("Couldn't reach Spotify for a moment", "That may not have gone through. Try again.");
		});
		return false;
	}

	/**
	 * Shows a change before Spotify confirms it. Pass the returned function the command's result: refused,
	 * it takes back what neither a newer press nor Spotify has changed since.
	 */
	function optimistic(update: Partial<PlaybackState>): (sent: boolean | null) => void {
		lastLocalChange = clock();
		const before = get().state ?? (update.item ? NOTHING : null);
		if (!before) return () => undefined;
		const gen = generation;
		const keys = Object.keys(update) as (keyof PlaybackState)[];
		confirmed = { ...pick(before, keys), ...confirmed };
		// The time on show stays held (`HOLD_MS`) unless this moves it.
		const moved = keys.some((k) => k === "progressMs" || k === "fetchedAt" || k === "item");
		const change = (from: PlaybackState, to: PlaybackState) => {
			const hold = held.get(from);
			if (hold !== undefined && !moved) held.set(to, hold);
			set({ state: to });
		};
		change(before, { ...before, ...update });
		return (sent) => {
			const now = get().state;
			if (sent === null || gen !== generation || !now) return;
			// A position is only right with the time it was taken at.
			const onShow = (k: keyof PlaybackState) => (POSITION.includes(k) ? POSITION : [k]).every((part) => now[part] === update[part]);
			// Spotify has said what it does since, unless a value is still kept here.
			const [mine, newer] = [true, false].map((shown) => keys.filter((k) => k in confirmed && onShow(k) === shown));
			if (sent) {
				confirmed = { ...confirmed, ...pick(update, newer) };
				// What Spotify has replaced since isn't this press's to keep.
				Object.assign(settledAt, Object.fromEntries(keys.filter(onShow).map((k) => [k, clock()])));
			} else if (mine.length) change(now, { ...now, ...pick(confirmed, mine) });
			mine.forEach((k) => delete confirmed[k]);
		};
	}

	/** Notes a press that starts a song. `done` takes the command's result; the next look says what plays. */
	function begin(by: Starting["by"]): Press {
		const gen = generation;
		const starting: Starting = { by };
		let settle: ReturnType<typeof optimistic> | null = null;
		let left: string | undefined;
		let again: typeof pendingSeek = null;
		set({ starting });
		return {
			starting,
			show: (song, update) => {
				// A newer press, made while this one waited, has the say.
				if (settle || gen !== generation || get().starting !== starting) return;
				left = get().state?.item?.uri;
				shownBy = starting;
				starting.song = song;
				// The same song once more: Spotify can still report how far the first had got.
				if (left === song.uri) pendingSeek = again = { ms: 0, at: clock(), uri: left };
				markSkip();
				settle = optimistic({ ...update, item: song, progressMs: 0, fetchedAt: Date.now() + HELD_MS });
			},
			done: (sent, name) => {
				if (gen !== generation) return;
				const latest = get().starting === starting;
				if (!sent) {
					if (settle && shownBy === starting) {
						shownBy = null;
						settle(false);
						if (!get().state?.item && !get().state?.device) set({ state: null });
					}
					if (again && pendingSeek === again) pendingSeek = null;
					const newest = get().starting;
					if (latest) set({ starting: null });
					else if (settle && by === "next" && newest?.by === "next") {
						// It counted on this one: Spotify is a song behind what's on show.
						delete newest.song;
						set({ starting: newest });
					}
					return;
				}
				starting.landedAt = clock();
				if (again) again.at = clock();
				if (name && latest) announce(`Playing ${name}`);
				starting.said = name;
				if (!settle) return;
				settle(true);
				const now = get().state;
				const recent = jumpedFrom && clock() - jumpedFrom.at < JUMP_SETTLE_MS ? jumpedFrom.uris : [];
				const newest = get().starting;
				// Previous, say, pressed since, can go back to the song this one left.
				if (!newest || newest.song) jumpedFrom = { uris: [...recent, left ?? ""].filter((uri) => uri !== now?.item?.uri), at: clock(), sure: false };
				if (!now?.item || shownBy !== starting || now.item.uri !== starting.song?.uri) return;
				if (now.fetchedAt > Date.now()) set({ state: { ...now, fetchedAt: Date.now() } });
				// Next can start music that was paused.
				if (!now.isPlaying) return;
				saySong(now.item);
				starting.said = now.item.name;
			},
		};
	}

	/** Whether what plays isn't known, because the first look at the player failed. */
	const unknown = () => !get().state && Boolean(get().error);

	/** Looks at the player again first if the snapshot is old (or `outdated`), unless offline. */
	function freshen(outdated = false): void {
		if (waiting() || !get().loaded || (get().issue === "offline" && !unknown()) || (!outdated && sinceLastPoll() < STALE_MS)) return;
		let timer = 0;
		const enough = new Promise<void>((resolve) => (timer = window.setTimeout(resolve, FRESHEN_WAIT_MS)));
		look = Promise.race([get().refresh(), enough]).finally(() => {
			window.clearTimeout(timer);
			look = null;
		});
	}

	return {
		state: null,
		starting: null,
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
			const startedAt = clock();
			pollsOut.add(seq);
			try {
				const state = await api.getPlaybackState();
				if (gen === generation) {
					unanswered = { times: 0, at: 0 };
					if (get().error) answeredAgain();
				}
				// Spotify measured the position partway through the round trip.
				const answeredAt = clock();
				const measuredAt = answeredAt - Math.min(400, Math.max(0, (answeredAt - startedAt) / 2));
				if (state) state.fetchedAt = Date.now() - (answeredAt - measuredAt);
				// From an older session, older than what's on show, or from before the latest change here.
				if (gen !== generation || seq < lastAppliedPoll || startedAt < lastLocalChange || commandOut() || jumpingThroughQueue()) return;
				const { starting } = get();
				// Nothing plays while a device is being found for the song on show.
				if (starting?.cancel && starting.song) return;
				if (jumpedFrom?.uris.includes(state?.item?.uri ?? "") && startedAt - jumpedFrom.at < JUMP_SETTLE_MS) return;
				if (state?.item && (starting?.song || state.item.uri !== get().state?.item?.uri)) songStarted(state.item.uri);
				if (state && pendingSeek && measuredAt - pendingSeek.at < SETTLE_MS && (state.item?.uri ?? null) === pendingSeek.uri) {
					const expected = pendingSeek.ms + (state.isPlaying ? measuredAt - pendingSeek.at : 0);
					// Past its end, the song has started again (on repeat, or queued twice).
					const ended = expected >= (state.item?.durationMs ?? Number.POSITIVE_INFINITY);
					if (!ended && Math.abs(state.progressMs - expected) > 2_500) state.progressMs = Math.max(0, Math.round(expected));
					else pendingSeek = null;
				}
				const onShow = get().state;
				const settling = (["isPlaying", "shuffle", "repeat", "device"] as const).filter((k) => startedAt - (settledAt[k] ?? Number.NEGATIVE_INFINITY) < SETTLE_MS);
				if (state && onShow) Object.assign(state, pick(onShow, settling.filter((k) => k !== "device" || state.device?.id === onShow.device?.id)));
				// Even with the same song on show: queued twice, it's the other copy.
				const skipped = skipUnseen() && !jumpedFrom?.sure;
				lastAppliedPoll = seq;
				lastPoll = { at: clock(), date: Date.now() };
				confirmed = {};
				const shown = get().state;
				const next = reuseUnchanged(shown, state);
				if (shown?.isPlaying && next?.isPlaying && shown.item?.uri === next.item?.uri) {
					const now = Date.now();
					const before = shownProgress(shown, now);
					const after = liveProgress(next, now);
					if (before > after && before - after < HOLD_MS) held.set(next, before);
				}
				if (skipped || movesQueue(shown, next)) queueChanged();
				if ((["shuffle", "repeat"] as const).some((k) => shown?.[k] !== next?.[k]) || shown?.context?.uri !== next?.context?.uri) reordered();
				const over = starting?.landedAt !== undefined && (starting.song || shown?.item?.uri !== next?.item?.uri || startedAt - starting.landedAt > SAME_SONG_MS);
				if (over && next?.item && next.item.name !== starting.said) saySong(next.item, next.isPlaying);
				// Its command unanswered for long, the song on show isn't the one it starts.
				if (starting && !over && next?.item?.uri !== starting.song?.uri) delete starting.song;
				set({ state: next, loaded: true, error: null, issue: get().issue === "offline" ? null : get().issue, starting: over ? null : starting });
			} catch (err) {
				if (gen !== generation || seq < lastAppliedPoll) return;
				const code = err instanceof SpotifyError ? err.code : null;
				// Requests already wait out a limit.
				if (code !== "rate_limited") unanswered = { times: unanswered.times + 1, at: clock() };
				// Any answer, a refusal too, means the connection works.
				const online = code !== null && code !== "network" && get().issue === "offline";
				set({ loaded: true, error: err, issue: code === "network" ? "offline" : online ? null : get().issue });
				if (get().starting?.landedAt !== undefined) set({ starting: null });
			} finally {
				pollsOut.delete(seq);
			}
		},

		poll: async () => {
			if (pollsOut.size === 0 && clock() >= nextLookAt()) await get().refresh();
		},

		refreshDevices: async () => {
			const gen = generation;
			const devices = await api.getDevices();
			if (gen === generation) set({ devices });
			return devices;
		},

		togglePlay: async () => {
			const off = get().starting;
			// Pause, while a device is being found for the song on show: it isn't to start.
			if (off?.cancel && off.song && get().state?.isPlaying) return off.cancel();
			const blind = unknown();
			freshen();
			// With nothing on show to change, or not yet.
			const press = look || !get().state?.item ? begin("play") : undefined;
			if (look && !(await ready())) return;
			const s = get().state;
			// Play was pressed, and music turns out to be playing.
			if (!canControl(s) || (blind && s?.isPlaying)) return press?.done(false);
			const playing = Boolean(s?.isPlaying);
			const now = Date.now();
			const resume = playing ? null : (resumeFallback?.(s) ?? null);
			const progress = s ? (resume?.positionMs ?? (playing ? liveProgress(s, now) : s.progressMs)) : 0;
			const settle = optimistic({ isPlaying: !playing, progressMs: progress, fetchedAt: now });
			const named = playing || Boolean(s?.item);
			if (named) press?.done(false);
			// The skips still to go would start it playing again.
			if (waiting() && !(await ready())) return;
			const ok = await withDevice((deviceId) => (playing ? api.pause(deviceId) : api.play({ deviceId, ...resume })), {
				command: pressed("toggle", resume ? undefined : !playing),
				autostart: !playing,
				// Paused (or playing) already, on another device a moment ago.
				already: (state) => !resume && Boolean(state?.isPlaying) !== playing,
				press: named ? undefined : press,
			});
			settle(ok);
			if (!named) press?.done(ok);
			if (!ok) return;
			if (!playing && s?.item) saySong(s.item);
			scheduleRefresh(get);
		},

		next: async () => {
			const before = get().starting;
			const press = begin("next");
			freshen();
			if (waiting() && !(await ready())) return;
			const s = get().state;
			if (!canControl(s, "next")) {
				press.done(false);
				return announce("Spotify doesn't allow skipping right now");
			}
			// After Previous, say, the song on show may be the one it left.
			const known = !skipUnseen() || Boolean(before?.song || jumpedFrom?.sure);
			// Past its end, the next one has started by itself.
			const song = known && queueSettled(s?.item?.uri) && s?.item && liveProgress(s) < s.item.durationMs ? nextSong(s) : null;
			if (song) press.show(song);
			const ok = await withDevice((deviceId) => api.next(deviceId), { command: pressed("skip"), autostart: true, press });
			press.done(ok);
			if (ok) scheduleRefresh(get);
		},

		previous: async () => {
			const press = begin("previous");
			freshen();
			if (waiting() && !(await ready())) return;
			const s = get().state;
			// Just after a skip, the song on show isn't the one playing: what it allows says nothing.
			const unseen = skipUnseen();
			const back = unseen ? canControl(s) : canControl(s, "previous");
			const restart = canControl(s, "seek");
			const at = liveProgress(s);
			if (!back && !restart) {
				press.done(false);
				return announce("Spotify doesn't allow going back right now");
			}
			// As in Spotify's own apps, which refuse a skip back from the first song of a playlist.
			if (s?.item && !unseen && restart && (!back || at > RESTART_AFTER_MS)) {
				press.done(false);
				await get().seek(0);
				const now = get().state;
				if (now?.item === s.item && liveProgress(now) < at) saySong(s.item, now.isPlaying);
				return;
			}
			const ok = await withDevice(
				async (deviceId) => {
					try {
						await api.previous(deviceId);
					} catch (err) {
						if (!(err instanceof SpotifyError && err.code === "restricted")) throw err;
						await api.seek(0);
					}
				},
				{ command: pressed("skip"), autostart: true, press },
			);
			press.done(ok);
			if (ok) scheduleRefresh(get);
		},

		seek: async (ms) => {
			const s = get().state;
			if (!canControl(s, "seek")) return announce("Spotify doesn't allow seeking right now");
			const mine = { ms, at: clock(), uri: s?.item?.uri ?? null };
			pendingSeek = mine;
			let settle = optimistic({ progressMs: ms, fetchedAt: Date.now() });
			if (jumpingThroughQueue()) {
				if (!(await ready())) return;
				// Spotify only moves there now, and the song the jump landed on starts from there.
				mine.at = clock();
				settle = optimistic({ progressMs: ms, fetchedAt: Date.now() });
			}
			const ok = await withDevice(
				async () => {
					mine.at = clock();
					try {
						await api.seek(ms);
					} catch (err) {
						// The position Spotify reports is the real one, from the next look on.
						if (pendingSeek === mine) pendingSeek = null;
						throw err;
					}
				},
				{ command: pressed("seek") },
			);
			settle(ok);
			if (ok) scheduleRefresh(get);
		},

		toggleShuffle: async () => {
			if (waiting() && !(await ready())) return;
			const s = get().state;
			if (!canControl(s, "shuffle")) return;
			const next = !s?.shuffle;
			const settle = optimistic({ shuffle: next });
			const ok = await withDevice(() => api.setShuffle(next), { command: pressed("shuffle"), already: (state) => state?.shuffle === next });
			settle(ok);
			if (!ok) return;
			announce(next ? "Shuffle on" : "Shuffle off");
			queueChanged();
			scheduleRefresh(get, { queue: true });
		},

		cycleRepeat: async () => {
			const s = get().state;
			// Skips a mode Spotify refuses for this item.
			const modes = REPEAT_CYCLE.filter((r) => r === "off" || canControl(s, r === "context" ? "repeatContext" : "repeatTrack"));
			if (modes.length === 1 || !canControl(s)) return;
			const current = s?.repeat ?? "off";
			const next = modes[(modes.indexOf(current) + 1) % modes.length];
			const settle = optimistic({ repeat: next });
			const ok = await withDevice(() => api.setRepeat(next), { command: pressed("repeat"), already: (state) => state?.repeat === next });
			settle(ok);
			if (!ok) return;
			announce(next === "off" ? "Repeat off" : next === "track" ? "Repeat one" : "Repeat all");
			queueChanged();
			scheduleRefresh(get, { queue: true });
		},

		setVolume: async (percent) => {
			const s = get().state;
			if (!canControl(s)) return;
			const settle = s?.device ? optimistic({ device: { ...s.device, volumePercent: percent } }) : null;
			const ok = await withDevice(() => api.setVolume(percent), { command: pressed("volume") });
			settle?.(ok);
		},

		transfer: async (deviceId, playNow = true, name) => {
			const gen = generation;
			lastLocalChange = clock();
			const label = name ?? get().devices.find((d) => d.id === deviceId)?.name;
			const undo = markPicked(deviceId);
			try {
				// False: another device was picked since.
				if (!(await inTurn(pressed("device"), () => api.transferPlayback(deviceId, playNow))) || gen !== generation) return false;
				lastLocalChange = clock();
				settledAt = {};
				set({ issue: null });
				if (label) toast(playNow ? `Playing on ${label}` : `Ready to play on ${label}`, { tone: "success", logAs: "Playback moved to another device" });
				scheduleRefresh(get);
				return true;
			} catch (err) {
				if (gen === generation) undo();
				// It has gone offline since the list was loaded.
				if (err instanceof SpotifyError && err.code === "not_found" && gen === generation) {
					lastLocalChange = 0;
					toast(`${label ?? "That device"} isn't online any more`, { description: "Open Spotify on it, or choose another device.", tone: "error", logAs: "The device isn't online any more" });
					return false;
				}
				return Boolean(await failed(err, gen));
			} finally {
				devicesChanged();
			}
		},

		playTracks: async (tracks, startAt) => {
			const playable = tracks.filter((t) => t.uri && !t.isLocal);
			// The Web API plays no local files.
			if (!playable.length || startAt?.isLocal) return;
			const press = begin("list");
			const show = () => press.show(startAt ?? playable[0], startsList());
			// Not before a look that another press waits for, and goes by.
			if (!look) show();
			if (waiting() && !(await readyForList())) return;
			show();
			// 100 at most per request: a window around the chosen song.
			const place = startAt ? playable.indexOf(startAt) : 0;
			const startIndex = place >= 0 ? place : Math.max(0, playable.findIndex((t) => t.id === startAt?.id));
			const windowStart = Math.max(0, Math.min(startIndex - 10, playable.length - 100));
			const uris = playable.slice(windowStart, windowStart + 100).map((t) => t.uri);
			const target = startAt?.uri ?? uris[0];
			// By its link, Spotify would start a song that is in the list twice from the first one.
			const position = startIndex - windowStart;
			const offset = uris.indexOf(target) < position ? { position } : { uri: target };
			const ok = await withDevice((deviceId) => api.play({ deviceId, uris, offset }), { command: pressed("list"), autostart: true, press });
			press.done(ok);
			if (!ok) return;
			listPlayed(uris);
			scheduleRefresh(get, { queue: true });
		},

		playContext: async (contextUri, { offsetUri, offsetPosition, shuffle, song } = {}) => {
			const press = begin("list");
			const show = () => song && press.show(song, startsList(contextUri));
			if (!look) show();
			if (waiting() && !(await readyForList())) return;
			show();
			const command = pressed("list");
			// What plays now (a podcast) may refuse shuffle, which the list will take once it plays.
			const s = get().state;
			const afterwards = shuffle !== undefined && canControl(s) && !canControl(s, "shuffle");
			// Shuffle refused (no Premium, offline), the play would be too.
			if (shuffle !== undefined && !afterwards && (await withDevice(() => api.setShuffle(shuffle), { command: pressed("shuffle"), autostart: true })) === false) return press.done(false);
			const offset = offsetPosition !== undefined ? { position: offsetPosition } : offsetUri ? { uri: offsetUri } : undefined;
			const ok = await withDevice((deviceId) => api.play({ deviceId, contextUri, offset }), { command, autostart: true, press });
			press.done(ok);
			if (!ok) return;
			if (afterwards) await withDevice(() => api.setShuffle(shuffle), { command: pressed("shuffle") });
			scheduleRefresh(get, { queue: true });
		},

		playUris: async (uris, label) => {
			const valid = uris.filter((u) => /^spotify:track:[A-Za-z0-9]+$/.test(u)).slice(0, 100);
			if (!valid.length) return;
			const press = begin("list");
			if (waiting() && !(await readyForList())) return;
			const ok = await withDevice((deviceId) => api.play({ deviceId, uris: valid }), { command: pressed("list"), autostart: true, press });
			press.done(ok, label);
			if (!ok) return;
			listPlayed(valid);
			scheduleRefresh(get, { queue: true });
		},

		addToQueue: async (tracks, name) => {
			const all = [tracks].flat().filter((t) => t.uri && !t.isLocal);
			const songs = all.slice(0, ADD_AT_ONCE);
			const last = songs[songs.length - 1];
			if (!last) return;
			const gen = generation;
			const what = `“${name ?? last.name}”`;
			const album = songs.length > 1;
			if (album && addingAlbum) {
				toast("Still adding songs to the queue", { description: "Add these once they're in." });
				return;
			}
			addingAlbum ||= album;
			// At once, and put right if Spotify refuses.
			const said = album
				? toast(`Adding ${what} to the queue`, { description: `${pluralize(songs.length, "song")}, one at a time.` })
				: toast(`Added ${what} to the queue`, { tone: "success" });
			let why: string | undefined;
			let done = 0;
			// One at a time, as Spotify takes them, and each in its own turn, so a Pause isn't held up.
			for (const { uri } of songs) {
				if (waiting() && !(await ready())) break;
				const add = async () => {
					await api.addToQueue(uri);
					// Before the next command's turn: a jump counts its skips on a queue that has the song.
					if (gen === generation) songAdded(uri, ++done);
				};
				if (!(await withDevice(add, { command: pressed("queue"), refused: (reason) => (why = reason) }))) break;
			}
			if (gen !== generation) return;
			if (album) addingAlbum = false;
			if (album || !done) useToasts.getState().dismiss(said);
			// A notice under the player says why when there's no reason here.
			if (!done) return void toast(`${what} wasn't added to the queue`, { description: why, tone: "error" });
			if (album && done === all.length) toast(`Added ${what} to the queue`, { tone: "success" });
			else if (album && done === songs.length) toast(`Added the first ${done} songs from ${what} to the queue`, { description: `Statsify adds up to ${ADD_AT_ONCE} at once.`, tone: "success" });
			else if (album) toast(`Added ${done} of ${pluralize(songs.length, "song")} from ${what} to the queue`, { description: why });
			void untilAdded(() => gen !== generation || jumpingThroughQueue());
		},

		playFromQueue: async (track, position) => {
			if (jumpingThroughQueue() || position >= UP_NEXT_LENGTH) return;
			if (position < 0) return leftQueue(track);
			if (!canControl(get().state, "next")) {
				// The player bar's notice explains a device that no app can control.
				toast("Spotify doesn't allow skipping right now", { description: canControl(get().state) ? "It may be playing an ad." : undefined });
				return;
			}
			// The skips are counted from the song on show, which just after Next is the one left.
			freshen(skipUnseen() && !jumpedFrom?.sure);
			const lastJump = jumpDone;
			// A row chosen while another one waited comes to nothing, as during a jump.
			if (waiting() && (!(await ready()) || jumpDone !== lastJump)) return;
			const gen = generation;
			const mine = { gen, stopped: false };
			jump = mine;
			const before = get().state;
			const paused = !before?.isPlaying;
			const skipped = skipUnseen() && !jumpedFrom?.sure;
			const left = skipped || (!paused && liveProgress(before) >= (before.item?.durationMs ?? Number.POSITIVE_INFINITY));
			// Then, or with a song on its way into the queue, the list on show can't be counted on.
			const shown = skipped || queueingSong() ? undefined : shownQueue();
			// The song on show, and the control that shows it is working, are the jump's now.
			shownBy = null;
			set({ starting: null });
			const settle = optimistic({ item: track, isPlaying: true, progressMs: 0, fetchedAt: Date.now() });
			changeShown(track.uri, (upcoming) => upcoming.slice(nearest(upcoming, track.uri, position) + 1));
			/** Null once the song turns out to have left the queue. */
			let skips: number | null = null;
			let done = 0;
			const slow = window.setTimeout(() => gen === generation && rateLimited() && toast(`“${track.name}” plays in a moment`, { description: "Spotify asked Statsify to slow down." }), SLOW_MS);
			const run = withDevice(
				async (deviceId) => {
					skips = await skipsTo(track, position, { playing: before?.item ?? null, left, shown });
					const wanted = () => skips !== null && gen === generation && !mine.stopped;
					// `done` outlives a retry on another device, which carries on from there.
					for (; wanted() && done < (skips ?? 0); done++) await api.next(deviceId);
					// A skip while paused can stay paused.
					if (paused && wanted()) await api.play({ deviceId }).catch(unlessPlaying);
				},
				{ command: pressed("jump") },
			).finally(() => {
				window.clearTimeout(slow);
				if (jump === mine) jump = null;
				queueChanged();
			});
			jumpDone = run.catch(() => undefined);
			const ok = await run;
			// Stopped by a list, which says so itself.
			if (gen !== generation || mine.stopped) return;
			settle(ok && skips !== null);
			if (ok && skips !== null) {
				songsPassed(skips);
				jumpedFrom = before?.item && before.item.uri !== track.uri ? { uris: [before.item.uri], at: clock(), sure: true } : null;
				announce(`Playing ${track.name}`);
				scheduleRefresh(get);
			} else {
				if (ok) leftQueue(track);
				// Some of the skips may have been carried out.
				void get().refresh();
			}
		},

		openSpotifyApp: async () => {
			const gen = generation;
			await openExternal("spotify:");
			// Spotify takes a few seconds to register as a Connect device.
			for (let i = 0; i < 8; i++) {
				await sleep(1_500);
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
			dropSession();
			lastLocalChange = 0;
			lastPoll = { at: Number.NEGATIVE_INFINITY, date: 0 };
			look = null;
			pollsOut.clear();
			pendingSeek = null;
			resetQueue();
			addingAlbum = false;
			jumpedFrom = null;
			shownBy = null;
			pollBeforeSkip = -1;
			refreshTimers.forEach((t) => window.clearTimeout(t));
			refreshTimers = [];
			queueUnsettled = false;
			listLeft = undefined;
			set({ state: null, starting: null, devices: [], issue: null, loaded: false, webDeviceId: null, webPlayerStatus: "off", webPlayerError: null, launching: false, error: null });
		},
	};
});

/** The progress now, worked out from the snapshot. */
export function liveProgress(state: PlaybackState | null, now = Date.now()): number {
	if (!state) return 0;
	const elapsed = state.isPlaying ? Math.max(0, now - state.fetchedAt) : 0;
	return Math.min(state.progressMs + elapsed, state.item?.durationMs ?? Number.POSITIVE_INFINITY);
}

/** The position to show: `liveProgress`, but never a moment behind what was on show (`HOLD_MS`). */
export function shownProgress(state: PlaybackState | null, now = Date.now()): number {
	const live = liveProgress(state, now);
	const hold = state ? held.get(state) : undefined;
	return hold !== undefined && hold > live ? hold : live;
}
