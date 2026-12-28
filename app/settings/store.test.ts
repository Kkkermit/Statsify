import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, migrateSettings, sanitizeSettings, useSettings } from "./store";

describe("settings", () => {
	it("moves older installs off Mica, which hides the apps behind the window", () => {
		expect(migrateSettings({ desktopEffect: "mica", theme: "oled" }, 1)).toEqual({ desktopEffect: "none", theme: "oled" });
		expect(migrateSettings({ desktopEffect: "acrylic" }, 1)).toEqual({ desktopEffect: "acrylic" });
		// A choice made on the current version is kept.
		expect(migrateSettings({ desktopEffect: "mica" }, 2)).toEqual({ desktopEffect: "mica" });
		expect(migrateSettings(null, 1)).toEqual({});
	});

	it("defaults to a see-through window and album colours in full screen", () => {
		expect(DEFAULT_SETTINGS.desktopEffect).toBe("none");
		expect(DEFAULT_SETTINGS.albumBackground).toBe("fullscreen");
	});

	it("replaces values it doesn't know or that are out of range", () => {
		expect(sanitizeSettings({ albumBackground: "disco", lyricsOffsetMs: 99_999 })).toMatchObject({ albumBackground: "fullscreen", lyricsOffsetMs: 3_000 });
		expect(sanitizeSettings({ albumBackground: "always" }).albumBackground).toBe("always");
	});

	it("keeps a valid accent and colour, and folds Mint into Teal", () => {
		expect(sanitizeSettings({ accent: "mint" }).accent).toBe("emerald");
		expect(sanitizeSettings({ accent: "custom", accentColor: "#F0A" })).toMatchObject({ accent: "custom", accentColor: "#ff00aa" });
		expect(sanitizeSettings({ accent: "plaid", accentColor: "url(javascript:alert(1))" })).toMatchObject({ accent: "lime", accentColor: "#7ed957" });
	});

	it("keeps single-key shortcuts on unless turned off", () => {
		expect(DEFAULT_SETTINGS.singleKeyShortcuts).toBe(true);
		expect(sanitizeSettings({}).singleKeyShortcuts).toBe(true);
		expect(sanitizeSettings({ singleKeyShortcuts: "no" }).singleKeyShortcuts).toBe(true);
		expect(sanitizeSettings({ singleKeyShortcuts: false }).singleKeyShortcuts).toBe(false);
	});

	it("Reset appearance puts the look back and nothing else: lyrics stay off, shortcuts and playback as chosen", () => {
		const kept = {
			clientId: "0123456789abcdef0123456789abcdef",
			lyrics: false,
			lyricsOffsetMs: 300,
			singleKeyShortcuts: false,
			motion: "reduced",
			performance: true,
			closeToTray: true,
			checkForUpdates: false,
			startSpotifyHidden: false,
			resumeSongs: false,
			previewVolume: 0.2,
			defaultRange: "all_time",
			sidebarCollapsed: true,
			queueView: "window",
			queueOpen: true,
		} as const;
		useSettings.setState({
			...kept,
			theme: "light",
			accent: "custom",
			accentColor: "#ff0000",
			transparency: true,
			transparencyLevel: 90,
			blur: false,
			ambient: false,
			albumBackground: "always",
			desktopEffect: "acrylic",
			uiScale: 1.5,
		});
		useSettings.getState().reset();
		expect(sanitizeSettings(useSettings.getState())).toEqual({ ...DEFAULT_SETTINGS, ...kept });
		useSettings.setState(DEFAULT_SETTINGS);
	});
});
