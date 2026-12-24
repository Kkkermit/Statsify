import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as Platform from "../lib/platform";
import { usePlayer } from "../player/store";
import { useAuth } from "../spotify/auth";
import type { PlaybackState } from "../spotify/types";
import type * as Palette from "../visuals/palette";
import { accentTokens } from "./accent";
import { CACHE_EVERY_MS, GRACE_MS, SETTLE_MS, useApplySettings } from "./apply";
import { DEFAULT_COLORS, useColors } from "./colors";
import { useSettings } from "./store";
import { tintTheme } from "./tint";

/** Whether the webview takes a zoom: the desktop app does, the browser doesn't. */
const webview = vi.hoisted(() => ({ zooms: true }));
vi.mock("../lib/platform", async (importOriginal) => ({
	...(await importOriginal<typeof Platform>()),
	setWebviewZoom: async () => webview.zooms,
	setWindowTheme: async () => undefined,
}));

/** Covers and the palettes read from them; `asked` is every cover asked for, in order. */
const covers = vi.hoisted(() => ({ palettes: new Map<string, number[][] | null>(), reading: new Set<string>(), asked: [] as string[] }));
vi.mock("../visuals/palette", async (importOriginal) => ({
	...(await importOriginal<typeof Palette>()),
	useArtworkPaletteState: (url: string | null | undefined) => {
		if (!url) return { colors: null, waiting: false };
		covers.asked.push(url);
		return covers.reading.has(url) ? { colors: null, waiting: true } : { colors: covers.palettes.get(url) ?? null, waiting: false };
	},
}));

const RED = "#c81e1e";
const BLUE = "#143cc8";
const GREEN = "#1ea02d";
covers.palettes.set("red", [[200, 30, 30], [40, 40, 40]]);
covers.palettes.set("blue", [[20, 60, 200]]);
covers.palettes.set("green", [[30, 160, 45]]);
covers.palettes.set("grey", [[128, 128, 128], [30, 30, 30], [230, 230, 230]]);

const root = () => document.documentElement.style;
const accent = () => root().getPropertyValue("--accent");
const tokens = (hex: string, theme: "midnight" | "contrast" = "midnight") => accentTokens(hex, theme)["--accent"];
const OWN = tokens("#7ed957");
const cached = () => JSON.parse(localStorage.getItem("ss.accentVars") ?? "null") as { theme: string; vars: Record<string, string>; album?: string | null } | null;

/** What the player reports: a song with this cover, or nothing (null). */
function play(cover: string | null, loaded = true) {
	const item = cover ? { album: { images: [{ url: cover, width: 64, height: 64 }] } } : null;
	act(() => usePlayer.setState({ loaded, state: { item } as unknown as PlaybackState }));
}

function setVisible(visible: boolean) {
	Object.defineProperty(document, "visibilityState", { value: visible ? "visible" : "hidden", configurable: true });
	act(() => {
		document.dispatchEvent(new Event("visibilitychange"));
	});
}

const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));

beforeEach(() => {
	covers.asked.length = 0;
	covers.reading.clear();
	usePlayer.setState({ loaded: false, state: null });
});

afterEach(() => {
	webview.zooms = true;
	setVisible(true);
	// Whatever a test left for the start-up cache is written now, not in the next test.
	window.dispatchEvent(new Event("pagehide"));
	vi.useRealTimers();
	useSettings.setState({ uiScale: 1, theme: "midnight", transparency: false, ambient: true, accent: "lime" });
	useColors.setState(DEFAULT_COLORS);
	useAuth.setState({ status: "signed-out" });
	localStorage.removeItem("ss.accentVars");
	document.documentElement.removeAttribute("style");
});

