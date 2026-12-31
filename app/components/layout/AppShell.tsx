import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, type MouseEvent, type ReactNode, type RefObject } from "react";
import { Outlet } from "react-router";
import { useHistory } from "../../history/store";
import { syncRecentPlays } from "../../history/sync";
import { closeAddToPlaylist, openAddToPlaylist, useAddToPlaylist } from "../../library/addToPlaylistStore";
import { cn } from "../../lib/cn";
import { useInterval, usePageVisible } from "../../lib/hooks";
import { couldNotOpen, useOnDemand } from "../../lib/onDemand";
import { toast } from "../../lib/notify";
import { onTrayAction, setTrayTooltip } from "../../lib/platform";
import { usePlaybackPolling } from "../../player/polling";
import { usePreview } from "../../player/preview";
import { closeQueueWindow, hideQueuePanel, openQueueWindow, QUEUE_BUTTON, QUEUE_PANEL, toggleQueue, useQueueBeside, useQueueWindow } from "../../player/queueView";
import { useResumePlayback } from "../../player/resume";
import { usePlayer } from "../../player/store";
import { checkReleasesAfterStartup } from "../../releases/startupCheck";
import { dialogs, fullScreen, preloadLikelyPages, quietly, usePageLoading } from "../../routes";
import { useAuth } from "../../spotify/auth";
import { askConsent, closeConsent, useConsent } from "../../spotify/consent";
import { onRateLimit } from "../../spotify/pace";
import { useAccountId } from "../../spotify/queries";
import { AlbumBackdrop } from "../../visuals/AlbumBackdrop";
import { closeImmersive, openImmersive, rememberedView, useFullscreen } from "../../visuals/fullscreen";
import { CustomiseEndsElsewhere } from "../customise/CustomiseButton";
import { loadReorder } from "../customise/useReorder";
import { useEntitySheet } from "../history/sheetStore";
import { ScrollContext } from "../media/scrollContext";
import { PlayerBar } from "../player/PlayerBar";
import { MobileNav } from "./MobileNav";
import { LiveAnnouncer, Toasts } from "./Toasts";
import { Sidebar } from "./Sidebar";
import { TitleBar } from "./TitleBar";
import { TopBar } from "./TopBar";
import { useRouteFocus } from "./useRouteFocus";
import { closeShortcuts, openShortcuts, useShortcutsList } from "./shortcutsStore";
import { useShortcuts } from "./useShortcuts";

/**
 * Fetched as soon as the window has loaded, not on the first F: the window would turn solid for full screen
 * before the player could draw. The lyrics view comes too only if F opens it.
 */
function usePreloadPlayer() {
	useEffect(() => {
		const load = () => {
			void quietly(fullScreen.player);
			if (rememberedView() !== "cover") void quietly(fullScreen.lyrics);
		};
		if (document.readyState === "complete") load();
		else window.addEventListener("load", load, { once: true });
		return () => window.removeEventListener("load", load);
	}, []);
}

/**
 * The router keeps the page before on screen until a page's code is here, so without this a click on a slow
 * connection seems to do nothing. Out of the layout, so nothing moves as it comes and goes.
 */
function PageProgress() {
	return (
		<div role="status" className="loader pointer-events-none relative z-10 -mb-0.5 h-0.5 shrink-0">
			<span className="sr-only">Loading page</span>
			<span aria-hidden className="block size-full origin-left animate-progress bg-accent-text" />
		</div>
	);
}

const SYNC_EVERY_MS = 10 * 60_000;
/** A finished song reaches recently played a little late. */
const SYNC_AFTER_SONG_MS = 45_000;

