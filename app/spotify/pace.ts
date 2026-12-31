/**
 * When each request to Spotify goes out. Spotify counts all of an app's requests over the last 30
 * seconds and refuses more (429) past a number it doesn't publish, lowest in Development Mode. So
 * there is always room kept for what people wait for, and after a refusal one request finds out
 * whether it's over before the others follow, far fewer than before.
 */
import { readJSON, removeKey, writeJSON } from "../lib/storage";
import { currentSession, useAuth } from "./auth";
import { QUOTA_EXCEEDED, SpotifyError } from "./spotifyError";

/**
 * Who goes first. "now": what a press sends, and looks at the player. "page": what the page on
 * screen shows. "bulk": the rest of a long list. "background": pictures and New releases.
 */
export type Urgency = "now" | "page" | "bulk" | "background";
const ORDER: readonly Urgency[] = ["now", "page", "bulk", "background"];

const WINDOW_MS = 30_000;

/**
 * How many requests of any kind may have gone out in the last 30 seconds (`careful`: for a while after
 * a refusal), and be unanswered, for one more of this kind to go. "now" always goes. 10,000 songs are
 * 200 requests: they come in about 35 seconds, not in one burst.
 */
const ROOM = {
	page: { sent: 190, careful: 75, out: 8 },
	bulk: { sent: 160, careful: 60, out: 6 },
	background: { sent: 40, careful: 30, out: 3 },
};

/** Between two in the background, so a list of pictures doesn't leave as one burst. */
const BACKGROUND_GAP_MS = 100;

/**
 * The last quarter of their room is spread over the 30 seconds: a very long list slows down then, rather
 * than stop until there's room again.
 */
const STEADY: ReadonlySet<Urgency> = new Set(["bulk", "background"]);

/** Unanswered for this long, a request (on a dropped connection) no longer holds up the others. */
const SLOW_ANSWER_MS = 5_000;

/** How long a refusal keeps requests careful. */
const CAREFUL_MS = 10 * 60_000;

/** Asked to wait longer than this, requests fail instead of waiting. */
const MAX_WAIT_S = 30;

/** After a long wait was asked for (up to a day), how often a request goes out to see whether it's over. */
const ASK_AGAIN_S = 300;

/** The refusal behind a long wait, for this sign-in's other tabs and for a reload. */
const REFUSAL_KEY = "ss.rate-limit";

interface Refusal {
	error: SpotifyError;
	/** Epoch ms: every request gets `error` until then. */
	until: number;
}

/** Not for longer than it was given: the computer's clock can have been set back since. */
function stands(until: number): boolean {
	const left = until - Date.now();
	return left > 0 && left <= ASK_AGAIN_S * 1000;
}

interface Waiting {
	go: () => void;
	fail: (error: unknown) => void;
}

/** A request on its way. */
export interface Turn {
	/** Spotify answered with anything but a 429. */
	accepted: () => void;
	/** Spotify answered with a 429. Says whether another turn is worth waiting for. */
	refused: (error: SpotifyError) => boolean;
	/** It's no longer out, answered or not. */
	over: () => void;
}

interface Pace {
	session: number;
	waiting: Record<Urgency, Waiting[]>;
	/** When each request of the last 30 seconds went out, oldest first. */
	sent: number[];
	/** Those unanswered, oldest first. */
	out: Map<Turn, { at: number; urgency: Urgency; round: number }>;
	/** When the last of each kind went out. */
	last: Record<Urgency, number>;
	resumeAt: number;
	/** Whether people have heard of that wait. */
	told: boolean;
	/** How many refusals in a row. Those of requests sent together count as one. */
	refusals: number;
	/** Goes up with each: the answer to a request sent before one says nothing about it. */
	round: number;
	/** From a refusal until Spotify accepts a request: they go one at a time. */
	trying: boolean;
	carefulUntil: number;
	refusal: Refusal | null;
	timer: number;
}

/** Only moves forward: the wall clock can be set back. */
const clock = () => performance.now();

