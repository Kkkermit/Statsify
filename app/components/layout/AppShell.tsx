import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Outlet } from "react-router";
import { useHistory } from "../../history/store";
import { syncRecentPlays } from "../../history/sync";
import { closeAddToPlaylist, openAddToPlaylist, useAddToPlaylist } from "../../library/addToPlaylist";
import { cn } from "../../lib/cn";
import { useInterval, usePageVisible } from "../../lib/hooks";
import { couldNotOpen, useOnDemand } from "../../lib/onDemand";
import { onTrayAction, setTrayTooltip } from "../../lib/platform";
import { usePlaybackPolling } from "../../player/polling";
import { usePreview } from "../../player/preview";
import { closeQueueWindow, hideQueuePanel, openQueueWindow, QUEUE_BUTTON, QUEUE_PANEL, toggleQueue, useQueueBeside, useQueueWindow } from "../../player/queueView";
import { useResumePlayback } from "../../player/resume";
import { usePlayer } from "../../player/store";
import { checkReleasesLater } from "../../releases/later";
import { dialogs, fullScreen, preloadLikelyPages, quietly, usePageLoading } from "../../routes";
import { useAuth } from "../../spotify/auth";
import { askConsent, closeConsent, useConsent } from "../../spotify/consent";
import { useAccountId } from "../../spotify/queries";
import { AlbumBackdrop } from "../../visuals/AlbumBackdrop";
import { closeImmersive, openImmersive, rememberedView, useFullscreen } from "../../visuals/fullscreen";
import { CustomiseEndsElsewhere } from "../customise/CustomiseButton";
import { loadReorder } from "../customise/useReorder";
import { useDevlogWatchers } from "../devlog/useDevlogWatchers";
import { useEntitySheet } from "../history/sheetStore";
import { ScrollContext } from "../media/scroll";
import { PlayerBar } from "../player/PlayerBar";
import { MobileNav } from "./MobileNav";
import { LiveAnnouncer, Toasts } from "./Overlays";
import { Sidebar } from "./Sidebar";
import { TitleBar } from "./TitleBar";
import { TopBar } from "./TopBar";
import { useRouteFocus } from "./useRouteFocus";
import { useShortcuts } from "./useShortcuts";

/**
 * The full-screen player opens from anywhere with one key, and its code is small: it's fetched as
 * soon as the window has loaded. Fetched on the first F instead, the window would turn solid for
 * full screen (and the app behind it invisible) before the player could draw: a bare canvas
 * meanwhile. Not left for the idle preload of likely pages, which can take several seconds. The
 * lyrics view comes with it only if that's what F will open.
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
 * The line under the top bar while a page's code downloads: the page before it stays until then
 * (the router navigates in a transition), and without this a click on a slow connection seems to do
 * nothing. Out of the layout, so nothing moves when it comes and goes.
 */
function PageProgress() {
	return (
		<div role="status" className="loader pointer-events-none relative z-10 -mb-0.5 h-0.5 shrink-0">
			<span className="sr-only">Loading page</span>
			<span aria-hidden className="block size-full origin-left animate-progress bg-accent-text" />
		</div>
	);
}

/** How often recently played is saved while the app runs, visible or in the tray. */
const SYNC_EVERY_MS = 10 * 60_000;
/** Wait after a song change: the song before it reaches recently played a little late. */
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
	// On start-up and whenever the window comes back into view.
	useEffect(() => {
		if (visible) sync();
	}, [sync, visible]);
	// Keeps running while hidden or in the tray: Spotify only remembers the last 50 plays.
	useInterval(sync, real ? SYNC_EVERY_MS : null);
	useEffect(() => {
		if (!real || !songUri) return;
		const id = window.setTimeout(sync, SYNC_AFTER_SONG_MS);
		return () => window.clearTimeout(id);
	}, [real, songUri, sync]);
}