/** Loads this account's history and keeps "recently played" flowing into it. */
function useHistorySync() {
	const status = useAuth((s) => s.status);
	const account = useAccountId();
	const load = useHistory((s) => s.load);
	const visible = usePageVisible();
	const owner = status === "demo" ? "demo" : account;
	const real = Boolean(owner && owner !== "demo");
	const songUri = usePlayer((s) => s.state?.item?.uri ?? null);
	const sync = useCallback(() => {
		if (owner && owner !== "demo") void syncRecentPlays(owner).catch(() => undefined);
	}, [owner]);
	useEffect(() => {
		if (owner) void load(owner);
	}, [owner, load]);
	useEffect(() => {
		if (visible) sync();
	}, [sync, visible]);
	// Also while hidden: Spotify only remembers the last 50 plays.
	useInterval(sync, real ? SYNC_EVERY_MS : null);
	useEffect(() => {
		if (!real || !songUri) return;
		const id = window.setTimeout(sync, SYNC_AFTER_SONG_MS);
		return () => window.clearTimeout(id);
	}, [real, songUri, sync]);
}

function useDesktopIntegration() {
	// A string, so polls that find the same song change nothing.
	const tooltip = usePlayer((s) => {
		const track = s.state?.item;
		return track ? [track.name, track.artists.map((a) => a.name).join(", ")].filter(Boolean).join(" · ") : "Statsify";
	});
	useEffect(() => {
		void setTrayTooltip(tooltip);
	}, [tooltip]);
	// Signed out, the shell goes: the tray stops naming the last account's song.
	useEffect(() => () => void setTrayTooltip("Statsify"), []);
	useEffect(() => {
		let off: (() => void) | undefined;
		let disposed = false;
		void onTrayAction((action) => {
			const p = usePlayer.getState();
			if (action === "play-pause") void p.togglePlay();
			else if (action === "next") void p.next();
			else if (action === "previous") void p.previous();
		}).then((fn) => {
			// Cleaned up before the listener was ready (StrictMode, a quick unmount).
			if (disposed) fn();
			else off = fn;
		});
		return () => {
			disposed = true;
			off?.();
		};
	}, []);
}

/** Says why nothing new shows while requests wait out a limit of Spotify's. */
function useRateLimitNotice() {
	useEffect(
		() =>
			onRateLimit((wait) => {
				if (wait < 3) return;
				toast("Spotify asked Statsify to slow down", { description: `Everything carries on by itself in about ${Math.ceil(wait)} seconds.` });
			}),
		[],
	);
}

/** Draws nothing, so that the song and polls it follows don't re-render the whole shell. */
function BackgroundWork() {
	usePlaybackPolling();
	useHistorySync();
	useDesktopIntegration();
	useResumePlayback();
	useRateLimitNotice();
	useEffect(checkReleasesAfterStartup, []);
	return null;
}

function EntitySheetOnDemand() {
	const open = useEntitySheet((s) => s.stack.length > 0);
	const code = useOnDemand(dialogs.entitySheet, open, () => {
		const { stack, close, open: reopen } = useEntitySheet.getState();
		const entry = stack[stack.length - 1];
		close();
		if (entry) couldNotOpen("the details", () => reopen(entry));
	});
	return code ? <code.EntitySheet /> : null;
}

function AddToPlaylistOnDemand() {
	const open = useAddToPlaylist((s) => s.track !== null);
	const code = useOnDemand(dialogs.addToPlaylist, open, () => {
		const track = useAddToPlaylist.getState().track;
		closeAddToPlaylist();
		if (track) couldNotOpen("“Add to playlist”", () => openAddToPlaylist(track));
	});
	return code ? <code.AddToPlaylistDialog /> : null;
}

function QueueOnDemand() {
	const open = useQueueWindow((s) => s.open);
	const code = useOnDemand(dialogs.queue, open, () => {
		closeQueueWindow();
		couldNotOpen("the queue", openQueueWindow);
	});
	return code ? <code.QueueDialog /> : null;
}

/** As the panel goes, focus inside it moves to the Queue button rather than to the top of the page. */
const handFocusOn = (panel: HTMLElement) => () => {
	if (panel.contains(document.activeElement)) document.getElementById(QUEUE_BUTTON)?.focus();
};

