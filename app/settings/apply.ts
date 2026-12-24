import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { useMediaQuery, usePageVisible } from "../lib/hooks";
import { pickImage } from "../lib/images";
import { announce } from "../lib/notify";
import { couldNotOpen } from "../lib/onDemand";
import { IS_DESKTOP, setWebviewZoom, setWindowTheme } from "../lib/platform";
import { usePlayer } from "../player/store";
import { useAuth } from "../spotify/auth";
import { useSeeThrough } from "../visuals/fullscreen";
import { useArtworkPaletteState } from "../visuals/palette";
import { useWindowMaterial } from "../visuals/windowMaterial";
import { accentColor, accentTokens, normalizeHex } from "./accent";
import { pickAlbumAccent, useColors } from "./colors";
import { clampScale, UI_SCALE, useSettings, type ThemeId } from "./store";
import type * as Tint from "./tint";

/**
 * The colours of the last session (accent and tint tokens, and the album colour they came from),
 * which index.html applies before the first paint. Its names must stay in its allow-list.
 */
const ACCENT_CACHE_KEY = "ss.accentVars";
/** Every name a tint sets (tint.ts), removed again when the tint goes. */
const TINT_NAMES = ["--bg", "--surface-1", "--surface-2", "--surface-3", "--border", "--border-strong", "--tip-bg"];
/** After a change of colours from the album, how long the next has to wait: skipping through songs doesn't flicker. */
export const SETTLE_MS = 1_500;
/** With nothing playing, how long the album's colours stay before your own come back. */
export const GRACE_MS = 5_000;
/** In album mode the start-up cache is written at most this often (and when the window hides). */
export const CACHE_EVERY_MS = 30_000;

/** The start-up cache, written at most every CACHE_EVERY_MS while album colours drive it, and at once otherwise. */
const cache = { pending: null as string | null, written: "", at: Number.NEGATIVE_INFINITY, timer: 0 };

/** The album colour the last session ended on, to start from until the player answers. */
function cachedAlbum(): string | null {
	try {
		const raw = localStorage.getItem(ACCENT_CACHE_KEY);
		// What's there already needn't be written again.
		cache.written = raw ?? "";
		return normalizeHex((JSON.parse(raw ?? "null") as { album?: unknown } | null)?.album);
	} catch {
		return null;
	}
}

function flushCache(): void {
	window.clearTimeout(cache.timer);
	cache.timer = 0;
	const value = cache.pending;
	cache.pending = null;
	if (value === null || value === cache.written) return;
	try {
		localStorage.setItem(ACCENT_CACHE_KEY, value);
		cache.written = value;
		cache.at = Date.now();
	} catch {
		/* storage full or blocked: the first paint just starts green */
	}
}

function saveCache(value: string, throttled: boolean): void {
	cache.pending = value;
	const wait = throttled ? cache.at + CACHE_EVERY_MS - Date.now() : 0;
	if (wait <= 0) flushCache();
	else if (!cache.timer) cache.timer = window.setTimeout(flushCache, wait);
}

/**
 * The playing song's colour, as an accent (pickAlbumAccent): null for your own colours. It
 * changes at once when the song does, except after quick skips (the last of them shows once they
 * stop for SETTLE_MS) and when nothing is playing (your own come back after GRACE_MS; pausing
 * keeps the song). Until the player first answers, and while a first cover is being read, it
 * keeps `initial`, the colour the first paint showed. Signed out, nothing is playing (no player
 * will answer). While the window is hidden nothing changes (and no cover is read): it catches up
 * when the window shows again.
 */
export function useAlbumColour(enabled: boolean, initial: string | null): string | null {
	const visible = usePageVisible();
	const url = usePlayer((p) => (enabled && visible ? pickImage(p.state?.item?.album.images, 64) : null));
	const signedOut = useAuth((a) => a.status === "signed-out");
	const loaded = usePlayer((p) => p.loaded) || signedOut;
	// The same image as the album backdrop asks for: its colours are read once, for both.
	const { colors, waiting } = useArtworkPaletteState(url);
	const target = useMemo(() => pickAlbumAccent(colors), [colors]);
	const [shown, setShown] = useState(initial);
	// The latest colour wanted, when it was first wanted, and whether it came quick on another.
	const change = useRef<{ to: string | null | undefined; at: number; quick: boolean }>({ to: undefined, at: Number.NEGATIVE_INFINITY, quick: false });
	if (!enabled && shown !== null) setShown(null);

	useEffect(() => {
		if (!enabled || !visible || !loaded || waiting) return;
		const next = url ? target : null;
		const now = Date.now();
		const last = change.current;
		if (next !== last.to) change.current = { to: next, at: now, quick: now - last.at < SETTLE_MS };
		if (next === shown) return;
		const { at, quick } = change.current;
		// Anchored to when the change came, so a re-run (the window shown again) doesn't restart it.
		const wait = url ? (quick ? at + SETTLE_MS - now : 0) : at + GRACE_MS - now;
		if (wait <= 0) {
			setShown(next);
			return;
		}
		const timer = window.setTimeout(() => setShown(next), wait);
		return () => window.clearTimeout(timer);
	}, [enabled, visible, loaded, waiting, url, target, shown]);

	return enabled ? shown : null;
}

