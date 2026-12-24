/**
 * The scan behind New releases: it finds the artists to check (`artists.ts`) and asks Spotify for
 * each one's newest albums and singles, as gently as it can, because it runs beside everything
 * else the app asks for, on the user's own rate limits:
 * - one request at a time, at least `gap` (1 s) between starts, only while the window is visible;
 * - at most DAILY_REQUESTS per account in any 24 hours, counted across reloads;
 * - one check a day: every artist once, playlists read again only when they change (or weekly);
 * - a 429 stops it for now. It carries on where it was after a break (BREAKS_MS, or Spotify's
 *   Retry-After when that's longer), with more time between requests, and after the last break the
 *   next day: asking again and again only stretches Spotify's limit out;
 * - three failures in a row stop it for a break, too;
 * - a new session (sign-out, another account, the demo) aborts it.
 *
 * First the sources that cost little (playlists kept on this device or read before, followed and
 * top artists), whose artists are checked at once; then the playlists not read yet, and the
 * artists they add.
 */
import { AuthError } from "../spotify/auth";
import { SpotifyError } from "../spotify/client";
import type { ArtistLatest, PacedOptions } from "../spotify/releaseEndpoints";
import type { Artist, Playlist, PlaylistItem, TimeRange } from "../spotify/types";
import { artistsOf, rankArtists, type ArtistCount, type RankedArtist } from "./artists";
import type { ArtistRecord, Kept, PlaylistRecord, ReleasesDb, ScanStatus } from "./db";
import { isAhead, mergeReleases } from "./releases";

export const DAY = 86_400_000;
export const DAILY_REQUESTS = 600;
export const MIN_PAUSE_S = 60;
export const MAX_FAILURES = 3;
/**
 * The breaks a day's check takes when Spotify asks to slow down. A page often can't read how long
 * Spotify wants it to wait (CORS), so each is longer than the one before; after the last, the
 * artists left wait for the next day's check, which takes them first.
 */
export const BREAKS_MS = [5 * 60_000, 30 * 60_000, 2 * 60 * 60_000];
/** Each 429 doubles the time between requests, up to this many times `gap`. */
const MAX_SLOWDOWN = 8;
/** Playlists read for their artists (those kept on this device aside), and how many of their songs. */
export const MAX_PLAYLISTS = 40;
export const PLAYLIST_SONGS = 200;
/** An unchanged playlist is read again after a week all the same. */
const PLAYLIST_REREAD = 7 * DAY;
/** Pages of the playlist list and of followed artists read at most (50 each). */
const MAX_PAGES = 4;
const TOP_RANGES: TimeRange[] = ["medium_term", "long_term"];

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
	/** Playlists kept on this device (`library/cache.ts`): their artists cost no request. */
	keptPlaylists(): Promise<{ id: string; artists: ArtistCount[] }[]>;
	/** Lists the app already has (TanStack Query's cache), so asking again isn't needed. */
	cached(): { playlists?: Playlist[]; followed?: Artist[]; top: Partial<Record<TimeRange, Artist[]>> };
}

