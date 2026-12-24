/**
 * The scan behind New releases: it finds the artists to check (`artists.ts`) and asks Spotify for
 * each one's newest albums and singles, as gently as it can, because it runs beside everything
 * else the app asks for, on the user's own rate limits:
 * - one request at a time, at least `gap` (1 s) between starts, only while the window is visible;
 * - at most DAILY_REQUESTS per account in any 24 hours, counted across reloads;
 * - each artist checked again after a day, playlists read again only when they change (or weekly);
 * - a 429 pauses everything for Spotify's Retry-After, and never less than a minute;
 * - three failures in a row stop it until something starts it again;
 * - a new session (sign-out, another account, the demo) aborts it.
 *
 * First the sources that cost little (playlists kept on this device or read before, followed and
 * top artists), whose artists are checked at once; then the playlists not read yet, and the
 * artists they add.
 */
import { AuthError } from "../spotify/auth";
import { SpotifyError } from "../spotify/client";
import type { PacedOptions } from "../spotify/releaseEndpoints";
import type { Artist, ArtistAlbum, Playlist, PlaylistItem, TimeRange } from "../spotify/types";
import { artistsOf, rankArtists, type ArtistCount, type RankedArtist } from "./artists";
import type { ArtistRecord, Kept, PlaylistRecord, ReleasesDb, ScanStatus } from "./db";
import { mergeReleases } from "./releases";

export const DAY = 86_400_000;
/** Requests one account's scans may send in any 24 hours. */
export const DAILY_REQUESTS = 600;
/** The shortest pause after a 429, in seconds. */
export const MIN_PAUSE_S = 60;
/** Failures in a row that stop a scan. */
export const MAX_FAILURES = 3;
/** Playlists read for their artists (those kept on this device aside), and how many of their songs. */
export const MAX_PLAYLISTS = 40;
export const PLAYLIST_SONGS = 200;
/** An unchanged playlist is read again after a week all the same. */
const PLAYLIST_REREAD = 7 * DAY;
/** Pages of the playlist list and of followed artists read at most (50 each). */
const MAX_PAGES = 4;
const TOP_RANGES: TimeRange[] = ["medium_term", "long_term"];

export interface ScanApi {
	latest(id: string, options: PacedOptions): Promise<ArtistAlbum[]>;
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

export type ScanEvent =
	| { type: "ranked"; artists: RankedArtist[] }
	| { type: "artist"; record: ArtistRecord }
	| { type: "paused"; until: number };

export type ScanOutcome =
	| { kind: "done"; failed: string[] }
	| { kind: "capped"; until: number; failed: string[] }
	/** Stopped after failures in a row; `error` is the last. */
	| { kind: "stopped"; error: unknown; failed: string[] };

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
	/** "now": everything again (Check now). "auto": only what's a day old. */
	mode: "auto" | "now";
	report(event: ScanEvent): void;
}

/** The scan's kept status, or a fresh one. */
export const statusOf = (kept: Kept): ScanStatus =>
	kept.meta.status ?? { finishedAt: null, pausedUntil: 0, checkNowAt: null, failed: [] };

/** Requests sent in the 24 hours up to `now`. */
export const recentRequests = (kept: Kept, now: number) =>
	(kept.meta.requests ?? []).filter((t) => t > now - DAY && t <= now);

const isCancelled = (err: unknown) => err instanceof AuthError && err.code === "cancelled";
const isRateLimit = (err: unknown): err is SpotifyError => err instanceof SpotifyError && err.code === "rate_limited";
/** An artist Spotify no longer has: checked, with nothing to show. */
const isGone = (err: unknown) => err instanceof SpotifyError && err.code === "not_found";

/**
 * Artists last checked before this are due: a day ago, or when Check now was pressed if that check
 * was cut short (a reload, failures in a row), so whatever starts next finishes it.
 */
export function dueBefore(status: ScanStatus, now: number): number {
	const asked = status.checkNowAt ?? 0;
	const unfinished = asked <= now && asked > (status.finishedAt ?? 0);
	return Math.max(now - DAY, unfinished ? asked : 0);
}

/** Whether anything is due: the artists ranked a day ago or more, or one of them due or not checked last time. */
export function isDue(kept: Kept, now: number): boolean {
	const ranked = kept.meta.ranked;
	if (!ranked || now - ranked.at >= DAY || ranked.at > now) return true;
	const status = statusOf(kept);
	const since = dueBefore(status, now);
	const checked = new Map(kept.artists.map((a) => [a.id, a.checkedAt]));
	return ranked.artists.some((a) => {
		const at = checked.get(a.id);
		return at === undefined || at < since || at > now || status.failed.includes(a.id);
	});
}

