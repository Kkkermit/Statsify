/**
 * New releases as the page and the widget show them: what's kept for the account, how the scan is
 * getting on, and starting it once a day (or on Check now). One scan at a time,
 * in this tab and, through a Web Lock, across tabs. A new session stops it and starts afresh.
 */
import { useEffect, useState } from "react";
import { create } from "zustand";
import { usePageVisible } from "../lib/hooks";
import { AuthError, currentSession, useAuth } from "../spotify/auth";
import { queryClient, sessionScope } from "../spotify/queries";
import * as endpoints from "../spotify/releaseEndpoints";
import type { Artist, Playlist, User } from "../spotify/types";
import { openReleasesDb, type Kept, type ReleasesDb } from "./db";
import { useLayout } from "../settings/layout";
import { getReleasesPrefs } from "../settings/pageOptions";
import { countUnseen, dedupe, visibleReleases, type Release } from "./releases";
import {
	browserEnv,
	carriesOn,
	DAILY_REQUESTS,
	DAY,
	isDue,
	isUnfinished,
	recentRequests,
	runScan,
	statusOf,
	type ScanApi,
	type ScanMode,
} from "./scan";
import { markSeen, seenAt } from "./seen";
import { useReleasesSummary } from "./summary";

/** Time between the scan's requests. */
export const PACE_MS = 1_000;
/** "Check now" again only after this long. */
export const CHECK_NOW_COOLDOWN = 15 * 60_000;

export interface ReleasesView {
	/** Null until it's known. */
	account: string | null;
	ready: boolean;
	/** Every kept release of the artists checked, one of each, newest first. */
	releases: Release[];
	artists: number;
	/** Of `artists`, those checked at least once. */
	checked: number;
	checkedAt: number | null;
	/** The last check was cut short: there are artists it hasn't got to. */
	unfinished: boolean;
	/** The scan running, with the artists checked so far of those to check. */
	progress: { done: number; of: number } | null;
	/** Spotify asked to slow down: nothing can be checked before then, Check now included. */
	pausedUntil: number | null;
	/** The same, for the check it cut short: when that carries on by itself. */
	resumeAt: number | null;
	/** The day's requests are spent: the next scan can start then. */
	cappedUntil: number | null;
	/** Artists the last scan couldn't check. */
	failed: number;
	/** The scan stopped after failures in a row: the last one. */
	stopped: unknown;
	/** Nothing could be gathered to check. */
	error: unknown;
	checkNowAt: number | null;
}

const INITIAL: ReleasesView = {
	account: null,
	ready: false,
	releases: [],
	artists: 0,
	checked: 0,
	checkedAt: null,
	unfinished: false,
	progress: null,
	pausedUntil: null,
	resumeAt: null,
	cappedUntil: null,
	failed: 0,
	stopped: null,
	error: null,
	checkNowAt: null,
};

export const useReleasesView = create<ReleasesView>(() => INITIAL);

interface Current {
	account: string;
	session: number;
	db: ReleasesDb;
	kept: Kept;
	scan: AbortController | null;
	/** Carries on with a check cut short, once its break is over. */
	timer?: ReturnType<typeof setTimeout>;
}

let current: Current | null = null;
let opening: { account: string; promise: Promise<Current | null> } | null = null;
/** Views of the page on screen: while one is, nothing found counts as unseen. */
let viewers = 0;

/** The account New releases keeps things for: "demo", or "user:<id>" once Spotify has said who's signed in. */
export function releasesAccount(state = useAuth.getState()): string | null {
	if (state.status === "demo") return "demo";
	return state.status === "signed-in" && state.tokens?.account ? `user:${state.tokens.account}` : null;
}

/** The count in the sidebar: what was found since the user last looked, in the period and kinds they show. */
function updateSummary(): void {
	const view = useReleasesView.getState();
	const { days, kinds } = getReleasesPrefs();
	const seen = view.account ? seenAt(view.account) : undefined;
	const unseen = viewers > 0 ? 0 : countUnseen(visibleReleases(view.releases, days, kinds, Date.now()), seen);
	if (useReleasesSummary.getState().unseen !== unseen) useReleasesSummary.setState({ unseen });
}

