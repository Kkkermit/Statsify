/** Full screen: the window itself, and the immersive player (cover, lyrics or both) that covers the whole app. */
import { useEffect } from "react";
import { create } from "zustand";
import { IS_DESKTOP, IS_MAC } from "../lib/env";
import { appStorage } from "../lib/storage";

/** As `aria-keyshortcuts` writes it. On a Mac F11 shows the desktop, and the app menu answers ⌃⌘F. */
export const WINDOW_FULLSCREEN_KEYS = IS_MAC ? "Control+Meta+F" : "F11";

export type ImmersiveView = "cover" | "lyrics" | "both";

const IMMERSIVE_VIEWS: readonly string[] = ["cover", "lyrics", "both"] satisfies ImmersiveView[];
const VIEW_KEY = "ss.fullscreenView";

const isImmersiveView = (v: string | null): v is ImmersiveView => v !== null && IMMERSIVE_VIEWS.includes(v);

/** The view chosen last time. */
export function rememberedView(): ImmersiveView {
	const v = appStorage.getItem(VIEW_KEY);
	return isImmersiveView(v) ? v : "cover";
}

function rememberView(view: ImmersiveView): void {
	appStorage.setItem(VIEW_KEY, view);
}

interface FullscreenState {
	windowFullscreen: boolean;
	/** The immersive player's view, or null while it's closed. */
	view: ImmersiveView | null;
	/** Opening the immersive view made the window full screen, so closing it should undo that. */
	enteredForView: boolean;
	/** The window was asked to go full screen and isn't yet; the page is solid already. */
	enteringFullscreen: boolean;
}

export const useFullscreen = create<FullscreenState>(() => ({ windowFullscreen: false, view: null, enteredForView: false, enteringFullscreen: false }));

async function desktopWindow() {
	const { getCurrentWindow } = await import("@tauri-apps/api/window");
	return getCurrentWindow();
}

async function readWindowFullscreen(): Promise<boolean> {
	if (IS_DESKTOP) {
		try {
			return await (await desktopWindow()).isFullscreen();
		} catch {
			return false;
		}
	}
	return Boolean(document.fullscreenElement);
}

/**
 * Changes run one at a time, and a new one goes by where the last asked to take the window (`heading`):
 * going by where it is now, pressing F twice quickly would leave the player open in a normal window.
 */
let transitions: Promise<unknown> = Promise.resolve();
let queued = 0;
let heading = false;

/** Whether the window is full screen, or about to be. */
function fullscreenSoon(): boolean {
	return queued > 0 ? heading : useFullscreen.getState().windowFullscreen;
}

/** Resolves two animation frames from now (what was just rendered is painted), or after 100 ms: hidden windows get no frames. */
function painted(): Promise<void> {
	return new Promise((resolve) => {
		const fallback = window.setTimeout(resolve, 100);
		requestAnimationFrame(() =>
			requestAnimationFrame(() => {
				window.clearTimeout(fallback);
				resolve();
			}),
		);
	});
}

async function applyWindowFullscreen(on: boolean): Promise<boolean> {
	// A later request has replaced this one.
	if (on === heading) {
		try {
			if (IS_DESKTOP) {
				// Solid before the window grows: a see-through window must never cover the screen (useSeeThrough).
				if (on && document.documentElement.dataset.transparent === "true") {
					useFullscreen.setState({ enteringFullscreen: true });
					await painted();
				}
				await (await desktopWindow()).setFullscreen(on);
			} else if (on && !document.fullscreenElement) {
				await document.documentElement.requestFullscreen?.({ navigationUI: "hide" });
			} else if (!on && document.fullscreenElement) {
				await document.exitFullscreen?.();
			}
		} catch {
			// Refused (no user gesture, or not supported): the views still work inside the window.
		}
	}
	const now = await readWindowFullscreen();
	useFullscreen.setState({ windowFullscreen: now, enteringFullscreen: false });
	return now;
}

/** Resolves to whether the window ended up full screen. */
export function setWindowFullscreen(on: boolean): Promise<boolean> {
	heading = on;
	queued++;
	const run = transitions.then(() => applyWindowFullscreen(on)).finally(() => queued--);
	transitions = run.catch(() => undefined);
	return run;
}

export function toggleWindowFullscreen(): Promise<boolean> {
	return setWindowFullscreen(!fullscreenSoon());
}

/**
 * Resolves once the window is really out of full screen, so that it can be hidden. tao reports a Mac
 * window out as soon as it's asked, while macOS still animates it, and a window hidden then leaves its
 * full-screen Space behind, empty. The animation ends with a resize: done once `quietMs` pass without
 * another, or after `timeoutMs`.
 */