describe("interface size", () => {
	it("tells the page how far the desktop webview is zoomed (--ui-zoom), for what lines up with the window's own controls", async () => {
		useSettings.getState().set("uiScale", 1.5);
		const { rerender } = renderHook(() => useApplySettings());
		await vi.waitFor(() => expect(root().getPropertyValue("--ui-zoom")).toBe("1.5"));
		expect(root().fontSize).toBe("");
		useSettings.getState().set("uiScale", 0.75);
		rerender();
		await vi.waitFor(() => expect(root().getPropertyValue("--ui-zoom")).toBe("0.75"));
	});

	it("in the browser, scales the text instead and leaves --ui-zoom at 1 (nothing is zoomed)", async () => {
		webview.zooms = false;
		useSettings.getState().set("uiScale", 1.25);
		renderHook(() => useApplySettings());
		await vi.waitFor(() => expect(root().fontSize).toBe("125%"));
		expect(root().getPropertyValue("--ui-zoom")).toBe("1");
	});
});

describe("album colours", () => {
	beforeEach(() => {
		vi.useFakeTimers();
		useColors.setState({ accentFrom: "album" });
		useAuth.setState({ status: "demo" });
	});

	it("follow the song at once, wait for quick skips to stop, and stay through a pause", () => {
		play("red");
		renderHook(() => useApplySettings());
		expect(accent()).toBe(tokens(RED));

		advance(SETTLE_MS + 500);
		play("blue");
		expect(accent()).toBe(tokens(BLUE));

		// Skipping on within the settle time: the colours wait for the skipping to stop.
		advance(400);
		play("green");
		advance(400);
		play("red");
		advance(SETTLE_MS - 100);
		expect(accent()).toBe(tokens(BLUE));
		advance(100);
		expect(accent()).toBe(tokens(RED));

		// Paused, the song (and its colours) stays.
		act(() => usePlayer.setState((p) => ({ state: { ...p.state!, isPlaying: false } })));
		advance(GRACE_MS * 2);
		expect(accent()).toBe(tokens(RED));
	});

	it("go back to your own accent 5 s after nothing is playing, unless a song comes back first", () => {
		play("green");
		renderHook(() => useApplySettings());
		expect(accent()).toBe(tokens(GREEN));
		play(null);
		advance(GRACE_MS - 100);
		expect(accent()).toBe(tokens(GREEN));
		play("green");
		advance(GRACE_MS * 2);
		expect(accent()).toBe(tokens(GREEN));
		play(null);
		advance(GRACE_MS);
		expect(accent()).toBe(OWN);
	});

	it("leave your own accent for a black-and-white cover, or one still being read", () => {
		useSettings.setState({ accent: "blue" });
		play("grey");
		renderHook(() => useApplySettings());
		expect(accent()).toBe(tokens("#4dabf7"));
		covers.reading.add("red");
		play("red");
		advance(GRACE_MS);
		expect(accent()).toBe(tokens("#4dabf7"));
	});

	it("start from the colour the first paint showed, until the player answers", () => {
		localStorage.setItem("ss.accentVars", JSON.stringify({ theme: "midnight", vars: {}, album: BLUE }));
		play("red", false);
		renderHook(() => useApplySettings());
		expect(accent()).toBe(tokens(BLUE));
		advance(GRACE_MS * 2);
		expect(accent()).toBe(tokens(BLUE));
		play("red");
		expect(accent()).toBe(tokens(RED));
	});

	it("go back to your own accent after signing out, where no player will answer", () => {
		play("red");
		renderHook(() => useApplySettings());
		expect(accent()).toBe(tokens(RED));
		act(() => {
			useAuth.setState({ status: "signed-out" });
			usePlayer.setState({ loaded: false, state: null });
		});
		advance(GRACE_MS - 100);
		expect(accent()).toBe(tokens(RED));
		advance(100);
		expect(accent()).toBe(OWN);
	});

	it("change nothing while the window is hidden, and catch up when it shows", () => {
		play("red");
		renderHook(() => useApplySettings());
		setVisible(false);
		const before = root().cssText;
		covers.asked.length = 0;
		play("blue");
		play(null);
		advance(GRACE_MS * 2);
		expect(root().cssText).toBe(before);
		// No cover is even read while hidden.
		expect(covers.asked).toEqual([]);
		play("blue");
		setVisible(true);
		expect(accent()).toBe(tokens(BLUE));
	});

	it("are never used on High contrast, which keeps your accent and its own background", () => {
		useSettings.setState({ theme: "contrast" });
		useColors.setState({ tint: "album" });
		play("red");
		renderHook(() => useApplySettings());
		expect(accent()).toBe(tokens("#7ed957", "contrast"));
		for (const name of ["--bg", "--surface-1", "--border"]) expect(root().getPropertyValue(name)).toBe("");
		expect(covers.asked).toEqual([]);
	});

	it("reach the start-up cache at most every 30 s, and at once when the window hides", () => {
		vi.setSystemTime(Date.now() + CACHE_EVERY_MS * 4);
		play("red");
		renderHook(() => useApplySettings());
		expect(accent()).toBe(tokens(RED));
		// Written as the app started (no album colour known yet); the album's comes 30 s later.
		expect(cached()?.album).toBeNull();
		advance(CACHE_EVERY_MS);
		expect(cached()?.album).toBe(RED);
		expect(cached()?.vars["--accent"]).toBe(tokens(RED));

		advance(SETTLE_MS * 2);
		play("blue");
		expect(accent()).toBe(tokens(BLUE));
		expect(cached()?.album).toBe(RED);
		advance(CACHE_EVERY_MS - SETTLE_MS * 2);
		expect(cached()?.album).toBe(BLUE);

		advance(SETTLE_MS * 2);
		play("green");
		expect(cached()?.album).toBe(BLUE);
		setVisible(false);
		expect(cached()?.album).toBe(GREEN);
		expect(cached()?.vars["--accent"]).toBe(tokens(GREEN));
	});
});

