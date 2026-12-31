/**
 * What Statsify knows beyond Spotify's answers for the queue, which lag a moment behind, don't mark
 * the songs queued by hand, and can go round a short list again.
 */
import { sleep } from "../lib/sleep";
import { getQueue } from "../spotify/endpoints";
import { cachedOrder, queryClient, queueKey } from "../spotify/queries";
import type { PlaybackState, Queue, Track } from "../spotify/types";

/** Spotify lists at most 20. */
export const UP_NEXT_LENGTH = 20;
/** After this long, a song may have ended or been queued on a phone. */
const FRESH_MS = 1_000;
/** The waits between looks for a song just added. */
const LAG_WAITS = [0, 800, 1_600, 3_200];
/** After this long, a queue without that song is taken as it is. */
const ADDED_WITHIN_MS = 7_000;
/** Older than this, the queue on hand may not say what Next plays: one on show is asked for every 30 s. */
const ON_HAND_MS = 60_000;
/** How long a tap waits for an answer to count its skips on. */
const ANSWER_WAIT_MS = 1_500;

/** The songs played last, in order, when they weren't a playlist or album. */
let playedUris: string[] = [];
/** The songs queued from here that haven't played yet. */
let queued: string[] = [];
/** The song queued last, and how many of it the queue should hold by now. */
let added: { uri: string; times: number; at: number } | null = null;

/** When what plays next was last put in another order (shuffle, a list, a song queued). */
let reorderedAt = 0;
export const reordered = () => void (reorderedAt = Date.now());

export const lastPlayedUris = (): readonly string[] => playedUris;
export const queuedHere = (): readonly string[] => queued;

export function listPlayed(uris: string[]): void {
	playedUris = uris;
}

/** Takes it, and those queued before it, out of the queue. */
export function songStarted(uri: string): void {
	queued = queued.slice(queued.indexOf(uri) + 1);
	if (added?.uri === uri) added = null;
}

export function songsPassed(count: number): void {
	queued = queued.slice(count);
	added = null;
}

export function resetQueue(): void {
	playedUris = [];
	queued = [];
	added = null;
	reorderedAt = 0;
}

/** With when Spotify gave it. */
export const shownQueue = () => queryClient.getQueryState<Queue>(queueKey());

/** At once where the queue is on show, otherwise when it next is. */
export const askAgain = () => queryClient.invalidateQueries({ queryKey: queueKey(), refetchType: document.visibilityState === "hidden" ? "none" : "active" });

/** Changes the queue on show before Spotify is asked again. */
export function changeShown(currentUri: string, change: (upcoming: Track[]) => Track[]): void {
	// An answer on its way predates the change. Cancelling puts the cache back at once, not when the
	// promise settles, so the change below holds.
	void queryClient.cancelQueries({ queryKey: queueKey() });
	queryClient.setQueryData<Queue>(queueKey(), (old) => old && { ...old, upcoming: change(old.upcoming), currentUri, currentLinkedFrom: undefined });
}

/** Spotify has taken a song: the `nth` (from 1) of those added together. */
export function songAdded(uri: string, nth: number): void {
	queued = [...queued, uri];
	const shown = shownQueue()?.data;
	// Songs added push as many out of a full answer, copies of this one among them.
	const staying = shown?.upcoming.slice(0, shown.full ? -nth : undefined) ?? [];
	// Past the end of what Spotify lists, it can't be waited for.
	added = queued.length > UP_NEXT_LENGTH ? null : { uri, times: staying.filter((t) => t.uri === uri).length + 1, at: Date.now() };
}

/** Whether an answer predates the song added a moment ago. */
const lacksAdded = ({ upcoming }: Queue) =>
	added !== null && Date.now() - added.at < ADDED_WITHIN_MS && upcoming.filter((t) => t.uri === added?.uri).length < added.times;

/** Asks for the queue on show until it has the song added last, or `ended` says to stop. */
export async function untilAdded(ended: () => boolean): Promise<void> {
	const mine = added;
	for (const wait of LAG_WAITS) {
		if (wait) await sleep(wait);
		// Another song was added since, which has a look of its own.
		if (ended() || added !== mine) return;
		await askAgain();
		const shown = shownQueue()?.data;
		if (!shown || !lacksAdded(shown)) return;
	}
}

/** With one more look if a song just added isn't in it. Null if Spotify doesn't answer in time. */
async function queueNow(): Promise<Queue | null> {
	for (const wait of LAG_WAITS.slice(0, 2)) {
		if (wait) await sleep(wait);
		const now = await Promise.race([getQueue().catch(() => null), sleep(ANSWER_WAIT_MS).then(() => null)]);
		if (!now || !lacksAdded(now) || wait) return now;
	}
	return null;
}

/** The song's own link and that of the one it stands in for (another copy, for the account's country). */
const linksOf = (song: Track | null | undefined) => [song?.uri, song?.linkedFromUri].filter((uri) => uri !== undefined);