function useDesktopIntegration() {
	// The player state is a new object on every poll; the tooltip text only changes with the song.
	const tooltip = usePlayer((s) => {
		const track = s.state?.item;
		return track ? [track.name, track.artists.map((a) => a.name).join(", ")].filter(Boolean).join(" · ") : "Statsify";
	});
	useEffect(() => {
		void setTrayTooltip(tooltip);
	}, [tooltip]);
	// Signed out, the shell goes, and with it whatever would name the next song: the tray stops
	// naming the last account's.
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
			// The effect may already be cleaned up (StrictMode, fast unmount): unlisten at once.
			if (disposed) fn();
			else off = fn;
		});
		return () => {
			disposed = true;
			off?.();
		};
	}, []);
}

/**
 * The shell's long-running work, in a component that draws nothing: it follows the song and
 * whether it plays, and the whole shell shouldn't re-render with them all day in the tray.
 */
function BackgroundWork() {
	usePlaybackPolling();
	useHistorySync();
	useDesktopIntegration();
	useResumePlayback();
	useEffect(checkReleasesLater, []);
	return null;
}

/** The song, artist or album sheet, once one has been opened. */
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

/** The "Add to playlist" dialog, once it has been opened. */
function AddToPlaylistOnDemand() {
	const open = useAddToPlaylist((s) => s.track !== null);
	const code = useOnDemand(dialogs.addToPlaylist, open, () => {
		const track = useAddToPlaylist.getState().track;
		closeAddToPlaylist();
		if (track) couldNotOpen("“Add to playlist”", () => openAddToPlaylist(track));
	});
	return code ? <code.AddToPlaylistDialog /> : null;
}

/** The queue's window, once it has been opened. */
function QueueOnDemand() {
	const open = useQueueWindow((s) => s.open);
	const code = useOnDemand(dialogs.queue, open, () => {
		closeQueueWindow();
		couldNotOpen("the queue", openQueueWindow);
	});
	return code ? <code.QueueDialog /> : null;
}

/** When the side panel goes (closed, or the window too narrow for it), focus inside it goes to the Queue button, not to the top of the page. */
const handFocusOn = (panel: HTMLElement) => () => {
	if (panel.contains(document.activeElement)) document.getElementById(QUEUE_BUTTON)?.focus();
};

/** The queue docked on the right. Its place is there from the start, so the page doesn't move when its code arrives. */
function QueueBeside() {
	const shown = useQueueBeside();
	const code = useOnDemand(dialogs.queuePanel, shown, () => {
		hideQueuePanel();
		couldNotOpen("the queue", toggleQueue);
	});
	// A window made wide enough for the panel again, with the Queue window open over it.
	useEffect(() => {
		if (shown) closeQueueWindow();
	}, [shown]);
	return shown ? (
		<aside
			ref={handFocusOn}
			id={QUEUE_PANEL}
			aria-label="Queue"
			// Esc closes it from inside; a menu or dialog open from it (drawn elsewhere on the page) has its own Esc.
			onKeyDown={(e) => {
				if (e.key !== "Escape" || e.defaultPrevented || !e.currentTarget.contains(e.target as Node)) return;
				// One thing a press: not an open preview or a toast too.
				e.preventDefault();
				hideQueuePanel();
			}}
			className="chrome relative flex w-80 shrink-0 animate-fade-in flex-col border-l border-line"
		>
			{code ? <code.QueuePanel /> : null}
		</aside>
	) : null;
}

/** The 30-second preview's player, once a preview has started. */
function PreviewOnDemand() {
	const open = usePreview((s) => s.track !== null);
	const code = useOnDemand(dialogs.preview, open, () => {
		const { track, close, open: reopen } = usePreview.getState();
		close();
		if (track) couldNotOpen("the preview", () => reopen(track));
	});
	return code ? <code.PreviewDock /> : null;
}

/** The "sign in again" prompt, once a feature has asked for a permission the sign-in lacks. */
function ConsentOnDemand() {
	const open = useConsent((s) => s.feature !== null);
	const code = useOnDemand(dialogs.consent, open, () => {
		const feature = useConsent.getState().feature;
		closeConsent();
		if (feature) couldNotOpen("the “Sign in again” prompt", () => askConsent(feature));
	});
	return code ? <code.ConsentDialog /> : null;
}