function publish(patch: Partial<ReleasesView> = {}): void {
	const c = current;
	if (!c) return;
	const now = Date.now();
	const ranked = c.kept.meta.ranked;
	const status = statusOf(c.kept);
	const records = new Map(c.kept.artists.map((a) => [a.id, a]));
	// Once every source has been gathered, only the artists still among them count.
	const shown = ranked && ranked.at > 0 ? new Set(ranked.artists.map((a) => a.id)) : null;
	const releases = dedupe(c.kept.artists.flatMap((a) => (!shown || shown.has(a.id) ? a.releases : [])));
	const artists = ranked?.artists ?? [];
	const failed = new Set(status.failed);
	const unfinished = isUnfinished(status);
	const waiting = !c.scan && unfinished && status.resumeAt > now;
	const requests = recentRequests(c.kept, now);
	const capped = !c.scan && requests.length >= DAILY_REQUESTS && (unfinished || isDue(c.kept, now));
	const view = useReleasesView.getState();
	useReleasesView.setState({
		account: c.account,
		ready: true,
		releases,
		artists: artists.length,
		checked: artists.filter((a) => records.has(a.id) && !failed.has(a.id)).length,
		checkedAt: status.finishedAt,
		unfinished,
		progress:
			view.progress && c.scan
				? {
						done: artists.filter((a) => (records.get(a.id)?.checkedAt ?? -1) >= (status.startedAt ?? now)).length,
						of: artists.length,
					}
				: view.progress,
		pausedUntil: status.pausedUntil > now ? status.pausedUntil : null,
		resumeAt: waiting && status.pausedUntil > 0 ? status.resumeAt : null,
		cappedUntil: capped ? requests[0] + DAY : null,
		failed: status.failed.length,
		checkNowAt: status.checkNowAt,
		...patch,
	});
	updateSummary();
}

function reset(): void {
	current?.scan?.abort(new AuthError("Session changed", "cancelled"));
	clearTimeout(current?.timer);
	current = null;
	opening = null;
	useReleasesView.setState(INITIAL);
	useReleasesSummary.setState({ unseen: 0 });
}

// Another account's releases must never show, nor its scan carry on, in a new session.
useAuth.subscribe((state, before) => {
	if (state.session !== before.session || state.status !== before.status) reset();
});
useLayout.subscribe((state, before) => {
	if (state.releases !== before.releases) updateSummary();
});

/** What's kept for `account`, read once per session. */
function open(account: string): Promise<Current | null> {
	if (current?.account === account && current.session === currentSession()) return Promise.resolve(current);
	if (opening?.account === account) return opening.promise;
	// Spotify said the sign-in is another account than last time: the old one's scan stops here.
	current?.scan?.abort(new AuthError("Account changed", "cancelled"));
	clearTimeout(current?.timer);
	const session = currentSession();
	const promise = (async () => {
		const db = await openReleasesDb(account, session);
		const kept = await db.read().catch((): Kept => ({ artists: [], playlists: [], meta: {} }));
		if (currentSession() !== session || releasesAccount() !== account) return null;
		current = { account, session, db, kept, scan: null };
		publish();
		return current;
	})();
	opening = { account, promise };
	void promise
		.finally(() => {
			if (opening?.promise === promise) opening = null;
		})
		.catch(() => undefined);
	return promise;
}

