import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { appStorage, followOtherTabs } from "../lib/storage";
import type { DesktopEffect } from "../lib/platform";
import { asRecord, bool, clamped, pick } from "../lib/validate";
import type { TimeRange } from "../spotify/types";
import { ACCENT_IDS, DEFAULT_ACCENT_COLOR, normalizeHex, type AccentId } from "./accent";

export type ThemeId = "midnight" | "oled" | "forest" | "light" | "contrast" | "system";
type MotionPref = "system" | "full" | "reduced";
/** Flowing album-colour background: in full screen only, everywhere, or never. */
type AlbumBackground = "fullscreen" | "always" | "off";
/** Top charts' starting range. "all_time" comes from the listening history, not from Spotify. */
export type DefaultRange = TimeRange | "all_time";

export interface Settings {
	theme: ThemeId;
	accent: AccentId;
	/** #rrggbb, used when `accent` is "custom". */
	accentColor: string;
	/** Let the album's colours, or the desktop behind the window, show through. */
	transparency: boolean;
	/** 0 (solid) to 90. */
	transparencyLevel: number;
	/** Frosted-glass blur behind panels. */
	blur: boolean;
	/** While see-through, tint the background with the playing song's colours. */
	ambient: boolean;
	/** While not see-through, waves in the playing song's colours behind the app. */
	albumBackground: AlbumBackground;
	motion: MotionPref;
	/** Turns off blur, ambient glow and decorative animation for low-power use. */
	performance: boolean;
	desktopEffect: DesktopEffect;
	closeToTray: boolean;
	/** Look for new versions by itself (desktop only). */
	checkForUpdates: boolean;
	defaultRange: DefaultRange;
	previewVolume: number;
	/** Public, unlike a client secret. */
	clientId: string;
	sidebarCollapsed: boolean;
	/** Where the Queue button shows the queue: beside the page, or in a window (`player/queueView.ts`). */
	queueView: "side" | "window";
	/** Whether the queue beside the page is open. */
	queueOpen: boolean;
	/** Look up lyrics on LRCLIB. */
	lyrics: boolean;
	/** Positive shows lyrics earlier, negative later. */
	lyricsOffsetMs: number;
	/** 1 is 100 %. */
	uiScale: number;
	/** Pick songs up where they stopped (`player/resume.ts`). */
	resumeSongs: boolean;
	/** Start the Spotify app hidden when Play finds no device (`player/autostart.ts`). */
	startSpotifyHidden: boolean;
	/**
	 * Shortcuts on a single key (Space, letters, / ? [). Speech input and stray presses can set them
	 * off, so they can be turned off (WCAG 2.1.4).
	 */
	singleKeyShortcuts: boolean;
}

export const LYRICS_OFFSET_LIMIT_MS = 3_000;
export const UI_SCALE = { min: 0.75, max: 1.5, step: 0.05 } as const;

export function clampScale(value: number): number {
	const v = Math.round(value / UI_SCALE.step) * UI_SCALE.step;
	return Number(Math.min(UI_SCALE.max, Math.max(UI_SCALE.min, v)).toFixed(2));
}

export const DEFAULT_SETTINGS: Settings = {
	theme: "midnight",
	accent: "lime",
	accentColor: DEFAULT_ACCENT_COLOR,
	transparency: false,
	transparencyLevel: 35,
	blur: true,
	ambient: true,
	albumBackground: "fullscreen",
	motion: "system",
	performance: false,
	// Clear shows the apps behind the window. Mica only tints with the wallpaper.
	desktopEffect: "none",
	closeToTray: false,
	checkForUpdates: true,
	defaultRange: "short_term",
	previewVolume: 0.6,
	clientId: "",
	sidebarCollapsed: false,
	queueView: "side",
	queueOpen: false,
	lyrics: true,
	lyricsOffsetMs: 0,
	uiScale: 1,
	resumeSongs: true,
	startSpotifyHidden: true,
	singleKeyShortcuts: true,
};

