/**
 * The app's pages, each a chunk of its own, and prefetching that code: for a link someone is about
 * to follow and, once the app is idle after start-up, for the pages people usually open next.
 */
import { useSyncExternalStore, type ComponentType } from "react";
import type { LoadOnDemand } from "./lib/onDemand";

type Loader = LoadOnDemand<{ default: ComponentType }>;

const listeners = new Set<() => void>();
/** A load was asked for or has ended. Told a moment later: React asks for a page's code while it renders. */
const tell = () => queueMicrotask(() => listeners.forEach((listener) => listener()));

/** One load, shared by everyone who asks for it. A failed one is tried again the next time. */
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
	updates: once(() => import("./pages/Updates")),
	notFound: once(() => import("./pages/NotFound")),
};

/** Dialogs any page can open, fetched the first time one opens (useOnDemand) or with `preloadLikelyPages`. */
export const dialogs = {
	entitySheet: once(() => import("./components/history/EntitySheet")),
	addToPlaylist: once(() => import("./components/library/AddToPlaylistDialog")),
	devlog: once(() => import("./components/devlog/DevlogPanel")),
	contextMenu: once(() => import("./components/devlog/ContextMenu")),
	queue: once(() => import("./components/player/QueueDialog")),
	queuePanel: once(() => import("./components/player/QueuePanel")),
	shortcuts: once(() => import("./components/layout/ShortcutsDialog")),
	consent: once(() => import("./components/auth/ConsentDialog")),
	devices: once(() => import("./components/player/DevicesDialog")),
	preview: once(() => import("./components/player/PreviewDock")),
};

/**
 * The full-screen player, fetched once the window has loaded (AppShell), and the words of its Lyrics
 * and Both views, fetched with it if it will open on one of them, or else once it's open.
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
	[/^\/updates$/, pages.updates],
	[/^\/setup$/, pages.setup],
	[/^\/callback$/, pages.callback],
];

/** Fetch code ahead of time: a failed load is tried again when it's needed. */
export function quietly(load: () => Promise<unknown>): Promise<void> {
	return load().then(
		() => undefined,
		() => undefined,
	);
}

const loaderOf = (pathname: string) => BY_PATH.find(([pattern]) => pattern.test(pathname))?.[1];

/** Load the code of the page `path` opens. Never rejects. */
export function prefetchPage(path: string): Promise<void> {
	const load = loaderOf(path.split(/[?#]/)[0]);
	return load ? quietly(load) : Promise.resolve();
}

const pageIsLoading = () => loaderOf(window.location.pathname)?.loading === true;
const onLoads = (listener: () => void) => {
	listeners.add(listener);
	return () => void listeners.delete(listener);
};

/** Whether the page in the address bar waits for its code; the page before stays on screen meanwhile. */
export const usePageLoading = (): boolean => useSyncExternalStore(onLoads, pageIsLoading);

/**
 * Fetch the first page's code as the app starts rather than once the first render reaches it.
 * Signed out, every page but set-up, the sign-in callback and updates is the landing page.
 */
export function prefetchFirstPage(path: string, signedOut: boolean): Promise<void> {
	if (!signedOut || ["/setup", "/callback", "/updates"].includes(path)) return prefetchPage(path);
	return quietly(pages.landing);
}

/** Shorter than this, a pointer is only passing over a link on its way somewhere else. */
const HOVER_INTENT_MS = 60;

/**
 * Get the code of the page a link opens once a mouse or pen rests on it, or it has keyboard focus. A
 * finger doesn't count, since it may be there to scroll, nor does a still pointer when the page is
 * redrawn under it (`pointerover` is reported again then, so this follows `pointermove`). Only code,
 * never Spotify's data: most links rested on aren't followed, and the requests Spotify allows are few.
 */
export function prefetchLinks(): () => void {
	let link: Element | null = null;
	let timer = 0;
	/** Forget the last link. Gives the path of this one if it's another link into the app. */
	const follow = (e: Event): string | null => {
		const next = e.target instanceof Element ? e.target.closest("a[href^='/']") : null;
		if (next === link) return null;
		link = next;
		window.clearTimeout(timer);
		return next?.getAttribute("href") ?? null;
	};
	const onMove = (e: PointerEvent) => {
		const path = e.pointerType === "touch" ? null : follow(e);
		if (path) timer = window.setTimeout(() => void prefetchPage(path), HOVER_INTENT_MS);
	};
	const onFocus = (e: FocusEvent) => {
		const path = follow(e);
		if (path) void prefetchPage(path);
	};
	document.addEventListener("pointermove", onMove, { passive: true });
	document.addEventListener("focusin", onFocus);
	return () => {
		window.clearTimeout(timer);
		document.removeEventListener("pointermove", onMove);
		document.removeEventListener("focusin", onFocus);
	};
}

/** Props that do as `prefetchLinks` does for a button that opens a page. */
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

/** Where people usually go from the Overview: the phone tabs, the other main stats, and what a cover or name opens. */
const LIKELY_NEXT = ["/top", "/library", "/search", "/now-playing", "/streams", "/insights", "/playlist/", "/artist/", "/album/"];

interface NetworkInformationLike {
	saveData?: boolean;
	effectiveType?: string;
}

function frugal(): boolean {
	const connection = (navigator as Navigator & { connection?: NetworkInformationLike }).connection;
	return Boolean(connection?.saveData || /(^|-)2g$/.test(connection?.effectiveType ?? ""));
}

/** After the page's code arrives, its data, the history and its charts still need the machine. */
const SETTLE_MS = 2_000;

/**
 * Fetch the likely next pages, and the code in `also`, at the first idle moment after start-up has
 * settled. They load side by side: one after another, the last could still be on its way on a slow
 * connection when someone opens it. Returns a function that stops it.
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
