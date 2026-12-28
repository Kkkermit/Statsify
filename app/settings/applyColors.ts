/** The colours of the settings (`accent.ts`, `colors.ts`, `tint.ts`), as CSS variables on <html>. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { usePageVisible } from "../lib/hooks";
import { pickImage } from "../lib/images";
import { couldNotOpen } from "../lib/onDemand";
import { usePlayer } from "../player/store";
import { useAuth } from "../spotify/auth";
import { useArtworkPaletteState } from "../visuals/palette";
import { accentColor, accentTokens, normalizeHex, type ResolvedTheme } from "./accent";
import { pickAlbumAccent, useColors } from "./colors";
import { useSettings } from "./store";
import type * as Tint from "./tint";

/**
 * The colours of the last session, which index.html applies before the first paint: every name in
 * it must be in that script's allow-list.
 */
const ACCENT_CACHE_KEY = "ss.accentVars";
/** Every name a tint sets. */
const TINT_NAMES = ["--bg", "--surface-1", "--surface-2", "--surface-3", "--border", "--border-strong", "--tip-bg"];
/** Album colours that change again sooner than this wait it out, so quick skips don't flicker. */
export const SETTLE_MS = 1_500;
/** With nothing playing, how long the album's colours stay before your own come back. */
export const GRACE_MS = 5_000;
/** While album colours drive the cache, it's written at most this often. */
export const CACHE_EVERY_MS = 30_000;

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
		/* storage full or blocked: the first paint shows the theme's own colours */
	}
}

function saveCache(value: string, throttled: boolean): void {
	cache.pending = value;
	const wait = throttled ? cache.at + CACHE_EVERY_MS - Date.now() : 0;
	if (wait <= 0) flushCache();
	else if (!cache.timer) cache.timer = window.setTimeout(flushCache, wait);
}

/**
 * The playing song's colour as an accent, or null for your own. It changes with the song at once,
 * except after quick skips (`SETTLE_MS`) and when nothing is playing (`GRACE_MS`). Until the player
 * first answers, and while a first cover is being read, it stays `initial`, the first paint's.
 * Nothing changes while the window is hidden, and no cover is read.
 */
function useAlbumColour(enabled: boolean, initial: string | null): string | null {
	const visible = usePageVisible();
	const url = usePlayer((p) => (enabled && visible ? pickImage(p.state?.item?.album.images, 64) : null));
	// Signed out, no player will answer: nothing is playing.
	const signedOut = useAuth((a) => a.status === "signed-out");
	const loaded = usePlayer((p) => p.loaded) || signedOut;
	// The size the album backdrop reads too, so the colours are read once for both.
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
		// Counted from when the change came, so a re-run (the window shown again) doesn't restart it.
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

/** `tint.ts`: undefined until it's here, null if it couldn't load. */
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
		// Tried again each time a tint is turned on, and once back online.
		window.addEventListener("online", load);
		return () => window.removeEventListener("online", load);
	}, [needed]);
	return mod;
}

export function useApplyColors(theme: ResolvedTheme, seeThrough: boolean): void {
	const accent = useSettings((s) => s.accent);
	const customAccent = useSettings((s) => s.accentColor);
	const ambient = useSettings((s) => s.ambient);
	const c = useColors();
	// High contrast keeps its own background and your accent.
	const contrast = theme === "contrast";
	const albumMode = !contrast && (c.accentFrom === "album" || c.tint === "album");
	const [firstAlbum] = useState(cachedAlbum);
	const album = useAlbumColour(albumMode, firstAlbum);
	const tinting = !contrast && c.tint !== "off";
	const tint = useTintModule(tinting);
	// See-through, the glass is the album backdrop's own canvas, tinted already.
	const plainCanvas = seeThrough && ambient;

	useLayoutEffect(() => {
		// The tint maths is on its way: keep the first paint's colours, from the cache.
		if (tinting && tint === undefined) return;
		const root = document.documentElement;
		const tintHex = c.tint === "choice" ? c.tintColor : album;
		const tinted = tinting && tint && tintHex ? tint.tintTheme(tintHex, theme, c.tintStrength) : null;
		const table = tinted?.table;
		const vars = accentTokens((c.accentFrom === "album" && !contrast && album) || accentColor(accent, customAccent), theme, table);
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
	}, [theme, contrast, accent, customAccent, c, album, albumMode, tinting, tint, plainCanvas]);

	// The cache can be up to 30 s behind, and the window can close at any time.
	useEffect(() => {
		document.addEventListener("visibilitychange", flushCache);
		window.addEventListener("pagehide", flushCache);
		return () => {
			document.removeEventListener("visibilitychange", flushCache);
			window.removeEventListener("pagehide", flushCache);
		};
	}, []);
}