const newPace = (session: number, refusal: Refusal | null = null): Pace => ({
	session,
	waiting: { now: [], page: [], bulk: [], background: [] },
	sent: [],
	out: new Map(),
	last: { now: -WINDOW_MS, page: -WINDOW_MS, bulk: -WINDOW_MS, background: -WINDOW_MS },
	resumeAt: 0,
	told: false,
	refusals: 0,
	round: 0,
	trying: refusal !== null,
	carefulUntil: 0,
	refusal,
	timer: 0,
});

let pace = newPace(-1);

type Listener = (waitSeconds: number | null) => void;
const listeners = new Set<Listener>();

/** Hears how long people have to wait for what they opened, and null once Spotify accepts requests again. */
export function onRateLimit(listener: Listener): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

/** Whether requests are waiting out a 429, or for the one that finds out whether it's over. */
export const rateLimited = () =>
	pace.session === currentSession() && (pace.resumeAt > clock() || (pace.trying && pace.waiting.now.length > 0));

/**
 * Resolves when a request may go out: at once, unless there's no room for its kind. Rejects with
 * Spotify's refusal during a long wait, and when `signal` aborts. `session` is the current one; check
 * that it still is before sending. `pressed` for what someone just pressed, not a routine look at the
 * player: like a page's, it tells people of a wait that only pictures had met.
 */
export function takeTurn(urgency: Urgency, session: number, signal?: AbortSignal, pressed = false): Promise<Turn> {
	return new Promise((resolve, reject) => {
		signal?.throwIfAborted();
		const p = paceOf(session);
		if (p.refusal && stands(p.refusal.until)) throw p.refusal.error;
		const drop = () => {
			p.waiting[urgency] = p.waiting[urgency].filter((w) => w !== waiting);
			reject(signal?.reason);
		};
		const waiting: Waiting = {
			go: () => {
				signal?.removeEventListener("abort", drop);
				resolve(goOut(p, urgency));
			},
			fail: (error) => {
				signal?.removeEventListener("abort", drop);
				reject(error);
			},
		};
		signal?.addEventListener("abort", drop, { once: true });
		p.waiting[urgency].push(waiting);
		const wait = p.resumeAt - clock();
		if (wait > 0 && !p.told && (pressed || urgency === "page")) tell(p, wait / 1000);
		letGo(p);
	});
}

function paceOf(session: number): Pace {
	if (pace.session !== session) {
		const last = pace;
		pace = newPace(session, storedRefusal());
		window.clearTimeout(last.timer);
		// Their session is over, which they find out before they send anything.
		for (const urgency of ORDER) for (const waiting of last.waiting[urgency].splice(0)) waiting.go();
	}
	return pace;
}

function tell(p: Pace, waitSeconds: number): void {
	p.told = true;
	listeners.forEach((listener) => listener(waitSeconds));
}

function goOut(p: Pace, urgency: Urgency): Turn {
	const now = clock();
	p.sent.push(now);
	p.last[urgency] = now;
	const round = p.round;
	const turn: Turn = {
		accepted: () => {
			if (round !== p.round || !p.trying) return;
			Object.assign(p, { trying: false, refusals: 0 });
			if (p.refusal) removeKey(REFUSAL_KEY);
			p.refusal = null;
			listeners.forEach((listener) => listener(null));
		},
		refused: (error) => {
			if (round === p.round) {
				Object.assign(p, {
					round: round + 1,
					refusals: p.refusals + 1,
					trying: true,
					carefulUntil: clock() + CAREFUL_MS,
				});
			}
			// Twice as long each time, from a second when Spotify doesn't say (or the browser won't: CORS), and
			// from less when it does but goes on refusing.
			const growing = 2 ** (p.refusals - 1);
			const seconds =
				error.retryAfter === null ? growing * (1 + Math.random() / 4) : Math.max(error.retryAfter, growing / 4);
			if (error.reason === QUOTA_EXCEEDED || seconds > MAX_WAIT_S) {
				const wait = Math.min(Math.max(seconds, MAX_WAIT_S), ASK_AGAIN_S);
				refuseAll(p, { error, until: Date.now() + wait * 1000 });
				storeRefusal(p.refusal as Refusal);
				return false;
			}
			p.resumeAt = Math.max(p.resumeAt, clock() + seconds * 1000);
			p.told = false;
			if (urgency !== "background" || ORDER.some((u) => u !== "background" && p.waiting[u].length)) tell(p, seconds);
			return true;
		},
		over: () => {
			if (p.out.delete(turn)) letGo(p);
		},
	};
	p.out.set(turn, { at: now, urgency, round });
	return turn;
}

