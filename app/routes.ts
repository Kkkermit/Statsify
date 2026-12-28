/**
 * The app's pages, each in its own lazily loaded chunk, and prefetching that code before it's
 * needed: when someone shows intent (hovers or focuses a link to the page) and, once the app is
 * idle after start-up, for the pages people usually open next. Every caller shares one load per
 * page, so a page whose code is already here costs nothing, and the route itself (React.lazy)
 * picks up a load that's already under way.
 */
import { useSyncExternalStore, type ComponentType } from "react";
import type { LoadOnDemand } from "./lib/onDemand";

type Loader = LoadOnDemand<{ default: ComponentType }>;

const listeners = new Set<() => void>();
/** A load was asked for or has ended. Told a moment later: React asks for a page's code while it renders. */
const tell = () => queueMicrotask(() => listeners.forEach((listener) => listener()));

/** One load per page, shared by the route, hovers and the idle preload. A failed one can be tried again. */
export function once<T>(load: () => Promise<T>): LoadOnDemand<T> {
	let promise: Promise<T> | null = null;
	const ended = () => {
		shared.loading = false;
		tell();
	};
	const shared: LoadOnDemand<T> = () => {
		tell();
		if (promise) return promise;
		shared.loading = true;
		return (promise = load().then(
			(module) => {
				ended();
				return (shared.ready = module);
			},
			(err: unknown) => {
				promise = null;
				ended();
				throw err;
			},
		));
	};
	return shared;
}

export const pages = {
	landing: once(() => import("./pages/Landing")),
	setup: once(() => import("./pages/Setup")),
	callback: once(() => import("./pages/Callback")),
	overview: once(() => import("./pages/Overview")),
	top: once(() => import("./pages/Top")),
	recent: once(() => import("./pages/Recent")),
	streams: once(() => import("./pages/Streams")),
	insights: once(() => import("./pages/Insights")),
	library: once(() => import("./pages/Library")),
	releases: once(() => import("./pages/Releases")),
	playlist: once(() => import("./pages/Playlist")),
	artist: once(() => import("./pages/Artist")),
	album: once(() => import("./pages/Album")),
	search: once(() => import("./pages/Search")),
	nowPlaying: once(() => import("./pages/NowPlaying")),
	lyrics: once(() => import("./pages/Lyrics")),
	importHistory: once(() => import("./pages/Import")),
	settings: once(() => import("./pages/Settings")),
	notFound: once(() => import("./pages/NotFound")),
};

/**
 * Dialogs any page can open, not needed to start: each is fetched the first time it opens
 * (useOnDemand), or with the likely next pages once the app is idle, so it's usually here by then.
 */
export const dialogs = {
	entitySheet: once(() => import("./components/history/EntitySheet")),
	addToPlaylist: once(() => import("./components/library/AddToPlaylistDialog")),
	devlog: once(() => import("./components/devlog/DevlogPanel")),
	queue: once(() => import("./components/player/QueueDialog")),
	queuePanel: once(() => import("./components/player/QueuePanel")),
	shortcuts: once(() => import("./components/layout/ShortcutsDialog")),
	consent: once(() => import("./components/auth/ConsentDialog")),
	devices: once(() => import("./components/player/DevicesDialog")),
	preview: once(() => import("./components/player/PreviewDock")),
};

/**
 * The full-screen player, fetched once the window has loaded (AppShell), and the words its Lyrics and
 * Both views show: fetched with it when it will open on one of them, or else once it's open.
 */
export const fullScreen = {
	player: once(() => import("./components/immersive/Immersive")),
	lyrics: once(() => import("./components/lyrics/LyricsPanel")),
};

