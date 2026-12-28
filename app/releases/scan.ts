/**
 * The daily check behind New releases: it asks Spotify for the newest albums and singles of each
 * artist to check (`sources.ts`). It shares the user's rate limits with the rest of the app, so it
 * sends one request at a time, only while the window is visible, at most DAILY_REQUESTS in any 24
 * hours (counted across reloads), and stops for a break after a 429 or MAX_FAILURES in a row.
 */
import { AuthError } from "../spotify/auth";
import { SpotifyError } from "../spotify/client";
import type { ArtistLatest, PacedOptions } from "../spotify/releaseEndpoints";
import type { Artist, Playlist, PlaylistItem, TimeRange } from "../spotify/types";
import type { ArtistCount, RankedArtist } from "./artists";
import type { ArtistRecord, Kept, ReleasesDb, ScanStatus } from "./db";
import { isAhead, mergeReleases } from "./releases";
import { Sources } from "./sources";

export const DAY = 86_400_000;
export const DAILY_REQUESTS = 600;
const MIN_PAUSE_S = 60;
const MAX_FAILURES = 3;
/**
 * The breaks a day's check takes. A page often can't read how long Spotify wants it to wait (CORS),
 * and asking again too soon stretches the limit out, so each is longer than the last; after them,
 * the artists left wait for the next day's check, which takes them first.
 */
export const BREAKS_MS = [5 * 60_000, 30 * 60_000, 2 * 60 * 60_000];
/** Each 429 doubles the time between requests, up to this many times `gap`. */
const MAX_SLOWDOWN = 8;

export interface ScanApi {
	/** `known`: how many albums and singles the artist had when last checked. */
	latest(id: string, options: PacedOptions, known?: number | null): Promise<ArtistLatest>;
	playlistsPage(offset: number, options: PacedOptions): Promise<{ items: Playlist[]; more: boolean }>;
	playlistItemsPage(
		id: string,
		offset: number,
		options: PacedOptions,
	): Promise<{ items: PlaylistItem[]; more: boolean }>;
	followedPage(after: string | undefined, options: PacedOptions): Promise<{ items: Artist[]; after: string | null }>;
	topArtists(range: TimeRange, options: PacedOptions): Promise<Artist[]>;
	/** Playlists kept on this device (`library/cache.ts`), whose artists cost no request. */
	keptPlaylists(): Promise<{ id: string; artists: ArtistCount[] }[]>;
	/** Lists the app has loaded already (TanStack Query's cache). */
	cached(): { playlists?: Playlist[]; followed?: Artist[]; top: Partial<Record<TimeRange, Artist[]>> };
}

/** The clock and the window, which tests replace. Both waits reject when `signal` aborts. */
interface ScanEnv {
	now(): number;
	sleep(ms: number, signal: AbortSignal): Promise<void>;
	isVisible(): boolean;
	whenVisible(signal: AbortSignal): Promise<void>;
}

const aborted = (signal: AbortSignal) => signal.reason ?? new AuthError("Session changed", "cancelled");

export const browserEnv: ScanEnv = {
	now: () => Date.now(),
	sleep: (ms, signal) =>
		new Promise((resolve, reject) => {
			if (signal.aborted) return reject(aborted(signal));
			const onAbort = () => {
				clearTimeout(timer);
				reject(aborted(signal));
			};
			const timer = setTimeout(() => {
				signal.removeEventListener("abort", onAbort);
				resolve();
			}, ms);
			signal.addEventListener("abort", onAbort, { once: true });
		}),
	isVisible: () => document.visibilityState === "visible",
	whenVisible: (signal) =>
		new Promise((resolve, reject) => {
			if (signal.aborted) return reject(aborted(signal));
			const done = () => {
				document.removeEventListener("visibilitychange", onChange);
				signal.removeEventListener("abort", onAbort);
			};
			const onChange = () => {
				if (document.visibilityState !== "visible") return;
				done();
				resolve();
			};
			const onAbort = () => {
				done();
				reject(aborted(signal));
			};
			document.addEventListener("visibilitychange", onChange);
			signal.addEventListener("abort", onAbort, { once: true });
		}),
};

class DailyLimit extends Error {
	constructor(public readonly until: number) {
		super("New releases has made as many requests as it may today.");
		this.name = "DailyLimit";
	}
}

export type ScanEvent = { type: "ranked"; artists: RankedArtist[] } | { type: "artist"; record: ArtistRecord };