/** The queue docked on the right. Its place is there before its code, so the page doesn't move. */
function QueueBeside() {
	const shown = useQueueBeside();
	const code = useOnDemand(dialogs.queuePanel, shown, () => {
		hideQueuePanel();
		couldNotOpen("the queue", toggleQueue);
	});
	// The window grew wide enough for the panel while the Queue window was open over it.
	useEffect(() => {
		if (shown) closeQueueWindow();
	}, [shown]);
	return shown ? (
		<aside
			ref={handFocusOn}
			id={QUEUE_PANEL}
			aria-label="Queue"
			// Only Esc from inside: a menu or dialog opened from it is drawn elsewhere and has its own.
			onKeyDown={(e) => {
				if (e.key !== "Escape" || e.defaultPrevented || !e.currentTarget.contains(e.target as Node)) return;
				// Taken, so that it doesn't close a preview or a toast too.
				e.preventDefault();
				hideQueuePanel();
			}}
			className="chrome relative flex w-80 shrink-0 animate-fade-in flex-col border-l border-line"
		>
			{code ? <code.QueuePanel /> : null}
		</aside>
	) : null;
}

function PreviewOnDemand() {
	const open = usePreview((s) => s.track !== null);
	const code = useOnDemand(dialogs.preview, open, () => {
		const { track, close, open: reopen } = usePreview.getState();
		close();
		if (track) couldNotOpen("the preview", () => reopen(track));
	});
	return code ? <code.PreviewDock /> : null;
}

/** The "Sign in again" prompt, and the wait for the browser (desktop). */
function ConsentOnDemand() {
	const asked = useConsent((s) => s.feature !== null);
	const signingIn = useAuth((s) => s.signingIn);
	const open = asked || signingIn;
	const code = useOnDemand(dialogs.consent, open, () => {
		const feature = useConsent.getState().feature;
		closeConsent();
		if (feature) couldNotOpen("the “Sign in again” prompt", () => askConsent(feature));
	});
	return code ? <code.ConsentDialog /> : null;
}

function ShortcutsOnDemand() {
	const open = useShortcutsList((s) => s.open);
	const code = useOnDemand(dialogs.shortcuts, open, () => {
		closeShortcuts();
		couldNotOpen("the keyboard shortcuts", openShortcuts);
	});
	return code ? <code.ShortcutsDialog open={open} onClose={closeShortcuts} /> : null;
}

/*
 * What the panel and the preview change in the shell is state here rather than `:has()` in the stylesheet: a
 * `:has()` this high up makes the browser look at the whole page again for every row a long list adds as it
 * scrolls. Each of these renders without its children.
 */

/** For what floats over the page: --queue-w is the room it leaves the side panel, --player-h the player bar. */
function Frame({ immersive, children }: { immersive: boolean; children: ReactNode }) {
	const beside = useQueueBeside() && !immersive;
	// For the page around the app (index.css): what a see-through window is painted with.
	useLayoutEffect(() => {
		const { dataset } = document.documentElement;
		dataset.inApp = "true";
		return () => void delete dataset.inApp;
	}, []);
	return (
		<div
			className={cn(
				"relative isolate flex h-dvh flex-col overflow-hidden [--player-h:calc(8.5rem_+_env(safe-area-inset-bottom))] md:[--player-h:calc(5.5rem_+_env(safe-area-inset-bottom))] low:[--player-h:calc(3rem_+_env(safe-area-inset-bottom))]!",
				beside ? "[--queue-w:20rem]" : "[--queue-w:0rem]",
			)}
		>
			{children}
		</div>
	);
}

/**
 * Where pages scroll. It keeps a scrollbar's room, as the top bar does, so pages line up with it whether they
 * scroll or not, but for one with its own background that scrolls inside (the Lyrics page's `data-fills-main`
 * on `<html>`). Scroll padding: focus rings at the top and bottom edges stay whole.
 */