/** The tint maths (tint.ts), fetched the first time a tint is on: undefined until then, null if it couldn't load. */
let tintModule: typeof Tint | null | undefined;

function useTintModule(needed: boolean): typeof Tint | null | undefined {
	const [mod, setMod] = useState(tintModule);
	useEffect(() => {
		if (!needed || tintModule) return;
		const load = () =>
			void import("./tint").then(
				(m) => setMod((tintModule = m)),
				() => {
					setMod(null);
					couldNotOpen("the background tint", load);
				},
			);
		load();
		// Not downloaded: again each time a tint is turned on, and once the connection is back.
		window.addEventListener("online", load);
		return () => window.removeEventListener("online", load);
	}, [needed]);
	return mod;
}

export function resolveTheme(theme: ThemeId, prefersLight: boolean): Exclude<ThemeId, "system"> {
	if (theme !== "system") return theme;
	return prefersLight ? "light" : "midnight";
}

/** Surface opacities derived from the transparency slider (0-90 % see-through). */
export function transparencyVars(enabled: boolean, level: number): { bg: number; surface: number } {
	if (!enabled) return { bg: 1, surface: 1 };
	const t = Math.min(90, Math.max(0, level)) / 100;
	// Cards stay noticeably more opaque than the canvas so text keeps its contrast.
	return { bg: Number((1 - t).toFixed(3)), surface: Number((1 - t * 0.55).toFixed(3)) };
}