export async function leaveWindowFullscreen({ quietMs = 400, timeoutMs = 1500 } = {}): Promise<void> {
	if (!IS_DESKTOP || !(await readWindowFullscreen())) return;
	const win = await desktopWindow();
	await new Promise<void>((resolve) => {
		let over = false;
		let quiet = 0;
		let stop: (() => void) | undefined;
		const end = () => {
			over = true;
			window.clearTimeout(deadline);
			window.clearTimeout(quiet);
			stop?.();
			resolve();
		};
		const deadline = window.setTimeout(end, timeoutMs);
		// Listening before asking, so that resize can't be missed.
		void win
			.onResized(() => {
				window.clearTimeout(quiet);
				void win.isFullscreen().then(
					(on) => {
						if (on || over) return;
						window.clearTimeout(quiet);
						quiet = window.setTimeout(end, quietMs);
					},
					() => undefined,
				);
			})
			.then(
				(fn) => {
					if (over) fn();
					else stop = fn;
				},
				() => undefined,
			)
			.then(() => setWindowFullscreen(false));
	});
}

let returnFocus: HTMLElement | null = null;

/** Without a view, opens the one used last. If that's "both", it also answers a request for the cover or the lyrics. */
export async function openImmersive(view?: ImmersiveView): Promise<void> {
	// Taken before the player opens: the app behind it turns inert, and the browser moves focus off anything inert.
	if (!useFullscreen.getState().view && document.activeElement instanceof HTMLElement) returnFocus = document.activeElement;
	const last = rememberedView();
	const chosen = !view ? last : last === "both" ? "both" : view;
	const { view: current, enteredForView } = useFullscreen.getState();
	const wasFullscreen = fullscreenSoon();
	useFullscreen.setState({ view: chosen, enteredForView: current ? enteredForView : !wasFullscreen });
	if (!wasFullscreen) await setWindowFullscreen(true);
}

/** The element that had focus before the player opened, forgotten once taken. */
export function takeReturnFocus(): HTMLElement | null {
	const el = returnFocus;
	returnFocus = null;
	return el;
}

export function switchImmersive(view: ImmersiveView): void {
	if (!useFullscreen.getState().view) return;
	useFullscreen.setState({ view });
	rememberView(view);
}

/** Also leaves full screen, if the player entered it. */
export async function closeImmersive(): Promise<void> {
	const { view, enteredForView } = useFullscreen.getState();
	if (!view) return;
	useFullscreen.setState({ view: null, enteredForView: false });
	if (enteredForView) await setWindowFullscreen(false);
}

/** Follows F11, Esc in a browser and OS gestures, looking once a burst of resizes has settled. */
export function useWindowFullscreenSync(): void {
	useEffect(() => {
		let disposed = false;
		let unlisten: (() => void) | undefined;
		let timer = 0;
		const check = () => {
			void readWindowFullscreen().then((on) => {
				const { windowFullscreen, enteredForView } = useFullscreen.getState();
				if (disposed || on === windowFullscreen) return;
				// In full screen a browser takes Esc itself (Android its Back too) and the page never hears it:
				// leaving a full screen the player entered closes the player with it.
				const byBrowser = !IS_DESKTOP && !on && heading && queued === 0 && enteredForView;
				useFullscreen.setState({ windowFullscreen: on, ...(byBrowser ? { view: null, enteredForView: false } : {}) });
			});
		};
		const update = () => {
			window.clearTimeout(timer);
			timer = window.setTimeout(check, 120);
		};
		check();
		if (IS_DESKTOP) {
			void desktopWindow()
				.then((win) => win.onResized(update))
				.then((fn) => {
					if (disposed) fn();
					else unlisten = fn;
				})
				.catch(() => undefined);
		} else {
			document.addEventListener("fullscreenchange", update);
		}
		return () => {
			disposed = true;
			window.clearTimeout(timer);
			unlisten?.();
			document.removeEventListener("fullscreenchange", update);
		};
	}, []);
}

/**
 * Never while the desktop window is full screen, or about to be: Windows can't keep a see-through window
 * that covers the screen steady (it flickers), and it has no frame to draw Mica or Acrylic in.
 */
export function useSeeThrough(transparency: boolean): boolean {
	const fullscreen = useFullscreen((f) => f.windowFullscreen || f.enteringFullscreen);
	return transparency && !(IS_DESKTOP && fullscreen);
}
