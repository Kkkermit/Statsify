/**
 * The material Windows draws behind the see-through window (Clear, Acrylic or Mica).
 *
 * - Windows draws Mica and Acrylic flat and dark behind an inactive frame. The shell keeps the frame drawn
 *   active (src-tauri/src/window_material.rs), so nothing here follows focus. There is no plain blur for an
 *   inactive window: that accent is undocumented, and flickers while windows move.
 * - Full screen is solid (useSeeThrough), with the material left set behind the page.
 * - Windows may drop the backdrop when the window changes monitor or scale, or is restored, so the
 *   controller re-asserts it once the window has settled.
 */
import { useEffect, useRef } from "react";
import { IS_DESKTOP, desktopMaterialWindow, windowMaterialsAvailable, type DesktopEffect } from "../lib/platform";

export interface MaterialSettings {
	material: DesktopEffect;
	transparency: boolean;
	performance: boolean;
}

/** Follows only the settings: a material that changed with focus or the window's state would flicker. */
export function materialFor({ material, transparency, performance }: MaterialSettings): DesktopEffect {
	return transparency && !performance ? material : "none";
}

/** The parts of the desktop window the controller drives (a fake in tests). */
export interface MaterialWindow {
	/** With `reassert`, only makes sure the material already set is still drawn. */
	setMaterial(effect: DesktopEffect, reassert: boolean): Promise<void>;
	readState(): Promise<{ minimized: boolean }>;
	listen(handlers: MaterialWindowEvents): Promise<() => void>;
}

export interface MaterialWindowEvents {
	focus(focused: boolean): void;
	/** Maximising, full screen, minimising and restoring are resizes too. */
	changed(kind: "move" | "resize" | "scale"): void;
}

/** A move or resize sends events every frame: act once they have stopped for this long. */
export const SETTLE_MS = 250;
/** Focus can flip several times in a row (a click through another window). */
export const FOCUS_SETTLE_MS = 150;

interface MaterialController {
	start(): void;
	update(settings: MaterialSettings): void;
	dispose(): void;
}

/**
 * One request at a time: a change goes out at once, or when a move or resize is over; once a move, resize,
 * scale change or regained focus has settled, the material is re-asserted; minimised, nothing is sent.
 */
export function createMaterialController(win: MaterialWindow): MaterialController {
	let settings: MaterialSettings | null = null;
	let minimized = false;
	/** What the last request set; null when that isn't known. */
	let applied: DesktopEffect | null = null;
	let reassertDue = false;
	/** Waiting for the window to settle, or reading its state: changes are held until then. */
	let busy = false;
	let moving = false;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let flushQueued = false;
	let requests: Promise<void> = Promise.resolve();
	let disposed = false;
	let unlisten: (() => void) | undefined;

	const send = (effect: DesktopEffect, reassert: boolean) => {
		applied = effect;
		requests = requests
			.then(() => win.setMaterial(effect, reassert))
			.catch(() => {
				// Not known, so the next chance sends it afresh.
				if (applied === effect) applied = null;
			});
	};

	const flush = () => {
		if (disposed || !settings || busy || minimized) return;
		const effect = materialFor(settings);
		if (effect !== applied) {
			reassertDue = false;
			send(effect, false);
		} else if (reassertDue) {
			reassertDue = false;
			// Without a material there is nothing Windows could have dropped.
			if (effect !== "none") send(effect, true);
		}
	};

	const settle = async () => {
		timer = undefined;
		try {
			minimized = (await win.readState()).minimized;
		} catch {
			/* keep the last known state */
		}
		// More events came while reading: their own settle will flush.
		if (disposed || timer !== undefined) return;
		busy = false;
		moving = false;
		flush();
	};

	const wait = (ms: number) => {
		busy = true;
		if (timer !== undefined) clearTimeout(timer);
		timer = setTimeout(() => void settle(), ms);
	};

	const events: MaterialWindowEvents = {
		focus(focused) {
			if (!focused || disposed) return;
			reassertDue = true;
			wait(moving ? SETTLE_MS : FOCUS_SETTLE_MS);
		},
		changed() {
			if (disposed) return;
			reassertDue = true;
			moving = true;
			wait(SETTLE_MS);
		},
	};

	return {
		start() {
			void win
				.listen(events)
				.then((off) => {
					if (disposed) off();
					else unlisten = off;
				})
				.catch(() => undefined);
			// The window can start minimised.
			busy = true;
			void settle();
		},
		update(next) {
			settings = next;
			if (flushQueued) return;
			flushQueued = true;
			queueMicrotask(() => {
				flushQueued = false;
				flush();
			});
		},
		dispose() {
			disposed = true;
			if (timer !== undefined) clearTimeout(timer);
			timer = undefined;
			unlisten?.();
			unlisten = undefined;
		},
	};
}

export function useWindowMaterial(settings: MaterialSettings): void {
	const controller = useRef<MaterialController | null>(null);

	useEffect(() => {
		if (!IS_DESKTOP || !windowMaterialsAvailable()) return;
		const c = createMaterialController(desktopMaterialWindow());
		controller.current = c;
		c.start();
		return () => {
			c.dispose();
			controller.current = null;
		};
	}, []);

	// After the effect above, so that a new controller gets the settings.
	const { material, transparency, performance } = settings;
	useEffect(() => {
		controller.current?.update({ material, transparency, performance });
	}, [material, transparency, performance]);
}