export const follows = (queue: Queue, playing: Track | null | undefined) =>
	queue.currentUri === null || [queue.currentUri, queue.currentLinkedFrom].some((uri) => uri && linksOf(playing).includes(uri));

/** The place of the song playing in an answer from before it started, or -1. */
export const placeOf = (queue: Queue, playing: Track | null | undefined) => queue.upcoming.findIndex((t) => linksOf(playing).includes(t.uri));

/** The place of a song nearest to where it was shown, or -1. */
export function nearest(upcoming: Track[], uri: string, position: number): number {
	const places = upcoming.flatMap((t, i) => (t.uri === uri ? [i] : []));
	return places.sort((a, b) => Math.abs(a - position) - Math.abs(b - position))[0] ?? -1;
}

/** An answer that is behind has the song playing this near the front. Further on, the list has come round again. */
const BEHIND_BY = 3;

interface From {
	/** The song on show when `track` was chosen. */
	playing: Track | null;
	/** It has run its time, or been skipped from: an answer that names another song isn't behind. */
	left: boolean;
	shown: ReturnType<typeof shownQueue>;
}

/**
 * How many skips play `track`, shown at `position` after the song playing (the Web API has no "skip
 * to"): 0 when it plays by now, null when it has left the queue.
 */
export async function skipsTo(track: Track, position: number, { playing, left, shown }: From): Promise<number | null> {
	if (shown?.data && Date.now() - shown.dataUpdatedAt < FRESH_MS && follows(shown.data, playing) && !lacksAdded(shown.data)) {
		// Not found, it may have come after the press, which waited for a look at the player.
		const place = nearest(shown.data.upcoming, track.uri, position);
		if (place >= 0) return place + 1;
	}
	const now = await queueNow();
	if (!now) return position + 1;
	const place = placeOf(now, playing);
	const behind = !left && !follows(now, playing) && place >= 0 && place < BEHIND_BY;
	const plays = !behind && now.currentUri === track.uri;
	// It has started by itself since, unless it played already and this is another copy of it.
	if (plays && playing?.uri !== track.uri) return 0;
	const found = nearest(behind ? now.upcoming.slice(place + 1) : now.upcoming, track.uri, position);
	if (found >= 0) return found + 1;
	return plays ? 0 : null;
}

/** The song Next plays, or null where the queue on hand can't say for sure. */
export function nextSong({ item, context, repeat, shuffle }: PlaybackState): Track | null {
	const shown = shownQueue();
	const queue = shown?.data;
	if (!shown || !queue?.currentUri || repeat === "track" || shown.dataUpdatedAt <= reorderedAt || Date.now() - shown.dataUpdatedAt > ON_HAND_MS || lacksAdded(queue)) return null;
	const place = follows(queue, item) ? 0 : placeOf(queue, item) + 1 || -1;
	if (place < 0 || place > BEHIND_BY) return null;
	const order = repeat !== "off" || shuffle ? [] : context ? cachedOrder(context.uri) : playedUris;
	// Going round a list that ends: what comes after it is Spotify's choice.
	if (repeat === "off" && !order.length && goesRound(queue)) return null;
	return endWithList(queue.upcoming, { current: queue.currentUri, order, queued, full: queue.full })[place] ?? null;
}

interface Playing {
	current: string;
	/** The list playing, as links in its own order; empty when that isn't known (shuffled, say). */
	order: readonly string[];
	/** Songs queued from Statsify that haven't played yet, the next one first. */
	queued: readonly string[];
	/** Whether the answer is as long as Spotify's get: a shorter one is all there is. */
	full: boolean;
}

/**
 * With repeat off, Spotify can fill a short answer by going round the list again (reported on its
 * developer forum): Up next ends where that starts, and never before a song queued by hand.
 */
export function endWithList<T extends { uri: string }>(upcoming: T[], { current, order, queued, full }: Playing): T[] {
	if (!full || !order.length) return upcoming;
	const last = order[order.length - 1];
	const byHand = queued.reduce((end, uri) => upcoming.findIndex((t, i) => i >= end && t.uri === uri) + 1 || end, 0);
	const repeats = (from: number) => {
		const rest = upcoming.slice(from);
		return rest.every((t, i) => t.uri === order[i % order.length]) || rest.every((t) => t.uri === last);
	};
	const end = upcoming.findIndex((_, i) => i >= byHand && ((i === byHand && current === last) || upcoming[i - 1]?.uri === last) && repeats(i));
	return end < 0 ? upcoming : upcoming.slice(0, end);
}

/** Whether an answer goes round one short list: the song playing comes back, and the same songs after it. */
export function goesRound({ upcoming, currentUri }: Queue): boolean {
	const length = upcoming.findIndex((t) => t.uri === currentUri) + 1;
	return length > 0 && upcoming.length > length && upcoming.every((t, i) => i < length || t.uri === upcoming[i - length].uri);
}
