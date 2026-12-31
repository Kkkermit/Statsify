import { IS_DESKTOP, IS_MAC, windowMaterialsAvailable } from "../../lib/platform";

/** Every setting by its name on the page (checked in Settings.test.tsx), with other words people search for. */
export const settingsIndex = (): { name: string; words?: string }[] => [
	{ name: "Theme", words: "dark light night mode midnight oled forest contrast" },
	{ name: "Accent colour", words: "color" },
	{ name: "Accent from", words: "colour color cover" },
	{ name: "Background tint", words: "colour color" },
	{ name: "Chart colour", words: "color" },
	{ name: "Interface size", words: "zoom text font bigger smaller scale" },
	{ name: "See-through", words: "transparent transparency background glass" },
	{ name: "How see-through", words: "transparent transparency level glass" },
	{ name: "Frosted glass blur" },
	{ name: "Album colours when see-through", words: "colors" },
	{ name: "Album colour background", words: "color waves" },
	...(windowMaterialsAvailable() ? [{ name: "Window material", words: "mica acrylic clear" }] : []),
	{ name: "Animations", words: "motion reduced" },
	{ name: "Performance mode", words: "battery" },
	{ name: "Default time range", words: "period" },
	{ name: "Queue", words: "sidebar up next" },
	{ name: "Preview volume", words: "sound" },
	...(IS_DESKTOP
		? [
				{ name: "Start Spotify in the background", words: "hidden launch" },
				{ name: IS_MAC ? "Keep running in the menu bar" : "Keep running in the tray", words: "close quit background" },
			]
		: []),
	{ name: "Resume songs where they stopped", words: "continue position" },
	{ name: "Show lyrics" },
	{ name: "Default timing", words: "lyrics offset sync" },
	{ name: "Single-key shortcuts", words: "keyboard hotkeys" },
	{ name: "Overview", words: "customise customize widgets" },
	{ name: "Open on", words: "start page startup home" },
	{ name: "Sidebar", words: "customise customize hide order pages" },
	{ name: "Phone tabs", words: "mobile" },
	{ name: "Account", words: "sign out in log out in logout login signout delete erase remove data history demo" },
	{ name: "Spotify Client ID", words: "developer app dashboard" },
	{ name: "Your Spotify export", words: "import history remove kept data" },
	{ name: "Clear cached Spotify data", words: "cache" },
	{ name: "Reset appearance", words: "default" },
	...(IS_DESKTOP ? [{ name: "Check for updates", words: "new version upgrade release" }] : []),
	{ name: "Data & about", words: "version update github privacy" },
];

/** Its place in the address: `/settings#interface-size`. */
export const settingHash = (name: string): string =>
	name
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-|-$/g, "");