/** Sends off whatever there's room for, and comes back when there's room for the next. */
function letGo(p: Pace): void {
	window.clearTimeout(p.timer);
	for (const urgency of ORDER) {
		while (p.waiting[urgency].length) {
			const wait = untilRoom(p, urgency);
			if (wait > 0) {
				// Those less urgent have no more room than this one.
				p.timer = window.setTimeout(() => letGo(p), Math.ceil(wait));
				return;
			}
			p.waiting[urgency].shift()?.go();
		}
	}
}

/** How long (ms) until another request of this kind may go, if none is answered meanwhile. */
function untilRoom(p: Pace, urgency: Urgency): number {
	const now = clock();
	while (p.sent.length && now - p.sent[0] >= WINDOW_MS) p.sent.shift();
	if (p.resumeAt > now) return p.resumeAt - now;
	const out = [...p.out.values()].filter(({ at }) => now - at < SLOW_ANSWER_MS);
	const untilFewerThan = (most: number, of = out) =>
		of.length < most ? 0 : of[of.length - most].at + SLOW_ANSWER_MS - now;
	if (p.trying) {
		// Those from before the refusal say nothing about it, and a press doesn't wait for a page's answer.
		const tries = out.filter((o) => o.round === p.round && (urgency !== "now" || o.urgency === "now"));
		return untilFewerThan(1, tries);
	}
	if (urgency === "now") return 0;
	const room = ROOM[urgency];
	const most = p.carefulUntil > now ? room.careful : room.sent;
	const full = p.sent.length < most ? 0 : p.sent[p.sent.length - most] + WINDOW_MS - now;
	const gap =
		STEADY.has(urgency) && p.sent.length >= most * 0.75
			? WINDOW_MS / (most / 4)
			: urgency === "background"
				? BACKGROUND_GAP_MS
				: 0;
	return Math.max(0, full, p.last[urgency] + gap - now, untilFewerThan(room.out));
}

function refuseAll(p: Pace, refusal: Refusal): void {
	Object.assign(p, { refusal, trying: true });
	for (const urgency of ORDER) for (const waiting of p.waiting[urgency].splice(0)) waiting.fail(refusal.error);
}

/** Null while signed out, "" for a sign-in from before they had ids. */
const signInId = () => {
	const { tokens } = useAuth.getState();
	return tokens && (tokens.login ?? "");
};

function storeRefusal({ error, until }: Refusal): void {
	const login = signInId();
	if (login !== null) writeJSON(REFUSAL_KEY, { login, until, retryAfter: error.retryAfter, reason: error.reason });
}

/** The refusal this sign-in was given in another tab or before a reload. Past its time, one request finds out whether it's over. */
function storedRefusal(): Refusal | null {
	const stored = readJSON<Record<string, unknown> | null>(REFUSAL_KEY, null);
	if (!stored || typeof stored !== "object") return null;
	const { login, until, retryAfter, reason } = stored;
	if (typeof login !== "string" || login !== signInId() || typeof until !== "number") {
		removeKey(REFUSAL_KEY);
		return null;
	}
	const seconds = typeof retryAfter === "number" && retryAfter >= 0 ? retryAfter : null;
	const error = new SpotifyError(
		"API rate limit exceeded",
		429,
		"rate_limited",
		seconds,
		reason === QUOTA_EXCEEDED ? QUOTA_EXCEEDED : null,
	);
	return { error, until };
}

// Signing in again asks Spotify afresh.
useAuth.subscribe((state, previous) => {
	if (state.session !== previous.session && previous.tokens) removeKey(REFUSAL_KEY);
});

if (typeof window !== "undefined") {
	window.addEventListener("storage", (event) => {
		if (event.key !== REFUSAL_KEY || pace.session !== currentSession()) return;
		const refusal = event.newValue === null ? null : storedRefusal();
		if (refusal && stands(refusal.until)) refuseAll(pace, refusal);
		// Over for that tab: the next request here finds out for this one.
		else pace.refusal = null;
	});
}