/** Which page a path opens (the same table as the router in App.tsx). */
const BY_PATH: [RegExp, Loader][] = [
	[/^\/$/, pages.overview],
	[/^\/top(\/|$)/, pages.top],
	[/^\/recent$/, pages.recent],
	[/^\/streams$/, pages.streams],
	[/^\/insights$/, pages.insights],
	[/^\/library$/, pages.library],
	[/^\/releases$/, pages.releases],
	[/^\/playlist\//, pages.playlist],
	[/^\/artist\//, pages.artist],
	[/^\/album\//, pages.album],
	[/^\/search$/, pages.search],
	[/^\/now-playing$/, pages.nowPlaying],
	[/^\/lyrics$/, pages.lyrics],
	[/^\/import$/, pages.importHistory],
	[/^\/settings$/, pages.settings],
	[/^\/setup$/, pages.setup],
	[/^\/callback$/, pages.callback],
];

/** Fetch code ahead of time. Never rejects: a failed load is tried again when it's needed. */
export function quietly(load: () => Promise<unknown>): Promise<void> {
	return load().then(
		() => undefined,
		() => undefined,
	);
}

const loaderOf = (pathname: string) => BY_PATH.find(([pattern]) => pattern.test(pathname))?.[1];

/** Load the code of the page `path` opens, if it isn't here yet. Never rejects. */
export function prefetchPage(path: string): Promise<void> {
	const load = loaderOf(path.split(/[?#]/)[0]);
	return load ? quietly(load) : Promise.resolve();
}

const pageIsLoading = () => loaderOf(window.location.pathname)?.loading === true;
const onLoads = (listener: () => void) => {
	listeners.add(listener);
	return () => void listeners.delete(listener);
};

/** Whether the page in the address bar is waiting for its code (the one before it stays on screen meanwhile). */
export const usePageLoading = (): boolean => useSyncExternalStore(onLoads, pageIsLoading);

/**
 * Start fetching the first page's code as the app starts, while it sets itself up, rather than
 * once the first render reaches it (a good part of a second on a slow phone). Signed out, every
 * page but set-up and the sign-in callback is the landing page.
 */
export function prefetchFirstPage(path: string, signedOut: boolean): Promise<void> {
	if (!signedOut || path === "/setup" || path === "/callback") return prefetchPage(path);
	return quietly(pages.landing);
}

/** A pointer passing over a link on its way somewhere else isn't intent; resting on it this long is. */
const HOVER_INTENT_MS = 60;
/** And this long, enough to spend a request to Spotify on. */
const DATA_INTENT_MS = 200;

/**
 * Get what a link opens while someone is about to follow it, whichever link in the app it is: its
 * page's code, then (`data`, given the path) what the page asks Spotify for. A mouse or pen moved
 * onto the link and resting there, or keyboard focus, counts. A finger doesn't, since it may be
 * there to scroll, nor does a still pointer when the page is redrawn under it (`pointerover` is
 * reported again then, so this follows `pointermove`). Returns a function that stops it.
 */
export function prefetchLinks(data: (path: string) => void): () => void {
	let link: Element | null = null;
	let timers: number[] = [];
	/** Forget the last link; the path of this one when it's another link into the app. */
	const follow = (e: Event): string | null => {
		const next = e.target instanceof Element ? e.target.closest("a[href^='/']") : null;
		if (next === link) return null;
		link = next;
		timers.forEach(window.clearTimeout);
		timers = [];
		return next?.getAttribute("href") ?? null;
	};
	const dataSoon = (path: string) => {
		if (!frugal()) timers.push(window.setTimeout(() => data(path), DATA_INTENT_MS));
	};
	const onMove = (e: PointerEvent) => {
		const path = e.pointerType === "touch" ? null : follow(e);
		if (!path) return;
		timers.push(window.setTimeout(() => void prefetchPage(path), HOVER_INTENT_MS));
		dataSoon(path);
	};
	const onFocus = (e: FocusEvent) => {
		const path = follow(e);
		if (!path) return;
		void prefetchPage(path);
		// A click or a tap focuses the link too, and opens it by itself.
		if (link?.matches(":focus-visible")) dataSoon(path);
	};
	document.addEventListener("pointermove", onMove, { passive: true });
	document.addEventListener("focusin", onFocus);
	return () => {
		timers.forEach(window.clearTimeout);
		document.removeEventListener("pointermove", onMove);
		document.removeEventListener("focusin", onFocus);
	};
}

/** Props that load a page's code the same way, for a button that opens one (`prefetchLinks` sees to links). */
export function prefetchOnIntent(to: string): { onPointerEnter: () => void; onPointerLeave: () => void; onFocus: () => void } {
	let timer = 0;
	return {
		onPointerEnter: () => {
			window.clearTimeout(timer);
			timer = window.setTimeout(() => void prefetchPage(to), HOVER_INTENT_MS);
		},
		onPointerLeave: () => window.clearTimeout(timer),
		onFocus: () => void prefetchPage(to),
	};
}

/**
 * Where people usually go from the overview: the phone tabs, the other main stats, and what a cover
 * or a name opens (on a touch screen nothing says so before the tap).
 */
export const LIKELY_NEXT = ["/top", "/library", "/search", "/now-playing", "/streams", "/insights", "/playlist/", "/artist/", "/album/"];

interface NetworkInformationLike {
	saveData?: boolean;
	effectiveType?: string;
}

/** The person asked to save data, or the connection is too slow to spend on guesses. */
function frugal(): boolean {
	const connection = (navigator as Navigator & { connection?: NetworkInformationLike }).connection;
	return Boolean(connection?.saveData || /(^|-)2g$/.test(connection?.effectiveType ?? ""));
}

/**
 * Start-up work goes on after the page's code arrives (its data, the history, deferred charts);
 * fetching and running other pages' code then would slow it down on a slow machine.
 */
const SETTLE_MS = 2_000;

/**
 * Once the page on screen has its code, the window has loaded and start-up work has settled,
 * fetch the likely next pages when the browser is next idle, so they never compete with what's on
 * screen or delay the first paint. They load side by side: one after another, the last could still
 * be on its way when someone opens it on a slow connection. `also` loads other code then too (the
 * dialogs any page can open). Returns a function that stops it.
 */
export function preloadLikelyPages(
	current: string,
	{
		next = LIKELY_NEXT,
		prefetch = prefetchPage,
		also = [],
	}: { next?: readonly string[]; prefetch?: (path: string) => Promise<void>; also?: readonly (() => Promise<unknown>)[] } = {},
): () => void {
	if (frugal()) return () => undefined;
	let stopped = false;
	// Safari has no requestIdleCallback: the settle timer alone stands in.
	const hasIdle = "requestIdleCallback" in window;
	let settle = 0;
	let idle = 0;
	const run = () => {
		for (const path of next) if (path !== current) void prefetch(path);
		for (const load of also) void quietly(load);
	};
	const start = () => {
		if (stopped) return;
		settle = window.setTimeout(() => {
			if (hasIdle) idle = window.requestIdleCallback(run, { timeout: 5_000 });
			else run();
		}, SETTLE_MS);
	};
	void prefetch(current).then(() => {
		if (stopped) return;
		if (document.readyState === "complete") start();
		else window.addEventListener("load", start, { once: true });
	});
	return () => {
		stopped = true;
		window.removeEventListener("load", start);
		window.clearTimeout(settle);
		if (hasIdle) window.cancelIdleCallback(idle);
	};
}