describe("background tint", () => {
	it("tints the surfaces once its maths has loaded, the accent with them, and goes again when turned off", async () => {
		useColors.setState({ tint: "choice", tintColor: "#a78bfa", tintStrength: 3 });
		renderHook(() => useApplySettings());
		const tint = tintTheme("#a78bfa", "midnight", 3)!;
		await vi.waitFor(() => expect(root().getPropertyValue("--surface-1")).toBe(tint.vars["--surface-1"]));
		for (const [name, value] of Object.entries(tint.vars)) expect(root().getPropertyValue(name), name).toBe(value);
		expect(accent()).toBe(accentTokens("#7ed957", "midnight", tint.table)["--accent"]);
		expect(cached()?.vars["--bg"]).toBe(tint.vars["--bg"]);
		act(() => useColors.setState({ tint: "off" }));
		for (const name of Object.keys(tint.vars)) expect(root().getPropertyValue(name), name).toBe("");
		expect(cached()?.vars["--bg"]).toBeUndefined();
	});

	it("follows the album, and leaves the see-through canvas to the album backdrop", async () => {
		useColors.setState({ tint: "album", tintStrength: 2 });
		useSettings.setState({ transparency: true, ambient: true });
		play("blue");
		renderHook(() => useApplySettings());
		const tint = tintTheme(BLUE, "midnight", 2)!;
		await vi.waitFor(() => expect(root().getPropertyValue("--surface-2")).toBe(tint.vars["--surface-2"]));
		// The backdrop's glass is the theme's canvas tinted with the album: not tinted twice.
		expect(root().getPropertyValue("--bg")).toBe("");
		act(() => useSettings.setState({ ambient: false }));
		expect(root().getPropertyValue("--bg")).toBe(tint.vars["--bg"]);
	});

	it("uses a chart colour of your own for charts and heatmaps", () => {
		useColors.setState({ chartFrom: "choice", chartColor: "#ff6b6b" });
		renderHook(() => useApplySettings());
		const chart = accentTokens("#ff6b6b", "midnight");
		for (const name of ["--chart-1", "--chart-ink", "--heat-1", "--heat-5"]) expect(root().getPropertyValue(name), name).toBe(chart[name]);
		expect(accent()).toBe(OWN);
	});
});