export type ScanOutcome =
	| { kind: "done"; failed: string[] }
	| { kind: "capped"; until: number; failed: string[] }
	| { kind: "slowed"; until: number; failed: string[] }
	/** Stopped after failures in a row; `error` is the last. */
	| { kind: "stopped"; error: unknown; failed: string[] };

/**
 * "auto": the day's check. "now" (Check now): everything again. "retry" (Try again): the artists
 * that couldn't be checked. Each carries on with a check cut short instead, if there is one.
 */
export type ScanMode = "auto" | "now" | "retry";

export interface ScanContext {
	api: ScanApi;
	db: ReleasesDb;
	kept: Kept;
	/** The user's Spotify id, to tell which playlists are their own. */
	me: string | null;
	session: number;
	signal: AbortSignal;
	env: ScanEnv;
	/** Time between request starts (ms). */
	gap: number;
	mode: ScanMode;
	report(event: ScanEvent): void;
}

export const statusOf = (kept: Kept): ScanStatus =>
	kept.meta.status ?? {
		startedAt: null,
		finishedAt: null,
		pausedUntil: 0,
		resumeAt: 0,
		breaks: 0,
		slowdown: 1,
		checkNowAt: null,
		failed: [],
	};

/** Start times of the requests sent in the 24 hours up to `now`. */
export const recentRequests = (kept: Kept, now: number) =>
	(kept.meta.requests ?? []).filter((t) => t > now - DAY && t <= now);

const isCancelled = (err: unknown) => err instanceof AuthError && err.code === "cancelled";
const isRateLimit = (err: unknown): err is SpotifyError => err instanceof SpotifyError && err.code === "rate_limited";
/** An artist Spotify no longer has: checked, with nothing to show. */
const isGone = (err: unknown) => err instanceof SpotifyError && err.code === "not_found";

export const isUnfinished = ({ startedAt, finishedAt }: ScanStatus) =>
	startedAt !== null && (finishedAt === null || finishedAt < startedAt);

/** Started in the day before `now`, and not after it: the clock can go back. */
const isToday = ({ startedAt }: ScanStatus, now: number) =>
	startedAt !== null && startedAt <= now && now - startedAt < DAY;

/** Whether a scan would go on with the last check rather than start a new one. */
export const carriesOn = (status: ScanStatus, mode: ScanMode, now: number) =>
	isToday(status, now) && (mode !== "now" || isUnfinished(status));

/** Whether a check should start by itself: a day since the last one, or one cut short whose break is over. */
export function isDue(kept: Kept, now: number): boolean {
	const status = statusOf(kept);
	if (status.pausedUntil > now) return false;
	return !isToday(status, now) || (isUnfinished(status) && status.resumeAt <= now);
}

function statusToStartWith(kept: Kept, mode: ScanMode, now: number): ScanStatus {
	const before = statusOf(kept);
	const status = { ...before, pausedUntil: 0, resumeAt: 0 };
	if (carriesOn(before, mode, now)) return status;
	// Statsify 1.4.0 kept only each artist's `checkedAt`: go on from there with a check it left half done.
	const checked =
		before.startedAt === null && mode === "auto"
			? kept.artists.map((a) => a.checkedAt).filter((t) => t > now - DAY && t <= now)
			: [];
	return {
		...status,
		startedAt: Math.min(now, ...checked),
		breaks: 0,
		checkNowAt: mode === "now" ? now : before.checkNowAt,
	};
}

