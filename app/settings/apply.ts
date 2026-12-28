import { useEffect, useLayoutEffect } from "react";
import { useShallow } from "zustand/react/shallow";
import { useMediaQuery } from "../lib/hooks";
import { announce } from "../lib/notify";
import { IS_DESKTOP, setWebviewZoom, setWindowTheme } from "../lib/platform";
import { useSeeThrough } from "../visuals/fullscreen";
import { useWindowMaterial } from "../visuals/windowMaterial";
import { useApplyColors } from "./applyColors";
import { clampScale, UI_SCALE, useSettings, type ThemeId } from "./store";

export function resolveTheme(theme: ThemeId, prefersLight: boolean): Exclude<ThemeId, "system"> {
	if (theme !== "system") return theme;
	return prefersLight ? "light" : "midnight";
}

/** How opaque the canvas and the cards are, from the transparency slider. index.html repeats this maths. */
export function transparencyVars(enabled: boolean, level: number): { bg: number; surface: number } {
	if (!enabled) return { bg: 1, surface: 1 };
	const t = Math.min(90, Math.max(0, level)) / 100;
	// Cards stay more opaque than the canvas so text keeps its contrast.
	return { bg: Number((1 - t).toFixed(3)), surface: Number((1 - t * 0.55).toFixed(3)) };
}

export function useReducedMotion(): boolean {
	const motion = useSettings((s) => s.motion);
	const prefersReduced = useMediaQuery("(prefers-reduced-motion: reduce)");
	return motion === "reduced" || (motion === "system" && prefersReduced);
}

/** Writes the appearance settings onto <html> as data attributes and CSS variables. */
export function useApplySettings(): void {
	// Only what is applied here: this runs in the app root, which re-renders when it changes.
	const s = useSettings(
		useShallow(({ theme, accent, transparency, transparencyLevel, blur, performance, uiScale, desktopEffect }) => ({
			theme,
			accent,
			transparency,
			transparencyLevel,
			blur,
			performance,
			uiScale,
			desktopEffect,
		})),
	);
	const theme = resolveTheme(s.theme, useMediaQuery("(prefers-color-scheme: light)"));
	const reduced = useReducedMotion();
	const seeThrough = useSeeThrough(s.transparency);

	// Before the paint, in the same commit as the views that read the same state (the album
	// backdrop, the full-screen player), or a frame would show them disagreeing.
	useLayoutEffect(() => {
		const root = document.documentElement;
		root.dataset.theme = theme;
		root.dataset.scheme = theme === "light" ? "light" : "dark";
		root.dataset.accent = s.accent;
		root.dataset.transparent = String(seeThrough);
		root.dataset.perf = String(s.performance);
		root.dataset.motion = reduced ? "reduced" : "full";
		const { bg, surface } = transparencyVars(seeThrough, s.transparencyLevel);
		root.style.setProperty("--bg-alpha", String(bg));
		root.style.setProperty("--surface-alpha", String(surface));
		const glass = seeThrough && s.blur && !s.performance;
		root.dataset.glass = String(glass);
		root.style.setProperty("--glass-blur", glass ? "22px" : "0px");
		// Very see-through, text straight on the background gets a soft shadow.
		root.dataset.legibility = seeThrough && s.transparencyLevel >= 50 ? "boost" : "normal";
	}, [theme, s.accent, seeThrough, s.transparencyLevel, s.blur, s.performance, reduced]);

	useApplyColors(theme, seeThrough);

	// Interface size. The desktop app zooms the WebView; in the browser the root font size scales
	// everything sized in rem, which is nearly all of the UI.
	useEffect(() => {
		const root = document.documentElement;
		let cancelled = false;
		void setWebviewZoom(s.uiScale).then((zoomed) => {
			if (cancelled) return;
			root.style.fontSize = zoomed || s.uiScale === 1 ? "" : `${s.uiScale * 100}%`;
			// The zoom leaves the window's own controls (a Mac's traffic lights) alone: what lines up
			// with them divides by it.
			root.style.setProperty("--ui-zoom", zoomed ? String(s.uiScale) : "1");
		});
		return () => {
			cancelled = true;
		};
	}, [s.uiScale]);

	useWindowMaterial({ material: s.desktopEffect, transparency: s.transparency, performance: s.performance });

	// Without this Windows tints the material, and macOS draws the frame, by the system's own theme.
	const windowTheme = s.theme === "system" ? null : theme === "light" ? "light" : "dark";
	useEffect(() => {
		void setWindowTheme(windowTheme);
	}, [windowTheme]);
}

/** Ctrl or ⌘ with +, - or 0: larger, smaller, reset. In the browser it zooms the page itself. */
export function useZoomShortcuts(): void {
	useEffect(() => {
		if (!IS_DESKTOP) return;
		const onKey = (e: KeyboardEvent) => {
			if (!(e.ctrlKey || e.metaKey) || e.altKey || e.defaultPrevented) return;
			const { uiScale, set } = useSettings.getState();
			let next: number | null = null;
			if (e.key === "=" || e.key === "+") next = clampScale(uiScale + UI_SCALE.step);
			else if (e.key === "-" || e.key === "_") next = clampScale(uiScale - UI_SCALE.step);
			else if (e.key === "0") next = 1;
			if (next === null) return;
			e.preventDefault();
			if (next !== uiScale) set("uiScale", next);
			announce(`Interface size ${Math.round(next * 100)}%`);
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, []);
}