/** The list of keyboard shortcuts, once it has been opened. */
function ShortcutsOnDemand({ open, onOpen, onClose }: { open: boolean; onOpen: () => void; onClose: () => void }) {
	const code = useOnDemand(dialogs.shortcuts, open, () => {
		onClose();
		couldNotOpen("the keyboard shortcuts", onOpen);
	});
	return code ? <code.ShortcutsDialog open={open} onClose={onClose} /> : null;
}

export function AppShell() {
	const scrollRef = useRef<HTMLElement>(null);
	const [shortcutsOpen, setShortcutsOpen] = useState(false);
	// Here rather than in PageProgress: React shows a page that suspended no sooner than 300 ms after
	// its fallback, unless the shell renders again, which it does when the code is here.
	const pageLoading = usePageLoading();
	// Once the page on screen is ready and the app is idle, fetch the code of the likely next ones.
	// Reordering's code too (pins, customise mode), so a first drag or Alt + arrow doesn't wait for it.
	useEffect(() => preloadLikelyPages(window.location.pathname, { also: [...Object.values(dialogs), loadReorder] }), []);
	usePreloadPlayer();
	useShortcuts(() => setShortcutsOpen(true));
	useDevlogWatchers();
	useRouteFocus(scrollRef);
	const playerWanted = useFullscreen((s) => s.view !== null);
	// The app stays on screen and in reach until the player's code is here (it nearly always is), and
	// if it can't be downloaded: an error thrown here would take the whole shell with it, player bar too.
	const player = useOnDemand(fullScreen.player, playerWanted, () => {
		void closeImmersive();
		couldNotOpen("the full-screen player", () => void openImmersive());
	});
	const immersive = playerWanted && player !== null;

	return (
		<ScrollContext.Provider value={scrollRef}>
			<BackgroundWork />
			<CustomiseEndsElsewhere />
			{/* --queue-w: the room toasts and the preview leave the side panel, unless the full-screen player covers it. */}
			<div className={cn("relative isolate flex h-dvh flex-col overflow-hidden [--player-h:8.5rem] [--queue-w:0rem] md:[--player-h:5.5rem]", !immersive && "has-[#queue-panel]:[--queue-w:20rem]")}>
				<a href="#main" className="sr-only-focusable fixed top-2 left-2 z-[90] rounded-full bg-accent px-4 py-2 font-bold text-accent-ink">
					Skip to content
				</a>
				<AlbumBackdrop />
				<div aria-hidden data-testid="app-canvas" className="pointer-events-none fixed inset-0 -z-[5]" style={{ background: "var(--canvas)" }} />
				<TitleBar />
				{/* Hidden and inert under the full-screen player, so it can't show through a see-through window. */}
				<div data-shell className={cn("contents", immersive && "invisible")} inert={immersive}>
					<div className="flex min-h-0 flex-1">
						<Sidebar />
						<div className="flex min-w-0 flex-1 flex-col">
							{/* Outside the scroller, so pages never slide under a see-through bar. */}
							<TopBar onShortcuts={() => setShortcutsOpen(true)} />
							{pageLoading ? <PageProgress /> : null}
							{/* A scrollbar's room kept always, as the top bar keeps it: pages line up with the bar, scrolling or not.
							    Scroll padding: a control tabbed to at the top or bottom edge stops short of it, with its focus ring in view. */}
							<main ref={scrollRef} id="main" tabIndex={-1} className="relative min-h-0 flex-1 scroll-py-2 overflow-y-auto overscroll-contain [scrollbar-gutter:stable] focus:outline-none">
								<Suspense fallback={null}>
									<Outlet />
								</Suspense>
							</main>
						</div>
						<QueueBeside />
					</div>
					<PlayerBar />
					<MobileNav />
					<PreviewOnDemand />
				</div>
				<Toasts />
				<LiveAnnouncer />
				<ShortcutsOnDemand open={shortcutsOpen} onOpen={() => setShortcutsOpen(true)} onClose={() => setShortcutsOpen(false)} />
				<EntitySheetOnDemand />
				<QueueOnDemand />
				{/* In this order: a refused addition closes the playlist dialog before asking to sign in again. */}
				<AddToPlaylistOnDemand />
				<ConsentOnDemand />
				{immersive ? <player.default /> : null}
			</div>
		</ScrollContext.Provider>
	);
}