/** Writes the user's appearance settings onto <html> as data attributes and CSS variables. */
export function useApplySettings(): void {
	// Only what is applied here: this runs in the app root, which re-renders when it changes.
	const s = useSettings(
		useShallow(({ theme, accent, accentColor, transparency, transparencyLevel, blur, ambient, performance, motion, uiScale, desktopEffect }) => ({
			theme,
			accent,
			accentColor,
			transparency,
			transparencyLevel,
			blur,
			ambient,
			performance,
			motion,
			uiScale,
			desktopEffect,
		})),
	);
	const prefersLight = useMediaQuery("(prefers-color-scheme: light)");
	const prefersReducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
	const theme = resolveTheme(s.theme, prefersLight);
	const seeThrough = useSeeThrough(s.transparency);

	// Before the paint, in the same commit as the views that read the same state (the album
	// backdrop, the full-screen player): written after it, a frame would show them disagreeing.
	useLayoutEffect(() => {
		const root = document.documentElement;
		root.dataset.theme = theme;
		root.dataset.scheme = theme === "light" ? "light" : "dark";
		root.dataset.accent = s.accent;
		root.dataset.transparent = String(seeThrough);
		root.dataset.perf = String(s.performance);
		const reduced = s.motion === "reduced" || (s.motion === "system" && prefersReducedMotion);
		root.dataset.motion = reduced ? "reduced" : "full";
		const { bg, surface } = transparencyVars(seeThrough, s.transparencyLevel);
		root.style.setProperty("--bg-alpha", String(bg));
		root.style.setProperty("--surface-alpha", String(surface));
		const glass = seeThrough && s.blur && !s.performance;
		root.dataset.glass = String(glass);
		root.style.setProperty("--glass-blur", glass ? "22px" : "0px");
		// Very see-through: text that sits straight on the background gets a soft shadow, so it
		// stays readable over whatever is behind the window.
		root.dataset.legibility = seeThrough && s.transparencyLevel >= 50 ? "boost" : "normal";
	}, [theme, s.accent, seeThrough, s.transparencyLevel, s.blur, s.performance, s.motion, prefersReducedMotion]);

	// Colours (colors.ts): the accent (yours or the album's), the background tint and the chart
	// colour, each turned into readable tokens for this theme (accent.ts, tint.ts). High contrast
	// keeps its own background and your accent.
	const c = useColors();
	const contrast = theme === "contrast";
	const albumMode = !contrast && (c.accentFrom === "album" || c.tint === "album");
	const [firstAlbum] = useState(cachedAlbum);
	const album = useAlbumColour(albumMode, firstAlbum);
	const tinting = !contrast && c.tint !== "off";
	const tint = useTintModule(tinting);
	// See-through with the album backdrop, the glass is the backdrop's own canvas tinted with the
	// album's colours: a tinted canvas under it would tint it twice.
	const plainCanvas = seeThrough && s.ambient;

	useLayoutEffect(() => {
		// The tint maths is still on its way: keep what's on screen (the first paint's, from the cache).
		if (tinting && tint === undefined) return;
		const root = document.documentElement;
		const tintHex = c.tint === "choice" ? c.tintColor : album;
		const tinted = tinting && tint && tintHex ? tint.tintTheme(tintHex, theme, c.tintStrength) : null;
		const table = tinted?.table;
		const vars = accentTokens((c.accentFrom === "album" && !contrast && album) || accentColor(s.accent, s.accentColor), theme, table);
		if (c.chartFrom === "choice") {
			const chart = accentTokens(c.chartColor, theme, table);
			for (const name of Object.keys(chart)) if (/^--(chart|heat)/.test(name)) vars[name] = chart[name];
		}
		const surfaces = { ...tinted?.vars };
		if (plainCanvas) delete surfaces["--bg"];
		Object.assign(vars, surfaces);
		for (const name of TINT_NAMES) if (!(name in surfaces)) root.style.removeProperty(name);
		for (const [name, value] of Object.entries(vars)) root.style.setProperty(name, value);
		document.querySelector('meta[name="theme-color"]')?.setAttribute("content", surfaces["--bg"] ?? (theme === "light" ? "#f3f5f1" : "#070707"));
		saveCache(JSON.stringify({ theme, vars, ...(albumMode ? { album } : {}) }), albumMode);
	}, [theme, contrast, s.accent, s.accentColor, c, album, albumMode, tinting, tint, plainCanvas]);

	// What the window showed last goes to the start-up cache when it hides (or the page goes): the
	// album's colours are written at most every 30 s, and the window can close in between.
	useEffect(() => {
		document.addEventListener("visibilitychange", flushCache);
		window.addEventListener("pagehide", flushCache);
		return () => {
			document.removeEventListener("visibilitychange", flushCache);
			window.removeEventListener("pagehide", flushCache);
		};
	}, []);

	// Interface size. The desktop app zooms the webview itself; the web version scales the
	// root font size, which everything sized in rem (nearly all of the UI) follows.
	useEffect(() => {
		const root = document.documentElement;
		let cancelled = false;
		void setWebviewZoom(s.uiScale).then((zoomed) => {
			if (cancelled) return;
			root.style.fontSize = zoomed || s.uiScale === 1 ? "" : `${s.uiScale * 100}%`;
			// The webview's zoom scales the page but not the window's own controls (a Mac's traffic
			// lights): what has to line up with them divides by it, staying the same size on screen.
			root.style.setProperty("--ui-zoom", zoomed ? String(s.uiScale) : "1");
		});
		return () => {
			cancelled = true;
		};
	}, [s.uiScale]);

	// Desktop (Windows): Mica or Acrylic behind the see-through window, the same whether it has
	// focus or not, and steady through moves, maximising and full screen (see windowMaterial.ts).
	useWindowMaterial({ material: s.desktopEffect, transparency: s.transparency, performance: s.performance });

	// Windows: the material's light or dark tint follows the app's theme, so dark themes get dark
	// glass (and light text keeps its contrast) on light Windows too. macOS: the window's frame
	// follows it. System follows the system.
	const windowTheme = s.theme === "system" ? null : theme === "light" ? "light" : "dark";
	useEffect(() => {
		void setWindowTheme(windowTheme);
	}, [windowTheme]);
}

/** Ctrl/Cmd with = or +, - and 0: bigger, smaller, reset. Browsers zoom themselves on the web. */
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

export function useReducedMotion(): boolean {
	const motion = useSettings((s) => s.motion);
	const prefersReduced = useMediaQuery("(prefers-reduced-motion: reduce)");
	return motion === "reduced" || (motion === "system" && prefersReduced);
}