export async function runScan(ctx: ScanContext): Promise<ScanOutcome> {
	const { api, db, kept, env, signal } = ctx;
	const status = statusToStartWith(kept, ctx.mode, env.now());
	const startedAt = status.startedAt ?? env.now();
	kept.meta.status = status;
	await db.putMeta("status", { ...status });
	let requests = recentRequests(kept, env.now());
	let lastStart = requests.at(-1) ?? Number.NEGATIVE_INFINITY;

	/** Wait for the next request's turn, and count it. */
	const turn = async () => {
		for (;;) {
			stop();
			if (!env.isVisible()) {
				await env.whenVisible(signal);
				continue;
			}
			const now = env.now();
			requests = requests.filter((t) => t > now - DAY);
			if (requests.length >= DAILY_REQUESTS) throw new DailyLimit(requests[0] + DAY);
			const wait = lastStart + ctx.gap * status.slowdown - now;
			if (wait > 0) {
				await env.sleep(wait, signal);
				continue;
			}
			lastStart = now;
			requests.push(now);
			kept.meta.requests = requests;
			await db.putMeta("requests", requests.slice());
			return;
		}
	};
	const options: PacedOptions = { session: ctx.session, signal, before: turn };
	const request = async <T>(run: (options: PacedOptions) => Promise<T>): Promise<T> => {
		try {
			return await run(options);
		} catch (err) {
			if (isRateLimit(err)) {
				status.pausedUntil = env.now() + Math.max(err.retryAfter ?? 0, MIN_PAUSE_S) * 1000;
				status.slowdown = Math.min(status.slowdown * 2, MAX_SLOWDOWN);
			}
			throw err;
		}
	};
	const fatal = (err: unknown) => isCancelled(err) || err instanceof DailyLimit || isRateLimit(err) || signal.aborted;
	/** Carry on after the next break or, once Spotify has refused after the last, the next day. */
	const takeBreak = (refused: boolean) => {
		const last = BREAKS_MS.length - 1;
		const next = refused && status.breaks > last ? startedAt + DAY : env.now() + BREAKS_MS[Math.min(status.breaks, last)];
		status.resumeAt = Math.max(next, status.pausedUntil);
		status.breaks += 1;
	};

	const failed: string[] = [];
	const failedBefore = new Set(status.failed);
	let inARow = 0;
	/**
	 * Check the artists this check hasn't got to: those checked longest ago first, but those that
	 * failed last time at the end, or MAX_FAILURES of them would stop every check at its start.
	 */
	const checkArtists = async (ranked: RankedArtist[]): Promise<ScanOutcome | null> => {
		const records = new Map(kept.artists.map((a) => [a.id, a]));
		const checkedAt = ({ id }: RankedArtist) => records.get(id)?.checkedAt ?? 0;
		const late = ({ id }: RankedArtist) => Number(failedBefore.has(id));
		const due = ranked
			.filter((a) => (checkedAt(a) < startedAt || checkedAt(a) > env.now()) && !failed.includes(a.id))
			.sort((a, b) => late(a) - late(b) || checkedAt(a) - checkedAt(b));
		for (const artist of due) {
			const before = records.get(artist.id);
			let found: ArtistLatest;
			try {
				found = await request((o) => api.latest(artist.id, o, before?.total));
			} catch (err) {
				if (fatal(err)) throw err;
				if (!isGone(err)) {
					failed.push(artist.id);
					if (++inARow >= MAX_FAILURES) return { kind: "stopped", error: err, failed };
					continue;
				}
				found = { albums: [], total: null };
			}
			inARow = 0;
			const now = env.now();
			const record: ArtistRecord = {
				id: artist.id,
				name: artist.name,
				checkedAt: now,
				releases: mergeReleases(before?.releases ?? [], found.albums, now, !before),
				// A release listed ahead of its day isn't kept yet, so the next check must look in full, same total or not.
				total: found.albums.some((a) => isAhead(a, now)) ? null : found.total,
			};
			records.set(record.id, record);
			kept.artists = [...records.values()];
			await db.putArtist(record);
			ctx.report({ type: "artist", record });
		}
		return null;
	};

	try {
		const list = kept.meta.ranked;
		let outcome: ScanOutcome | null = null;
		if (list && list.at >= startedAt && list.at <= env.now()) {
			outcome = await checkArtists(list.artists);
		} else {
			const sources = new Sources(ctx, startedAt, request, fatal);
			// `complete`: every source was gathered, so the list holds for the rest of this check.
			const keep = async (artists: RankedArtist[], complete: boolean) => {
				kept.meta.ranked = { at: complete ? env.now() : 0, artists };
				await db.putMeta("ranked", kept.meta.ranked);
			};
			// What costs little first, so results show within seconds.
			await sources.gatherLists();
			const first = sources.rank();
			await keep(first, false);
			outcome = await checkArtists(first);
			if (!outcome) {
				const added = await sources.readPlaylists();
				const ranked = added ? sources.rank() : first;
				await keep(ranked, true);
				if (added) outcome = await checkArtists(ranked);
			}
		}
		status.failed = failed;
		if (outcome) {
			takeBreak(false);
			return outcome;
		}
		status.finishedAt = env.now();
		if (!status.breaks) status.slowdown = Math.max(1, status.slowdown / 2);
		return { kind: "done", failed };
	} catch (err) {
		if (isCancelled(err) || signal.aborted) throw err;
		status.failed = failed;
		if (err instanceof DailyLimit) {
			status.resumeAt = err.until;
			return { kind: "capped", until: err.until, failed };
		}
		const slowed = isRateLimit(err);
		takeBreak(slowed);
		if (slowed) return { kind: "slowed", until: status.resumeAt, failed };
		throw err;
	} finally {
		if (!signal.aborted) await db.putMeta("status", { ...status });
	}
}