export interface ScanEnv {
	now(): number;
	/** Resolves after `ms`; rejects when `signal` aborts. */
	sleep(ms: number, signal: AbortSignal): Promise<void>;
	isVisible(): boolean;
	/** Resolves once the window is visible; rejects when `signal` aborts. */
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

/** The day's allowance is spent: nothing more goes out before `until`. */
export class DailyLimit extends Error {
	constructor(public readonly until: number) {
		super("New releases has made as many requests as it may today.");
		this.name = "DailyLimit";
	}
}

export type ScanEvent = { type: "ranked"; artists: RankedArtist[] } | { type: "artist"; record: ArtistRecord };

export type ScanOutcome =
	| { kind: "done"; failed: string[] }
	| { kind: "capped"; until: number; failed: string[] }
	/** Spotify asked to slow down: it carries on at `until`. */
	| { kind: "slowed"; until: number; failed: string[] }
	/** Stopped after failures in a row; `error` is the last. */
	| { kind: "stopped"; error: unknown; failed: string[] };

/**
 * "auto": the day's check, or what's left of one cut short. "now": everything again (Check now),
 * or what's left. "retry": what's left, the artists that couldn't be checked included (Try again).
 */
export type ScanMode = "auto" | "now" | "retry";

export interface ScanContext {
	api: ScanApi;
	db: ReleasesDb;
	/** What's kept, as read: the scan updates it as it goes. */
	kept: Kept;
	/** The user's Spotify id, for which playlists are their own; null when not known. */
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

/** Requests sent in the 24 hours up to `now`. */
export const recentRequests = (kept: Kept, now: number) =>
	(kept.meta.requests ?? []).filter((t) => t > now - DAY && t <= now);

const isCancelled = (err: unknown) => err instanceof AuthError && err.code === "cancelled";
const isRateLimit = (err: unknown): err is SpotifyError => err instanceof SpotifyError && err.code === "rate_limited";
/** An artist Spotify no longer has: checked, with nothing to show. */
const isGone = (err: unknown) => err instanceof SpotifyError && err.code === "not_found";

/** Whether the last check was cut short, with artists left to check. */
export const isUnfinished = ({ startedAt, finishedAt }: ScanStatus) =>
	startedAt !== null && (finishedAt === null || finishedAt < startedAt);

/** Whether the last check started within a day of `now` (and not after it: the clock can go back). */
const isToday = ({ startedAt }: ScanStatus, now: number) =>
	startedAt !== null && startedAt <= now && now - startedAt < DAY;

/** Whether a scan would go on with the last check, rather than start one of every artist. */
export const carriesOn = (status: ScanStatus, mode: ScanMode, now: number) =>
	isToday(status, now) && (mode !== "now" || isUnfinished(status));

/** Whether there's something to check by itself: a day since the last check started, or one cut short whose break is over. */
export function isDue(kept: Kept, now: number): boolean {
	const status = statusOf(kept);
	if (status.pausedUntil > now) return false;
	return !isToday(status, now) || (isUnfinished(status) && status.resumeAt <= now);
}

/** The status a scan starts with: the last check's, carried on, or a new one's. */
function begin(kept: Kept, mode: ScanMode, now: number): ScanStatus {
	const before = statusOf(kept);
	const status = { ...before, pausedUntil: 0, resumeAt: 0 };
	if (carriesOn(before, mode, now)) return status;
	// Statsify 1.4.0 kept only when each artist was checked: a check it left half done goes on from there.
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
	const status = begin(kept, ctx.mode, env.now());
	/** Artists checked since then are done. */
	const startedAt = status.startedAt ?? env.now();
	kept.meta.status = status;
	await db.putMeta("status", { ...status });
	let requests = recentRequests(kept, env.now());
	let lastStart = requests.at(-1) ?? Number.NEGATIVE_INFINITY;

	const stop = () => {
		if (signal.aborted) throw aborted(signal);
	};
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
	/** A request. A 429 says for how long nothing may be sent, and spaces out what is sent after that. */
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
	/** Stop for now, and carry on after a break; when Spotify asked once too often (`asked`), the next day. */
	const takeBreak = (asked: boolean) => {
		const last = BREAKS_MS.length - 1;
		const next = asked && status.breaks > last ? startedAt + DAY : env.now() + BREAKS_MS[Math.min(status.breaks, last)];
		status.resumeAt = Math.max(next, status.pausedUntil);
		status.breaks += 1;
	};

	const failed: string[] = [];
	const failedBefore = new Set(status.failed);
	let inARow = 0;
	/**
	 * Check every ranked artist not checked yet, those checked longest ago first (so the ones a check
	 * cut short never got to aren't left out again), otherwise the most relevant. Those that failed
	 * last time come last, or three of them would stop every check at its start.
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
				// One listed ahead of its day isn't kept yet: the next check must look again, though the total is the same.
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
			/** `complete`: every source was gathered, so the list holds for the rest of this check. */
			const keep = async (artists: RankedArtist[], complete: boolean) => {
				kept.meta.ranked = { at: complete ? env.now() : 0, artists };
				await db.putMeta("ranked", kept.meta.ranked);
			};
			// What costs little first, and its artists checked, so the first results come in seconds.
			await sources.cheap();
			const first = sources.rank();
			await keep(first, false);
			outcome = await checkArtists(first);
			if (!outcome) {
				const added = await sources.playlists();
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

/** The artists' sources, gathered once per check. */
class Sources {
	private kept: { id: string; artists: ArtistCount[] }[] = [];
	private read = new Map<string, PlaylistRecord>();
	private followed: Pick<Artist, "id" | "name">[] = [];
	private top: Pick<Artist, "id" | "name">[] = [];
	private mine: Playlist[] | null = null;
	private errors: unknown[] = [];

	constructor(
		private ctx: ScanContext,
		private startedAt: number,
		private request: <T>(run: (options: PacedOptions) => Promise<T>) => Promise<T>,
		private fatal: (err: unknown) => boolean,
	) {
		for (const p of ctx.kept.playlists) this.read.set(p.id, p);
	}

	private async attempt<T>(run: () => Promise<T>): Promise<T | undefined> {
		try {
			return await run();
		} catch (err) {
			if (this.fatal(err)) throw err;
			this.errors.push(err);
			return undefined;
		}
	}

	/** Kept playlists, playlists read before, followed and top artists. */
	async cheap(): Promise<void> {
		const { api } = this.ctx;
		const cached = api.cached();
		this.kept = await api.keptPlaylists().catch(() => []);
		const { lists } = this.ctx.kept;
		if (lists?.check === this.startedAt) {
			this.followed = lists.followed;
			this.top = lists.top;
			this.mine = lists.mine;
			return;
		}
		this.followed =
			cached.followed ??
			(await this.attempt(async () => {
				const out: Artist[] = [];
				let after: string | undefined;
				for (let page = 0; page < MAX_PAGES; page++) {
					const next = await this.request((o) => api.followedPage(after, o));
					out.push(...next.items);
					if (!next.after) break;
					after = next.after;
				}
				return out;
			})) ??
			[];
		for (const range of TOP_RANGES) {
			const top = cached.top[range] ?? (await this.attempt(() => this.request((o) => api.topArtists(range, o))));
			if (top) this.top.push(...top);
		}
		this.mine =
			cached.playlists ??
			(await this.attempt(async () => {
				const out: Playlist[] = [];
				for (let page = 0; page < MAX_PAGES; page++) {
					const next = await this.request((o) => api.playlistsPage(page * 50, o));
					out.push(...next.items);
					if (!next.more) break;
				}
				return out;
			})) ??
			null;
		// Nothing at all to go on: say why rather than show an empty page.
		if (
			!this.kept.length &&
			!this.read.size &&
			!this.followed.length &&
			!this.top.length &&
			this.mine === null &&
			this.errors.length
		)
			throw this.errors[0];
		if (!this.errors.length)
			this.ctx.kept.lists = { check: this.startedAt, followed: this.followed, top: this.top, mine: this.mine };
	}

	/** The playlists to read: the user's own and collaborative ones not kept on this device. */
	private toRead(): Playlist[] {
		if (!this.mine) return [];
		const kept = new Set(this.kept.map((p) => p.id));
		const me = this.ctx.me;
		return this.mine
			.filter((p) => (me === null || p.owner.id === me || p.collaborative) && !kept.has(p.id))
			.slice(0, MAX_PLAYLISTS);
	}

	/**
	 * Read the playlists not read yet, changed since, or read a week ago; forget those no longer
	 * the user's. Whether any were read.
	 */
	async playlists(): Promise<boolean> {
		const { api, db, env } = this.ctx;
		const wanted = this.toRead();
		// Couldn't list the playlists: keep those read before as they are.
		if (!this.mine) return false;
		const ids = new Set(wanted.map((p) => p.id));
		const drop = [...this.read.keys()].filter((id) => !ids.has(id));
		for (const id of drop) this.read.delete(id);
		if (drop.length) await db.putPlaylists([], drop);
		let changed = drop.length > 0;
		for (const p of wanted) {
			const before = this.read.get(p.id);
			if (before && p.snapshotId && before.snapshot === p.snapshotId && env.now() - before.readAt < PLAYLIST_REREAD)
				continue;
			const items = await this.attempt(async () => {
				const out: PlaylistItem[] = [];
				for (let offset = 0; offset < PLAYLIST_SONGS; offset += 50) {
					const page = await this.request((o) => api.playlistItemsPage(p.id, offset, o));
					out.push(...page.items);
					if (!page.more) break;
				}
				return out;
			});
			if (!items) continue;
			const record: PlaylistRecord = { id: p.id, snapshot: p.snapshotId, readAt: env.now(), artists: artistsOf(items) };
			this.read.set(p.id, record);
			changed = true;
			// Kept one by one: a check cut short here doesn't read them all again.
			this.ctx.kept.playlists = [...this.read.values()];
			await db.putPlaylists([record], []);
		}
		this.ctx.kept.playlists = [...this.read.values()];
		return changed;
	}

	rank(): RankedArtist[] {
		const ranked = rankArtists({
			playlists: [...this.kept.map((p) => p.artists), ...[...this.read.values()].map((p) => p.artists)],
			followed: this.followed,
			top: this.top,
		});
		this.ctx.report({ type: "ranked", artists: ranked });
		return ranked;
	}
}