function scanApi(account: string): ScanApi {
	return {
		latest: endpoints.getArtistLatest,
		playlistsPage: endpoints.getPlaylistsPage,
		playlistItemsPage: endpoints.getPlaylistItemsPage,
		followedPage: endpoints.getFollowedPage,
		topArtists: endpoints.getTopArtistsPaced,
		// The demo's lists aren't kept.
		keptPlaylists: () =>
			account === "demo"
				? Promise.resolve([])
				: import("../library/keptArtists").then(
						(cache) => cache.keptPlaylistArtists(account.slice("user:".length)),
						() => [],
					),
		cached: () => {
			const scope = sessionScope();
			return {
				playlists: queryClient.getQueryData<Playlist[]>([scope, "playlists"]),
				followed: queryClient.getQueryData<Artist[]>([scope, "followed"]),
				top: {
					medium_term: queryClient.getQueryData<Artist[]>([scope, "top-artists", "medium_term"]),
					long_term: queryClient.getQueryData<Artist[]>([scope, "top-artists", "long_term"]),
				},
			};
		},
	};
}

/** The kept releases, written to only until `signal` aborts: a scan stopped mid-way must not write over the next account's. */
function until(db: ReleasesDb, signal: AbortSignal): ReleasesDb {
	const unless =
		<A extends unknown[]>(write: (...args: A) => Promise<void>) =>
		(...args: A) =>
			signal.aborted ? Promise.resolve() : write(...args);
	return {
		read: () => db.read(),
		putArtist: unless(db.putArtist),
		putPlaylists: unless(db.putPlaylists),
		putMeta: unless(db.putMeta),
	};
}

const lockOf = (account: string) => `ss.releases-scan:${account}`;

/** Whether another tab is scanning for the account now. */
async function scannedElsewhere(account: string): Promise<boolean> {
	const locks = await navigator.locks?.query().catch(() => null);
	return locks?.held?.some((lock) => lock.name === lockOf(account)) ?? false;
}

/** Run `scan` unless another tab is scanning for the account (it then answers "busy"). */
function alone<T>(account: string, scan: () => Promise<T>): Promise<T | "busy"> {
	const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
	if (!locks) return scan();
	return locks.request(lockOf(account), { ifAvailable: true }, (lock) => (lock ? scan() : "busy"));
}

/**
 * Carry on by itself with a check cut short, once its break is over: while the page is open (it
 * says when) or the daily check is on. After a restart, whatever checks next does.
 */
function carryOnLater(c: Current): void {
	clearTimeout(c.timer);
	const status = statusOf(c.kept);
	const wait = status.resumeAt - Date.now();
	if (!isUnfinished(status) || wait <= 0) return;
	c.timer = setTimeout(
		() => {
			if (current === c && (viewers > 0 || getReleasesPrefs().background)) void refreshReleases(c.account);
		},
		// A longer wait than a timer can hold would end at once.
		Math.min(wait, DAY),
	);
}

/** What another tab has checked since this one read what's kept. */
async function readAgain(c: Current): Promise<void> {
	const kept = await c.db.read().catch(() => null);
	// Older than what this tab has done: its writes failed (no space left).
	if (!kept || (statusOf(kept).startedAt ?? 0) < (statusOf(c.kept).startedAt ?? 0)) return;
	if (!c.scan) c.kept = { ...kept, lists: c.kept.lists };
}

export type RefreshResult = "started" | "fresh" | "busy" | "elsewhere" | "cooldown" | "capped" | "paused";

/**
 * Check for new releases: "auto" once a day, "now" for everything again (once per
 * CHECK_NOW_COOLDOWN), "retry" for the artists that couldn't be checked. All of them carry on with
 * a check cut short instead. Resolves when the scan has started, or with why it hasn't.
 */