export async function runScan(ctx: ScanContext): Promise<ScanOutcome> {
	const { api, db, kept, env, signal } = ctx;
	const status = statusOf(kept);
	kept.meta.status = status;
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
			if (status.pausedUntil > now) {
				await env.sleep(status.pausedUntil - now, signal);
				continue;
			}
			requests = requests.filter((t) => t > now - DAY);
			if (requests.length >= DAILY_REQUESTS) throw new DailyLimit(requests[0] + DAY);
			const wait = lastStart + ctx.gap - now;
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
	/** A request, waiting out any 429 it meets (the next turn waits for the pause). */
	const request = async <T>(run: (options: PacedOptions) => Promise<T>): Promise<T> => {
		for (;;) {
			try {
				return await run(options);
			} catch (err) {
				if (!isRateLimit(err)) throw err;
				status.pausedUntil = env.now() + Math.max(err.retryAfter ?? 0, MIN_PAUSE_S) * 1000;
				await db.putMeta("status", { ...status });
				ctx.report({ type: "paused", until: status.pausedUntil });
			}
		}
	};
	const fatal = (err: unknown) => isCancelled(err) || err instanceof DailyLimit || signal.aborted;

	const failed: string[] = [];
	/** Artists the last scan couldn't check: due, however lately they were checked before that. */
	const again = new Set(status.failed);
	let inARow = 0;
	/** Check every ranked artist that's due, most relevant first. */
	const checkArtists = async (ranked: RankedArtist[]): Promise<ScanOutcome | null> => {
		const records = new Map(kept.artists.map((a) => [a.id, a]));
		const since = dueBefore(status, env.now());
		for (const artist of ranked) {
			const before = records.get(artist.id);
			if (before && before.checkedAt >= since && before.checkedAt <= env.now() && !again.has(artist.id)) continue;
			if (failed.includes(artist.id)) continue;
			let found: ArtistAlbum[];
			try {
				found = await request((o) => api.latest(artist.id, o));
			} catch (err) {
				if (err instanceof DailyLimit) return { kind: "capped", until: err.until, failed };
				if (fatal(err)) throw err;
				if (!isGone(err)) {
					failed.push(artist.id);
					if (++inARow >= MAX_FAILURES) return { kind: "stopped", error: err, failed };
					continue;
				}
				found = [];
			}
			inARow = 0;
			again.delete(artist.id);
			const now = env.now();
			const record: ArtistRecord = {
				id: artist.id,
				name: artist.name,
				checkedAt: now,
				releases: mergeReleases(before?.releases ?? [], found, now, !before),
			};
			records.set(record.id, record);
			kept.artists = [...records.values()];
			await db.putArtist(record);
			ctx.report({ type: "artist", record });
		}
		return null;
	};

	try {
		const now = env.now();
		const fresh =
			kept.meta.ranked && now - kept.meta.ranked.at < DAY && kept.meta.ranked.at <= now && ctx.mode === "auto";
		let outcome: ScanOutcome | null = null;
		if (fresh && kept.meta.ranked) {
			outcome = await checkArtists(kept.meta.ranked.artists);
		} else {
			const sources = new Sources(ctx, request, fatal);
			/** `complete`: every source was gathered, so the list holds for a day. */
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
		if (outcome) {
			status.failed = outcome.failed;
			return outcome;
		}
		status.finishedAt = env.now();
		status.failed = failed;
		return { kind: "done", failed };
	} catch (err) {
		if (err instanceof DailyLimit) return { kind: "capped", until: err.until, failed };
		throw err;
	} finally {
		if (!signal.aborted) await db.putMeta("status", { ...status });
	}
}

/** The artists' sources, gathered once per scan. */
class Sources {
	private kept: { id: string; artists: ArtistCount[] }[] = [];
	private read = new Map<string, PlaylistRecord>();
	private followed: Pick<Artist, "id" | "name">[] = [];
	private top: Pick<Artist, "id" | "name">[] = [];
	private mine: Playlist[] | null = null;
	private errors: unknown[] = [];

	constructor(
		private ctx: ScanContext,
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
		const fresh: PlaylistRecord[] = [];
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
			fresh.push(record);
		}
		this.ctx.kept.playlists = [...this.read.values()];
		await db.putPlaylists(fresh, drop);
		return fresh.length > 0 || drop.length > 0;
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
