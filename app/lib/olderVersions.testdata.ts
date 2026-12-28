/**
 * What each release of Statsify kept in the WebView's localStorage, written the way that release
 * wrote it, for the tests that start the current code on top of it (`storeVersions.test.ts`,
 * `keptState.versions.test.ts`). Read from the tags with `git show <tag>:<path>`.
 *
 * v1.0.0 to v1.3.0 all keep the same keys, and every persisted store has the same name and version
 * in all of them: settings 2 (with a `migrate`), shelf, lyrics offsets and playlist sorts 1, resume
 * and the ranking choices 0 (no version given). Up to v1.2.2 only settings has a `migrate` (a store
 * saved under another version is dropped); from v1.2.3 every store takes any version. The sign-in
 * changed twice: v1.0.0 wrote four fields, v1.1.0 added `login` and `clientId`, v1.2.3 the
 * `account` Spotify said it is. From v1.2.3 the desktop app also notes its saved copy's generation
 * (`ss.kept`, desktop only). IndexedDB: `spotify-stats` version 1 (store `datasets`, keyed by
 * `owner`) and `ss.lyrics` version 1 (store `lyrics`) in all of them, and from v1.3.0 the kept
 * playlists, `ss.library` version 1 (stores `lists` and `index`).
 *
 * 1.4.0 adds keys of its own, which no release before it reads or writes (`newStorage`): the
 * layout `ss.layout` and the colours `ss.colors` (persisted stores, version 1), when New releases
 * was last looked at (`ss.releases-seen`), and New releases' cache, IndexedDB `ss.releases`. It
 * adds nothing to the keys above: v1.3.0 rewrites `ss.settings` without the fields it doesn't know.
 */
import type { Settings } from "../settings/store";

export const RELEASES = ["v1.0.0", "v1.1.0", "v1.1.1", "v1.2.0", "v1.2.1", "v1.2.2", "v1.3.0"] as const;
export type Release = (typeof RELEASES)[number];

export const CLIENT_ID = "0123456789abcdef0123456789abcdef";
const OTHER_CLIENT_ID = "fedcba9876543210fedcba9876543210";

/** Settings changed from the defaults: every field these releases have, as every one of them wrote them. */
export const SETTINGS: Omit<Settings, "queueView" | "queueOpen" | "checkForUpdates"> = {
	theme: "forest",
	accent: "custom",
	accentColor: "#ff8800",
	transparency: true,
	transparencyLevel: 60,
	blur: false,
	ambient: false,
	albumBackground: "always",
	motion: "reduced",
	performance: true,
	desktopEffect: "acrylic",
	closeToTray: true,
	defaultRange: "all_time",
	previewVolume: 0.3,
	clientId: CLIENT_ID,
	sidebarCollapsed: true,
	lyrics: false,
	lyricsOffsetMs: 300,
	uiScale: 1.1,
	resumeSongs: false,
	startSpotifyHidden: false,
	singleKeyShortcuts: false,
};

const SCOPE = "user-read-private user-top-read user-read-recently-played playlist-read-private";

/** The sign-in as `release` stored it. The Client ID that issued it differs from the saved one. */
export function releaseTokens(release: Release, now: number): Record<string, unknown> {
	const tokens = {
		accessToken: `access-${release}`,
		refreshToken: `refresh-${release}`,
		expiresAt: now + 3_600_000,
		scope: SCOPE,
	};
	if (release === "v1.0.0") return tokens;
	const login = { ...tokens, login: "AbCdEfGhIjKlMnOp", clientId: OTHER_CLIENT_ID };
	return release === "v1.3.0" ? { ...login, account: "me" } : login;
}

export const SHELF = {
	"user:me": {
		pins: [
			{ kind: "playlist", id: "pl1" },
			{ kind: "folder", id: "f1" },
		],
		folders: [{ id: "f1", name: "Road trip", playlists: ["pl2", "pl3"] }],
		labels: { pl1: { name: "Gym", image: "https://i.scdn.co/image/ab67616d00004851aaaa" }, pl2: { name: "Drive" } },
	},
	demo: { pins: [{ kind: "playlist", id: "demo-pl" }], folders: [], labels: { "demo-pl": { name: "Demo mix" } } },
};

export const releaseOffsets = (now: number) => ({
	"4uLU6hMCjMI75M1A2tKUQC": { ms: 300, at: now - 1_000 },
	"spotify:local:a:b:c:200": { ms: -500, at: now - 2_000 },
});

export const releaseResume = (now: number) => ({
	songs: { "spotify:track:4uLU6hMCjMI75M1A2tKUQC": { ms: 65_000, at: now - 3_600_000 } },
	last: {
		uri: "spotify:track:4uLU6hMCjMI75M1A2tKUQC",
		contextUri: "spotify:playlist:pl1",
		positionMs: 65_000,
		durationMs: 200_000,
		name: "A song",
		at: now - 3_600_000,
	},
});

export const releaseSorts = (now: number) => ({ pl1: { sort: "title", desc: true, at: now - 5_000 } });

