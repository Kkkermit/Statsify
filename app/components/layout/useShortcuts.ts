import { useEffect, useRef } from "react";
import { useNavigate, type NavigateFunction } from "react-router";
import { isTypingTarget } from "../../lib/hooks";
import { IS_DESKTOP, IS_MAC } from "../../lib/platform";
import { toggleQueue } from "../../player/queueView";
import { usePlayer } from "../../player/store";
import { useSettings } from "../../settings/store";
import { closeImmersive, openImmersive, setWindowFullscreen, toggleWindowFullscreen, useFullscreen } from "../../visuals/fullscreen";
import { toggleLyrics } from "../lyrics/useLyricsToggle";
import { openShortcuts } from "./shortcutsStore";

/** Pressed after "g". */
const GO_TO: Record<string, string> = { o: "/", t: "/top", r: "/recent", i: "/insights", l: "/library", n: "/releases", s: "/settings" };
const GO_WINDOW_MS = 1200;
/** On these, Space works the control rather than playing or pausing, unless focus is only there from a click. */
const SPACE_ACTIVATES = 'button, summary, [role="button"], [role="switch"], [role="checkbox"], [role="radio"], [role^="menuitem"], [role="tab"], [role="option"]';

/**
 * Whether the control in focus got it from a mouse or finger: pressed, or given it back by the menu or dialog
 * it opened. `:focus-visible` can't tell, as any key turns it on.
 */
let clicked = false;

function followFocus(): () => void {
	let pointer = false;
	const onPointer = () => (pointer = clicked = true);
	const onKey = () => (pointer = false);
	const onFocus = () => (clicked = pointer);
	// Captured, ahead of the keys that move focus themselves.
	window.addEventListener("pointerdown", onPointer, true);
	window.addEventListener("keydown", onKey, true);
	window.addEventListener("focusin", onFocus, true);
	return () => {
		window.removeEventListener("pointerdown", onPointer, true);
		window.removeEventListener("keydown", onKey, true);
		window.removeEventListener("focusin", onFocus, true);
	};
}

const spacePlays = (e: KeyboardEvent) => e.key === " " && (clicked || !(e.target instanceof Element && e.target.closest(SPACE_ACTIVATES)));

function focusSearch(navigate: NavigateFunction): void {
	const input = document.getElementById("global-search") ?? document.getElementById("search-page-input");
	if (input) input.focus();
	else navigate("/search");
}

/** Listed in ShortcutsDialog.tsx. None fire while typing, or in a dialog or menu. */
export function useShortcuts(): void {
	const navigate = useNavigate();
	const pendingGRef = useRef(0);
	useEffect(followFocus, []);
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.defaultPrevented || isTypingTarget(e.target)) return;
			if (document.querySelector("dialog[open]") || (e.target instanceof Element && e.target.closest('[role="menu"]'))) return;
			const p = usePlayer.getState();
			const key = e.key;
			// Holding Space, S or F would flip playback, shuffle or full screen back and forth, and flood Spotify
			// with requests. A held Space still mustn't scroll the page.
			if (e.repeat) {
				if (spacePlays(e) && useSettings.getState().singleKeyShortcuts) e.preventDefault();
				return;
			}
			if ((e.ctrlKey || e.metaKey) && key.toLowerCase() === "k") {
				e.preventDefault();
				focusSearch(navigate);
				return;
			}
			if (e.ctrlKey || e.metaKey || e.altKey) return;
			if (key === "ArrowRight" && e.shiftKey) {
				e.preventDefault();
				void p.next();
				return;
			}
			if (key === "ArrowLeft" && e.shiftKey) {
				e.preventDefault();
				void p.previous();
				return;
			}
			if (key === "F11" && IS_DESKTOP) {
				// Browsers handle F11 themselves.
				e.preventDefault();
				void toggleWindowFullscreen();
				return;
			}
			if (key === "Escape" && IS_DESKTOP && !IS_MAC && useFullscreen.getState().windowFullscreen && !useFullscreen.getState().view) {
				// Like a browser. Not on a Mac, where full screen is the system's.
				void setWindowFullscreen(false);
				return;
			}
			// The rest are single character keys, which can be turned off (WCAG 2.1.4).
			if (!useSettings.getState().singleKeyShortcuts) return;
			if (Date.now() - pendingGRef.current < GO_WINDOW_MS) {
				const to = GO_TO[key.toLowerCase()];
				pendingGRef.current = 0;
				if (to) {
					e.preventDefault();
					navigate(to);
					return;
				}
			}
			if (spacePlays(e)) {
				e.preventDefault();
				void p.togglePlay();
			} else if (key.toLowerCase() === "f" && !e.shiftKey) {
				if (useFullscreen.getState().view) void closeImmersive();
				else void openImmersive();
			} else if (key.toLowerCase() === "l" && !e.shiftKey) toggleLyrics(navigate);
			else if (key.toLowerCase() === "q" && !e.shiftKey) {
				// It would open unseen under the full-screen player.
				if (!useFullscreen.getState().view) toggleQueue();
			} else if (key === "[") {
				const s = useSettings.getState();
				s.set("sidebarCollapsed", !s.sidebarCollapsed);
			} else if (key.toLowerCase() === "s" && !e.shiftKey) void p.toggleShuffle();
			else if (key.toLowerCase() === "r" && !e.shiftKey) void p.cycleRepeat();
			else if (key === "/") {
				e.preventDefault();
				focusSearch(navigate);
			} else if (key === "?") openShortcuts();
			else if (key.toLowerCase() === "g") pendingGRef.current = Date.now();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [navigate]);
}