/** Storage can hold anything (older versions, manual edits, corruption): every field is checked. */
export function sanitizeSettings(raw: unknown): Settings {
	const r = asRecord(raw) ?? {};
	const d = DEFAULT_SETTINGS;
	return {
		theme: pick(r.theme, ["midnight", "oled", "forest", "light", "contrast", "system"], d.theme),
		// "mint" is what older versions called Teal.
		accent: pick(r.accent === "mint" ? "emerald" : r.accent, ACCENT_IDS, d.accent),
		accentColor: normalizeHex(r.accentColor) ?? d.accentColor,
		transparency: bool(r.transparency, d.transparency),
		transparencyLevel: Math.round(clamped(r.transparencyLevel, 0, 90, d.transparencyLevel)),
		blur: bool(r.blur, d.blur),
		ambient: bool(r.ambient, d.ambient),
		albumBackground: pick(r.albumBackground, ["fullscreen", "always", "off"], d.albumBackground),
		motion: pick(r.motion, ["system", "full", "reduced"], d.motion),
		performance: bool(r.performance, d.performance),
		desktopEffect: pick(r.desktopEffect, ["mica", "acrylic", "none"], d.desktopEffect),
		closeToTray: bool(r.closeToTray, d.closeToTray),
		checkForUpdates: bool(r.checkForUpdates, d.checkForUpdates),
		defaultRange: pick(r.defaultRange, ["short_term", "medium_term", "long_term", "all_time"], d.defaultRange),
		previewVolume: clamped(r.previewVolume, 0, 1, d.previewVolume),
		clientId: typeof r.clientId === "string" && r.clientId.length <= 64 ? r.clientId.trim() : d.clientId,
		sidebarCollapsed: bool(r.sidebarCollapsed, d.sidebarCollapsed),
		queueView: pick(r.queueView, ["side", "window"], d.queueView),
		queueOpen: bool(r.queueOpen, d.queueOpen),
		lyrics: bool(r.lyrics, d.lyrics),
		lyricsOffsetMs: Math.round(clamped(r.lyricsOffsetMs, -LYRICS_OFFSET_LIMIT_MS, LYRICS_OFFSET_LIMIT_MS, d.lyricsOffsetMs) / 100) * 100,
		uiScale: clampScale(clamped(r.uiScale, UI_SCALE.min, UI_SCALE.max, d.uiScale)),
		resumeSongs: bool(r.resumeSongs, d.resumeSongs),
		startSpotifyHidden: bool(r.startSpotifyHidden, d.startSpotifyHidden),
		singleKeyShortcuts: bool(r.singleKeyShortcuts, d.singleKeyShortcuts),
	};
}

/** Version 1 defaulted to Mica, so settings saved under it move to the default, Clear ("none"). */
export function migrateSettings(persisted: unknown, version: number): Record<string, unknown> {
	const p = { ...asRecord(persisted) };
	if (version < 2 && p.desktopEffect === "mica") p.desktopEffect = "none";
	return p;
}

/** What Reset appearance puts back: the settings in Settings › Appearance. */
const APPEARANCE = [
	"theme",
	"accent",
	"accentColor",
	"transparency",
	"transparencyLevel",
	"blur",
	"ambient",
	"albumBackground",
	"desktopEffect",
	"uiScale",
] as const satisfies readonly (keyof Settings)[];
export const appearanceOf = (s: Settings): Partial<Settings> => Object.fromEntries(APPEARANCE.map((key) => [key, s[key]]));

interface SettingsStore extends Settings {
	set: <K extends keyof Settings>(key: K, value: Settings[K]) => void;
	reset: () => void;
}

export const useSettings = create<SettingsStore>()(
	persist(
		(set) => ({
			...DEFAULT_SETTINGS,
			set: (key, value) => set({ [key]: value } as Partial<Settings>),
			reset: () => set(appearanceOf(DEFAULT_SETTINGS)),
		}),
		{
			name: "ss.settings",
			version: 2,
			// Not yet valid settings: `merge` checks every field.
			migrate: (persisted, version) => migrateSettings(persisted, version) as unknown as SettingsStore,
			storage: createJSONStorage(() => appStorage),
			partialize: (s) => {
				const { set: _set, reset: _reset, ...rest } = s;
				return rest;
			},
			merge: (persisted, current) => ({ ...current, ...sanitizeSettings(persisted) }),
		},
	),
);
followOtherTabs(useSettings);

export const THEMES: { id: ThemeId; label: string; description: string; swatch: [string, string, string] }[] = [
	{ id: "midnight", label: "Midnight", description: "Soft black, easy on the eyes", swatch: ["#070707", "#1c1c1c", "#7ed957"] },
	{ id: "oled", label: "OLED black", description: "Pure black, easiest on OLED screens", swatch: ["#000000", "#151515", "#7ed957"] },
	{ id: "forest", label: "Forest", description: "Deep green-tinted dark", swatch: ["#08120b", "#1e3222", "#7ed957"] },
	{ id: "light", label: "Light", description: "Clean and bright", swatch: ["#f3f5f1", "#ffffff", "#2b6e14"] },
	{ id: "contrast", label: "High contrast", description: "Maximum legibility", swatch: ["#000000", "#ffffff", "#9dff70"] },
	{ id: "system", label: "Match system", description: "Midnight or Light from your OS", swatch: ["#070707", "#f3f5f1", "#7ed957"] },
];