function PagePane({ scrollRef, children }: { scrollRef: RefObject<HTMLElement | null>; children: ReactNode }) {
	const preview = usePreview((s) => s.track !== null);
	return (
		<main
			ref={scrollRef}
			id="main"
			tabIndex={-1}
			className={cn(
				"relative min-h-0 flex-1 overflow-y-auto overscroll-contain will-change-scroll [scrollbar-gutter:stable] in-data-fills-main:[scrollbar-gutter:auto] focus:outline-none",
				// A 30-second preview floats over the page's end: room for the dock at its tallest (Spotify's player).
				preview ? "scroll-pt-2 scroll-pb-[min(11rem,50%)] pb-30" : "scroll-py-2",
			)}
		>
			{children}
		</main>
	);
}

const SKIP = "sr-only-focusable fixed top-2 left-2 z-[90] rounded-full bg-accent px-4 py-2 font-bold text-accent-ink";

/** To its first control on show (the phone's bar and the wide one are both there). */
function skipToPlayer(e: MouseEvent) {
	// An address of its own would be a move to the router, which gives focus to the page.
	e.preventDefault();
	const controls = document.querySelectorAll<HTMLElement>("#player :is(a, button)");
	Array.from(controls).find((el) => el.offsetParent)?.focus();
}

export function AppShell() {
	const scrollRef = useRef<HTMLElement>(null);
	// Here rather than in PageProgress: React shows a page that suspended up to 300 ms late unless the shell
	// renders again, which this does as the code arrives.
	const pageLoading = usePageLoading();
	useEffect(() => preloadLikelyPages(window.location.pathname, { also: [...Object.values(dialogs), loadReorder] }), []);
	usePreloadPlayer();
	useShortcuts();
	useRouteFocus(scrollRef);
	const playerWanted = useFullscreen((s) => s.view !== null);
	// The app stays on screen until the player's code is here, or if it can't be fetched: an error thrown here
	// would take the whole shell with it, player bar included.
	const player = useOnDemand(fullScreen.player, playerWanted, () => {
		void closeImmersive();
		couldNotOpen("the full-screen player", () => void openImmersive());
	});
	const immersive = playerWanted && player !== null;

	return (
		<ScrollContext.Provider value={scrollRef}>
			<BackgroundWork />
			<CustomiseEndsElsewhere />
			<Frame immersive={immersive}>
				<a href="#main" className={SKIP}>
					Skip to content
				</a>
				<a href="#player" onClick={skipToPlayer} className={SKIP}>
					Skip to player
				</a>
				<AlbumBackdrop />
				<div aria-hidden data-testid="app-canvas" className="pointer-events-none fixed inset-0 -z-[5]" style={{ background: "var(--canvas)" }} />
				<TitleBar />
				{/* Hidden under the full-screen player, or it would show through a see-through window. */}
				<div data-shell className={cn("contents", immersive && "invisible")} inert={immersive}>
					<div className="flex min-h-0 flex-1">
						<Sidebar />
						<div className="flex min-w-0 flex-1 flex-col">
							{/* Outside the scroller, so pages never slide under a see-through bar. */}
							<TopBar />
							{pageLoading ? <PageProgress /> : null}
							<PagePane scrollRef={scrollRef}>
								<Suspense fallback={null}>
									<Outlet />
								</Suspense>
							</PagePane>
						</div>
						<QueueBeside />
					</div>
					{/* The preview stands on the player, which its notices make taller. */}
					<div className="relative">
						<PlayerBar />
						<PreviewOnDemand />
					</div>
					<MobileNav />
				</div>
				<Toasts />
				<LiveAnnouncer />
				<ShortcutsOnDemand />
				<EntitySheetOnDemand />
				<QueueOnDemand />
				{/* In this order: a refused addition closes its dialog before asking to sign in again. */}
				<AddToPlaylistOnDemand />
				<ConsentOnDemand />
				{immersive ? <player.default /> : null}
			</Frame>
		</ScrollContext.Provider>
	);
}