export async function refreshReleases(account: string, mode: ScanMode = "auto"): Promise<RefreshResult> {
	const c = await open(account);
	const elsewhere = mode !== "auto" && (await scannedElsewhere(account));
	if (c && mode === "auto" && !c.scan && isDue(c.kept, Date.now())) await readAgain(c);
	if (!c || c !== current || c.scan) return "busy";
	// Before Check now counts as pressed: it would check nothing and still wait out the cooldown.
	if (elsewhere) return "elsewhere";
	const now = Date.now();
	const status = statusOf(c.kept);
	if (mode === "auto" && !isDue(c.kept, now)) {
		publish();
		carryOnLater(c);
		return "fresh";
	}
	if (status.pausedUntil > now) return "paused";
	if (
		mode === "now" &&
		!carriesOn(status, mode, now) &&
		status.checkNowAt !== null &&
		status.checkNowAt <= now &&
		now - status.checkNowAt < CHECK_NOW_COOLDOWN
	)
		return "cooldown";
	if (recentRequests(c.kept, now).length >= DAILY_REQUESTS) {
		publish();
		return "capped";
	}
	clearTimeout(c.timer);
	const abort = new AbortController();
	c.scan = abort;
	publish({ progress: { done: 0, of: 0 }, stopped: null, error: null });
	const report = () => {
		if (current === c) publish();
	};
	const me =
		account === "demo" ? (queryClient.getQueryData<User>(["demo", "me"])?.id ?? null) : account.slice("user:".length);
	void alone(account, () =>
		runScan({
			api: scanApi(account),
			db: until(c.db, abort.signal),
			kept: c.kept,
			me,
			session: c.session,
			signal: abort.signal,
			env: browserEnv,
			gap: account === "demo" ? 0 : PACE_MS,
			mode,
			report,
		}),
	).then(
		async (outcome) => {
			if (current !== c) return;
			c.scan = null;
			if (outcome === "busy") {
				// Another tab is scanning: show what it has kept so far.
				c.kept = await c.db.read().catch(() => c.kept);
				publish({ progress: null });
			} else publish({ progress: null, stopped: outcome.kind === "stopped" ? outcome.error : null });
			carryOnLater(c);
		},
		(err: unknown) => {
			if (current !== c) return;
			c.scan = null;
			publish({ progress: null, error: err instanceof AuthError && err.code === "cancelled" ? null : err });
			carryOnLater(c);
		},
	);
	return "started";
}

/** The view for the account signed in; using it checks for new releases, once a day. */
export function useReleases(): ReleasesView {
	const account = useAuth((s) => releasesAccount(s));
	const visible = usePageVisible();
	useEffect(() => {
		if (account && visible) void refreshReleases(account);
	}, [account, visible]);
	const view = useReleasesView();
	return view.account === account ? view : INITIAL;
}

/**
 * While the page is on screen, what it shows counts as seen. Returns when the user last looked
 * before this visit: releases found after that are new to them.
 */
export function useSeenSince(account: string | null): number | undefined {
	const [since, setSince] = useState(() => ({ account, at: account ? seenAt(account) : undefined }));
	if (since.account !== account) setSince({ account, at: account ? seenAt(account) : undefined });
	useEffect(() => {
		if (!account) return;
		viewers += 1;
		markSeen(account);
		updateSummary();
		const onHide = () => {
			if (document.visibilityState === "hidden") markSeen(account);
		};
		document.addEventListener("visibilitychange", onHide);
		return () => {
			document.removeEventListener("visibilitychange", onHide);
			viewers -= 1;
			markSeen(account);
			updateSummary();
		};
	}, [account]);
	return since.account === account ? since.at : undefined;
}

/** Test helper: forget everything, as a new page would. */
export function resetReleasesForTests(): void {
	reset();
	viewers = 0;
}

/** How often the daily check asks whether a day has passed. */
const ASK_EVERY_MS = 60 * 60_000;

/**
 * The daily check, from when this code loads: at the next idle moment, two minutes after each new
 * session, and every hour, for someone who has looked at New releases before. Reading what's kept
 * also brings the sidebar's count up to date.
 */
function startInBackground(): void {
	const check = () => {
		const account = releasesAccount();
		if (!account || seenAt(account) === undefined) return;
		if (getReleasesPrefs().background) void refreshReleases(account);
		else void open(account);
	};
	// Safari has no requestIdleCallback.
	const soon = () => void (window.requestIdleCallback ?? setTimeout)(check);
	soon();
	setInterval(check, ASK_EVERY_MS);
	// A sign-in later on is checked as a start-up is: two minutes in.
	useAuth.subscribe((state, before) => {
		if (state.session !== before.session) setTimeout(soon, 2 * 60_000);
	});
}

startInBackground();