export const RANKINGS = { kind: "artist", sort: "ms" };

/** What a zustand persist store with `createJSONStorage` writes. */
const persisted = (state: unknown, version: number) => JSON.stringify({ state, version });

/** Everything `release` kept in localStorage for a signed-in user who changed everything once. */
export function releaseStorage(release: Release, now: number): Record<string, string> {
	return {
		"ss.settings": persisted(SETTINGS, 2),
		"ss.auth": JSON.stringify(releaseTokens(release, now)),
		"ss.playlist-shelf": persisted({ byAccount: SHELF }, 1),
		"ss.lyrics-offsets": persisted({ byTrack: releaseOffsets(now) }, 1),
		"ss.resume": persisted(releaseResume(now), 0),
		"ss.playlist-sort": persisted({ byId: releaseSorts(now) }, 1),
		"ss.streams-rankings": persisted(RANKINGS, 0),
		"ss.fullscreenView": "both",
		"ss.sidebar-open-folders": JSON.stringify(["f1"]),
		// Caches every release rebuilds by itself: not kept in the desktop copy.
		"ss.accentVars": JSON.stringify({ theme: "forest", vars: { "--accent": "#ff8800" } }),
		"ss.art": JSON.stringify({ v: 1, tracks: {}, artists: {}, names: {} }),
	};
}

/** 1.4.0's layout, every part changed from the defaults (`settings/layout.ts`). */
export const LAYOUT = {
	overview: [
		{ id: "top-artists", type: "top-artists", width: "full", options: { range: "long_term" } },
		{ id: "now-playing", type: "now-playing", width: "full", options: {} },
		{ id: "recent", type: "recent", width: "half", options: { rows: 10 } },
		{ id: "playlist-1", type: "playlist", width: "half", options: { playlistId: "pl1", playlistName: "Gym", rows: 6 } },
		{ id: "new-releases", type: "new-releases", width: "full", options: {} },
	],
	sections: {
		insights: { order: ["records", "charts", "habits"], hidden: ["podcasts"] },
		"now-playing": { order: ["queue", "song"], hidden: ["lyrics"] },
	},
	songs: { density: "compact", album: false, added: true, duration: false },
	cards: { library: { view: "list", size: "small" }, releases: { view: "grid", size: "small" } },
	nav: {
		order: [
			"/",
			"/insights",
			"/top",
			"/streams",
			"/recent",
			"/releases",
			"/library",
			"/search",
			"/now-playing",
			"/import",
			"/settings",
		],
		hidden: ["/streams"],
		tabs: ["/", "/releases", "/library", "/search"],
	},
	releases: { days: 90, kinds: "singles", background: false },
	start: { kind: "playlist", id: "pl1", name: "Gym", account: "user:me" },
};

/** 1.4.0's colours, every one changed from the defaults (`settings/colors.ts`). */
export const COLORS = {
	accentFrom: "album",
	tint: "choice",
	tintColor: "#7048e8",
	tintStrength: 3,
	chartFrom: "choice",
	chartColor: "#ff6b6b",
};

/** When each account last looked at New releases (`releases/seen.ts`). */
export const releasesSeen = (now: number) => ({ "user:me": now - 86_400_000, demo: now - 2 * 86_400_000 });

/** The keys 1.4.0 adds, as it writes them: an older release leaves them as they are. */
export function newStorage(now: number): Record<string, string> {
	return {
		"ss.layout": persisted(LAYOUT, 1),
		"ss.colors": persisted(COLORS, 1),
		"ss.releases-seen": JSON.stringify(releasesSeen(now)),
	};
}

/**
 * The keys the desktop copy keeps, of those every release wrote, and of 1.4.0's own. The layout
 * and the colours are choices made once and expected to stay, like the settings; when New
 * releases was last looked at decides what is new, so losing it would count everything already
 * seen as new again. Not kept: the colours worked out for the first paint (`ss.accentVars`, worked
 * out again at start-up) and New releases' cache (IndexedDB, which the copy doesn't hold: checked
 * again).
 */
export const KEPT_KEYS = [
	"ss.settings",
	"ss.auth",
	"ss.playlist-shelf",
	"ss.lyrics-offsets",
	"ss.resume",
	"ss.playlist-sort",
	"ss.streams-rankings",
	"ss.fullscreenView",
	"ss.sidebar-open-folders",
	"ss.layout",
	"ss.colors",
	"ss.releases-seen",
];

/**
 * The persisted stores' versions in every release, which the current code must keep (see
 * storeVersions.test.ts): the six every release has, and 1.4.0's layout and colours, which take
 * whatever version saved them (an older release never wrote them, a newer one may number them
 * differently).
 */
export const STORE_VERSIONS: Record<string, number> = {
	"ss.settings": 2,
	"ss.playlist-shelf": 1,
	"ss.lyrics-offsets": 1,
	"ss.playlist-sort": 1,
	"ss.resume": 0,
	"ss.streams-rankings": 0,
	"ss.layout": 1,
	"ss.colors": 1,
};
