/**
 * Updating from each earlier release, and switching to an older one and back, as a person sees it:
 * the storage each release left (written the way it wrote it, read from the tags; see
 * app/lib/releases.testdata.ts for the full account) opens signed in, with the settings, folders
 * and pins, on the web and on the desktop, whose saved copy (`keptState.ts`) then holds it all.
 */
import { expect, test, type Page } from "@playwright/test";
import { fakeDesktop } from "./fake-desktop";
import { trackErrors } from "./helpers";
import { CLIENT_ID, mockSpotify } from "./mock-spotify";

const OVERVIEW = { level: 1, name: /good (morning|afternoon|evening)|up late/i } as const;
const RELEASES = ["v1.0.0", "v1.2.2"] as const;
type Release = (typeof RELEASES)[number] | "v1.3.0";

/**
 * What the release kept in localStorage, as it wrote it (v1.1.0 added `login` and `clientId` to the
 * sign-in, v1.2.3 the account; v1.3.0 keeps the same keys as v1.2.2).
 */
function releaseStorage(release: Release, now: number): Record<string, string> {
	const first = { accessToken: "access-0", refreshToken: "refresh-0", expiresAt: now + 3_600_000, scope: "" };
	const tokens = release === "v1.3.0" ? { ...first, account: "me" } : first;
	const persisted = (state: unknown, version: number) => JSON.stringify({ state, version });
	return {
		"ss.settings": persisted(
			{
				theme: "forest",
				accent: "custom",
				accentColor: "#ff8800",
				transparency: false,
				transparencyLevel: 35,
				blur: true,
				ambient: true,
				albumBackground: "off",
				motion: "reduced",
				performance: false,
				desktopEffect: "none",
				closeToTray: true,
				defaultRange: "long_term",
				previewVolume: 0.6,
				clientId: CLIENT_ID,
				sidebarCollapsed: false,
				lyrics: true,
				lyricsOffsetMs: 300,
				uiScale: 1,
				resumeSongs: true,
				startSpotifyHidden: false,
				singleKeyShortcuts: true,
			},
			2,
		),
		"ss.auth": JSON.stringify(
			release === "v1.0.0" ? tokens : { ...tokens, login: "AbCdEfGhIjKlMnOp", clientId: CLIENT_ID },
		),
		"ss.playlist-shelf": persisted(
			{
				byAccount: {
					"user:me": {
						pins: [
							{ kind: "playlist", id: "playlist0" },
							{ kind: "folder", id: "f1" },
						],
						folders: [{ id: "f1", name: "Road trip", playlists: ["playlist1"] }],
						labels: { playlist0: { name: "Playlist 1" } },
					},
				},
			},
			1,
		),
		"ss.lyrics-offsets": persisted({ byTrack: { track0: { ms: 300, at: now } } }, 1),
		"ss.playlist-sort": persisted({ byId: { playlist0: { sort: "title", desc: true, at: now } } }, 1),
		"ss.streams-rankings": persisted({ kind: "artist", sort: "ms" }, 0),
		"ss.fullscreenView": "both",
		"ss.sidebar-open-folders": JSON.stringify(["f1"]),
	};
}

/** Put what `release` left in the WebView's storage, once (after the mock's own sign-in). */
async function seedRelease(page: Page, release: Release) {
	await page.addInitScript(
		(values) => {
			if (sessionStorage.getItem("release-seeded")) return;
			sessionStorage.setItem("release-seeded", "1");
			for (const [key, value] of Object.entries(values)) localStorage.setItem(key, value);
		},
		releaseStorage(release, Date.now()),
	);
}

/**
 * Go to a page of the app's origin that runs none of its code: another version of Statsify in the
 * same WebView, or the app closed.
 */
async function awayFromTheApp(page: Page) {
	await page.route("**/__older-version", (route) =>
		route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Another Statsify</title>" }),
	);
	await page.goto("/__older-version");
}

const storageOf = (page: Page) =>
	page.evaluate(() => Object.fromEntries(Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)])));

/** What a person sees of the release's storage: signed in, the theme, the pins and folder, the Client ID. */
async function seesEverything(page: Page) {
	await expect(page.getByRole("heading", OVERVIEW)).toBeVisible();
	await expect(page.locator("html")).toHaveAttribute("data-theme", "forest");
	// The folder is still open (remembered), showing its playlist, named once the library has loaded.
	await expect(page.getByRole("list", { name: "Pinned" }).getByRole("link")).toHaveText([
		"Playlist 1",
		"Road trip",
		/^Playlist( 2)?$/,
	]);
	await page.goto("/settings");
	await expect(page.getByRole("textbox", { name: "Spotify Client ID" })).toHaveValue(CLIENT_ID);
	await expect(page.getByText(/session expired/i)).toHaveCount(0);
}

test.describe("updating from an earlier release", () => {
	for (const release of RELEASES) {
		test(`${release} on the web: signed in, with everything, and nothing rewritten`, async ({ page }) => {
			const errors = trackErrors(page);
			await mockSpotify(page);
			await seedRelease(page, release);
			await page.goto("/");
			const before = await storageOf(page);
			await seesEverything(page);
			const after = await storageOf(page);
			// The app may add its own caches and notes, and the account to the sign-in (which older
			// releases ignore), but what the release kept reads as it was.
			const { account, ...auth } = JSON.parse(after["ss.auth"] ?? "{}");
			expect(account).toBe("me");
			expect(auth).toEqual(JSON.parse(before["ss.auth"] ?? "{}"));
			for (const key of [
				"ss.settings",
				"ss.playlist-shelf",
				"ss.lyrics-offsets",
				"ss.playlist-sort",
				"ss.streams-rankings",
			]) {
				expect(JSON.parse(after[key] ?? "null"), key).toEqual(JSON.parse(before[key] ?? "null"));
			}
			expect(errors).toEqual([]);
		});

		test(`${release} on the desktop: the same, and the saved copy holds it all`, async ({ page }) => {
			const errors = trackErrors(page);
			const desktop = await fakeDesktop(page);
			await mockSpotify(page);
			await seedRelease(page, release);
			await page.goto("/");
			await seesEverything(page);
			const stored = await storageOf(page);
			for (const key of [
				"ss.settings",
				"ss.playlist-shelf",
				"ss.lyrics-offsets",
				"ss.playlist-sort",
				"ss.streams-rankings",
				"ss.fullscreenView",
				"ss.sidebar-open-folders",
			]) {
				await expect.poll(() => desktop.savedState.get(key), { message: key }).toBe(stored[key]);
			}
			// The sign-in, with the account Spotify said it is.
			await expect.poll(() => JSON.parse(desktop.savedState.get("ss.auth") ?? "{}").account).toBe("me");
			expect(await desktop.unknown()).toEqual([]);
			expect(errors).toEqual([]);
		});
	}
});

test.describe("switching to an older release and back", () => {
	test("on the desktop, what v1.0.0 changed meanwhile is what this version opens with", async ({ page }) => {
		const desktop = await fakeDesktop(page);
		const log = await mockSpotify(page);
		await seedRelease(page, "v1.2.2");
		await page.goto("/");
		await expect(page.getByRole("heading", OVERVIEW)).toBeVisible();
		await expect
			.poll(() => page.evaluate(() => Number(localStorage.getItem("ss.kept"))))
			.toBe(desktop.savedGeneration());

		// v1.0.0 ran in the same WebView: it refreshed the sign-in with the fields it knows (no
		// login, Client ID or account), unpinned the folder, made another and switched to Light.
		await page.route("**/__older-release", (route) =>
			route.fulfill({ contentType: "text/html", body: "<!doctype html><title>v1.0.0</title>" }),
		);
		await page.goto("/__older-release");
		await page.evaluate(() => {
			localStorage.setItem(
				"ss.auth",
				JSON.stringify({
					accessToken: "access-v1",
					refreshToken: "refresh-v1",
					expiresAt: Date.now() + 3_600_000,
					scope: "",
				}),
			);
			const settings = JSON.parse(localStorage.getItem("ss.settings") ?? "{}");
			localStorage.setItem("ss.settings", JSON.stringify({ state: { ...settings.state, theme: "light" }, version: 2 }));
			const shelf = JSON.parse(localStorage.getItem("ss.playlist-shelf") ?? "{}");
			const mine = shelf.state.byAccount["user:me"];
			mine.pins = mine.pins.filter((p: { kind: string }) => p.kind !== "folder");
			mine.folders.push({ id: "f2", name: "From the older release", playlists: [] });
			localStorage.setItem("ss.playlist-shelf", JSON.stringify(shelf));
		});

		await page.goto("/library");
		await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
		await expect(page.getByRole("list", { name: "Pinned" }).getByRole("link")).toHaveText(["Playlist 1"]);
		await expect(page.locator("#main").getByRole("link", { name: /From the older release/ })).toBeVisible();
		await expect(page.locator("#main").getByRole("link", { name: /Road trip/ })).toBeVisible();
		await expect.poll(() => desktop.savedState.get("ss.auth") ?? "").toContain("refresh-v1");
		// Spotify was asked with the older release's token: nobody was signed out.
		expect(log.requests.filter((r) => r.path === "/me").at(-1)?.auth).toBe("Bearer access-v1");
		await expect(page.getByText(/session expired/i)).toHaveCount(0);
	});
});

/**
 * 1.3.0's first-paint script, as released (its index.html): what it does with 1.4.0's colour cache
 * before its own code runs. 1.3.0 reads none of 1.4.0's other keys.
 */
const V130_FIRST_PAINT = `
	var s = JSON.parse(localStorage.getItem("ss.settings") || "{}").state || {};
	var t = /^(midnight|oled|forest|light|contrast|system)$/.test(s.theme) ? s.theme : "midnight";
	if (t === "system") t = window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "midnight";
	var r = document.documentElement;
	r.dataset.theme = t;
	r.dataset.scheme = t === "light" ? "light" : "dark";
	r.dataset.accent = /^(lime|emerald|blue|purple|pink|red|orange|yellow|white|custom)$/.test(s.accent) ? s.accent : "lime";
	r.dataset.transparent = String(s.transparency === true);
	if (s.transparency === true) {
		var l = typeof s.transparencyLevel === "number" && isFinite(s.transparencyLevel) ? Math.min(90, Math.max(0, Math.round(s.transparencyLevel))) / 100 : 0.35;
		r.style.setProperty("--bg-alpha", String(Number((1 - l).toFixed(3))));
		r.style.setProperty("--surface-alpha", String(Number((1 - l * 0.55).toFixed(3))));
	}
	var a = JSON.parse(localStorage.getItem("ss.accentVars") || "null");
	if (a && a.theme === t && a.vars) {
		for (var k in a.vars) {
			var v = a.vars[k];
			if (/^--(accent|chart|heat)[a-z0-9-]*$/.test(k) && /^(#[0-9a-f]{6}|rgb\\([0-9 .\\/]+\\))$/.test(v)) r.style.setProperty(k, v);
		}
	}`;

/** A local calendar date `days` before today, as Spotify writes release dates. */
function daysAgo(days: number): string {
	const d = new Date();
	d.setDate(d.getDate() - days);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** A raw album or single by the fake catalogue's "Artist 2". */
const release = (id: string, name: string, type: "album" | "single", date: string) => ({
	id,
	type: "album",
	album_type: type,
	album_group: type,
	name,
	uri: `spotify:album:${id}`,
	release_date: date,
	release_date_precision: "day",
	total_tracks: type === "single" ? 1 : 10,
	images: [],
	artists: [{ id: "artist1", name: "Artist 2", uri: "spotify:artist:artist1" }],
});

/**
 * Three artists in two small playlists (playlist0 and playlist1, which v1.3.0's pins and folder
 * name). Artist 2 has a single from 40 days ago and an album from 2: by default (30 days, all
 * kinds) New releases shows the album; with the choices made below (90 days, singles), the single.
 */
const SIDE_BY_SIDE = {
	artistCount: 3,
	playlistSizes: [5, 5],
	releases: {
		byArtist: {
			artist1: [
				release("fresh1", "Forty Days Single", "single", daysAgo(40)),
				release("fresh2", "Two Days Album", "album", daysAgo(2)),
			],
		},
	},
};

/** The parts of 1.4.0's layout other pages set (sections, song lists, card pages), as it writes them. */
const LATER_PARTS = {
	sections: {
		insights: { order: ["records", "charts"], hidden: ["podcasts"] },
		artist: { order: [], hidden: ["about"] },
	},
	songs: { density: "compact", album: false, added: true, duration: false },
	cards: { library: { view: "list", size: "small" } },
};

const NEW_KEYS = ["ss.layout", "ss.colors", "ss.releases-seen"] as const;
const newKeys = (page: Page) =>
	page.evaluate((keys) => Object.fromEntries(keys.map((k) => [k, localStorage.getItem(k)])), [...NEW_KEYS]);

/** The lists kept on this device, as "account:list" (without creating the database). */
const keptLists = (page: Page) =>
	page.evaluate(async () => {
		if (!(await indexedDB.databases()).some((d) => d.name === "ss.library")) return [];
		return new Promise<string[]>((resolve) => {
			const open = indexedDB.open("ss.library");
			open.onerror = () => resolve([]);
			open.onsuccess = () => {
				const keys = open.result.transaction("index").objectStore("index").getAllKeys();
				keys.onsuccess = () => {
					open.result.close();
					resolve(keys.result.map((k) => (k as string[]).join(":")));
				};
			};
		});
	});

const main = (page: Page) => page.locator("#main");
const sidebar = (page: Page) => page.getByRole("navigation", { name: "Main" });
/** The Overview's section headings, in order (the playing song's name left out). */
const overviewSections = (page: Page) => main(page).locator('h2[id$="-heading"]').allTextContents();
const cssVar = (page: Page, name: string) =>
	page.evaluate((n) => document.documentElement.style.getPropertyValue(n).trim(), name);

/**
 * 1.3.0's storage → 1.4.0, used: a layout, colours and New releases' choices made in the app, a
 * playlist kept → 1.3.0 ran in the same WebView and changed what it knows → 1.4.0 again, which
 * has all of it. On the desktop, 1.3.0 saves its changes to the shell's copy too (it keeps one),
 * and a WebView that then loses its storage gets 1.4.0's choices back from the copy.
 */
async function sideBySide(page: Page, os: "windows" | "linux" | null) {
	const errors = trackErrors(page);
	const desktop = os ? await fakeDesktop(page, { os }) : null;
	const log = await mockSpotify(page, SIDE_BY_SIDE);
	await seedRelease(page, "v1.3.0");
	const layout = page.getByRole("region", { name: "Layout" });
	const plays = page.getByText(/^\d+ plays?, newest first$/);
	const single = main(page).getByRole("link", { name: "Forty Days Single" });
	const album = main(page).getByRole("link", { name: "Two Days Album" });

	// 1.4.0's first start on 1.3.0's storage: signed in, with the theme, the pins and the folder.
	await page.goto("/settings");
	await expect(page.locator("html")).toHaveAttribute("data-theme", "forest");
	await expect(page.getByRole("textbox", { name: "Spotify Client ID" })).toHaveValue(CLIENT_ID);
	// The folder is open (remembered), its playlist named once the library has loaded.
	await expect(page.getByRole("list", { name: "Pinned" }).getByRole("link")).toHaveText([
		"Playlist 1",
		"Road trip",
		/^Playlist( 2)?$/,
	]);

	// Used: the sidebar, a phone tab and the page it opens on (Settings › Layout), and colours.
	await layout.getByRole("switch", { name: "Show Streams" }).click();
	await layout.getByRole("combobox", { name: "First tab" }).selectOption({ label: "New releases" });
	await layout.getByRole("combobox", { name: "Open on" }).selectOption({ label: "Library" });
	await page.getByRole("radiogroup", { name: "Background tint" }).getByRole("radio", { name: "Your colour" }).click();
	await page.getByRole("radiogroup", { name: "Chart colour" }).getByRole("radio", { name: "Your colour" }).click();
	await expect.poll(() => cssVar(page, "--bg")).not.toBe("");
	// The Overview, with Recently played first.
	await sidebar(page).getByRole("link", { name: "Overview", exact: true }).click();
	await page.getByRole("button", { name: "Customise", exact: true }).first().click();
	await page.getByRole("button", { name: "Options for Recently played" }).click();
	await page.getByRole("menuitem", { name: "Move to top" }).click();
	await page.getByRole("region", { name: "Customising Overview" }).getByRole("button", { name: "Done" }).click();
	await expect.poll(async () => (await overviewSections(page))[0]).toBe("Recently played");
	const sections = await overviewSections(page);
	// New releases: the period and the kinds.
	await sidebar(page)
		.getByRole("link", { name: /^New releases/ })
		.click();
	await expect(main(page).getByText("Checked all 3 artists")).toBeVisible({ timeout: 30_000 });
	await expect(album).toBeVisible();
	await main(page).getByRole("radiogroup", { name: "Show" }).getByRole("radio", { name: "Singles & EPs" }).click();
	await main(page).getByLabel("Period").selectOption({ label: "Last 90 days" });
	await expect(single).toBeVisible();
	await expect(album).toHaveCount(0);
	const artistChecks = log.artistAlbums.length;
	// A playlist opened is kept on this device; the history has the plays Spotify listed.
	await page.goto("/playlist/playlist1");
	await expect(page.getByRole("row").first()).toBeVisible();
	await expect.poll(() => keptLists(page)).toContain("me:playlist:playlist1");
	await page.goto("/streams");
	await expect(plays).toBeVisible();
	const playCount = await plays.textContent();
	// And what other pages set (sections, song lists, card pages), as 1.4.0 writes it.
	await awayFromTheApp(page);
	await page.evaluate((parts) => {
		const stored = JSON.parse(localStorage.getItem("ss.layout") ?? "{}");
		localStorage.setItem("ss.layout", JSON.stringify({ ...stored, state: { ...stored.state, ...parts } }));
	}, LATER_PARTS);
	await page.goto("/library");
	await expect(page.getByRole("heading", { level: 1, name: "Library" })).toBeVisible();
	const left = await newKeys(page);
	expect(JSON.parse(left["ss.layout"] ?? "{}").state).toMatchObject(LATER_PARTS);
	expect(Object.values(left)).not.toContain(null);
	if (desktop) {
		for (const key of NEW_KEYS) await expect.poll(() => desktop.savedState.get(key), { message: key }).toBe(left[key]);
	}

	// 1.3.0 ran: its first paint read 1.4.0's colour cache, then it refreshed the sign-in (with the
	// fields it knows, the same as this version's), switched to Light, made a folder and worked out
	// its own colours. It reads and writes none of 1.4.0's keys.
	await awayFromTheApp(page);
	const firstPaint = await page.evaluate((script) => {
		new Function(script)();
		const style = document.documentElement.style;
		const names = Array.from({ length: style.length }, (_, i) => style.item(i));
		return Object.fromEntries(names.map((n) => [n, style.getPropertyValue(n)]));
	}, V130_FIRST_PAINT);
	// Only accent, chart and heatmap colours, as 1.3.0 has them: the tint's are 1.4.0's alone.
	expect(Object.keys(firstPaint)).toEqual(expect.arrayContaining(["--accent", "--chart-1"]));
	for (const [name, value] of Object.entries(firstPaint)) {
		expect(name).toMatch(/^--(accent|chart|heat)/);
		expect(value).toMatch(/^(#[0-9a-f]{6}|rgb\([0-9 ./]+\))$/);
	}
	const changed = await page.evaluate(() => {
		const auth = JSON.parse(localStorage.getItem("ss.auth") ?? "{}");
		const settings = JSON.parse(localStorage.getItem("ss.settings") ?? "{}");
		const shelf = JSON.parse(localStorage.getItem("ss.playlist-shelf") ?? "{}");
		shelf.state.byAccount["user:me"].folders.push({ id: "f130", name: "Made in 1.3.0", playlists: ["playlist0"] });
		const values: Record<string, string> = {
			"ss.auth": JSON.stringify({ ...auth, accessToken: "access-130", refreshToken: "refresh-130" }),
			"ss.settings": JSON.stringify({ state: { ...settings.state, theme: "light" }, version: 2 }),
			"ss.playlist-shelf": JSON.stringify(shelf),
			"ss.accentVars": JSON.stringify({ theme: "light", vars: { "--accent": "#3b7d23", "--accent-text": "#2f6a1b" } }),
		};
		for (const [key, value] of Object.entries(values)) localStorage.setItem(key, value);
		return values;
	});
	if (desktop) {
		// 1.3.0 keeps the same copy: its changes reach the file, and its note says the WebView is level with it.
		for (const [key, value] of Object.entries(changed)) if (key !== "ss.accentVars") desktop.savedState.set(key, value);
		await page.evaluate((generation) => localStorage.setItem("ss.kept", String(generation)), desktop.savedGeneration());
	}

	// 1.4.0 again: what 1.3.0 changed, and everything of its own.
	await page.goto("/library");
	await expect(page.getByRole("heading", { level: 1, name: "Library" })).toBeVisible();
	await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
	await expect(main(page).getByRole("link", { name: /Made in 1\.3\.0/ })).toBeVisible();
	await expect(main(page).getByRole("link", { name: /Road trip/ })).toBeVisible();
	await expect.poll(() => log.requests.filter((r) => r.path === "/me").at(-1)?.auth).toBe("Bearer access-130");
	await expect(page.getByText(/session expired/i)).toHaveCount(0);
	await expect(sidebar(page).getByRole("link", { name: "Streams" })).toHaveCount(0);
	// The tint and the chart colour, worked out again for Light.
	await expect.poll(() => cssVar(page, "--bg")).not.toBe("");
	expect(await cssVar(page, "--chart-1")).not.toBe(await cssVar(page, "--accent"));
	expect(await newKeys(page)).toEqual(left);
	if (desktop) {
		for (const key of NEW_KEYS) expect(desktop.savedState.get(key), key).toBe(left[key]);
		expect(desktop.savedState.get("ss.settings")).toContain('"theme":"light"');
		// The window takes the app's theme where the system draws by it: Windows (its material),
		// not Linux, which has no window materials either (lib/platform.ts).
		const themes = async () =>
			(await desktop.calls())
				.filter((c) => c.cmd === "plugin:window|set_theme")
				.map((c) => (c.args as { value: unknown }).value);
		if (os === "windows") await expect.poll(async () => (await themes()).at(-1)).toBe("light");
		else {
			await page.waitForTimeout(500);
			expect(await themes()).toEqual([]);
			expect(await desktop.materials()).toEqual([]);
		}
	}
	await page.goto("/settings");
	await expect(layout.getByRole("combobox", { name: "First tab" })).toHaveValue("/releases");
	await expect(layout.getByRole("combobox", { name: "Open on" })).toHaveValue("/library");
	await expect(
		page.getByRole("radiogroup", { name: "Background tint" }).getByRole("radio", { name: "Your colour" }),
	).toBeChecked();
	await sidebar(page).getByRole("link", { name: "Overview", exact: true }).click();
	await expect.poll(() => overviewSections(page)).toEqual(sections);
	await sidebar(page)
		.getByRole("link", { name: /^New releases/ })
		.click();
	await expect(single).toBeVisible();
	await expect(album).toHaveCount(0);
	await expect(main(page).getByLabel("Period")).toHaveValue("90");
	// What New releases found was kept: nothing is asked of Spotify again.
	expect(log.artistAlbums).toHaveLength(artistChecks);
	await expect.poll(() => keptLists(page)).toContain("me:playlist:playlist1");
	await page.goto("/streams");
	await expect(plays).toHaveText(playCount ?? "");
	// The other pages' choices, where they're used: song lists compact without Album or Length, the
	// Library as a list of small cards.
	const viewOptions = page.getByRole("menu", { name: "View options" });
	const checked = (role: "menuitemradio" | "menuitemcheckbox", name: string) =>
		expect(viewOptions.getByRole(role, { name, exact: true })).toHaveAttribute("aria-checked", "true");
	const unchecked = (role: "menuitemradio" | "menuitemcheckbox", name: string) =>
		expect(viewOptions.getByRole(role, { name, exact: true })).toHaveAttribute("aria-checked", "false");
	await page.goto("/playlist/playlist1");
	await page.getByRole("button", { name: "View options", exact: true }).click();
	await checked("menuitemradio", "Compact");
	await unchecked("menuitemcheckbox", "Album");
	await unchecked("menuitemcheckbox", "Length");
	await page.keyboard.press("Escape");
	await page.goto("/library");
	await page.getByRole("button", { name: "View options", exact: true }).click();
	await checked("menuitemradio", "List");
	await checked("menuitemradio", "Small");
	await page.keyboard.press("Escape");
	// And Statsify opens on the page chosen in 1.4.0.
	await page.goto("/");
	await expect(page).toHaveURL(/\/library$/);
	await expect(page.getByRole("heading", { level: 1, name: "Library" })).toBeVisible();

	if (desktop) {
		// The WebView then lost all its storage (an update, a crash): the copy has 1.4.0's choices too.
		const kept = await newKeys(page);
		await awayFromTheApp(page);
		await page.evaluate(() => localStorage.clear());
		await page.goto("/library");
		await expect(page.getByRole("heading", { level: 1, name: "Library" })).toBeVisible();
		await expect(sidebar(page).getByRole("link", { name: "Streams" })).toHaveCount(0);
		await expect.poll(() => cssVar(page, "--bg")).not.toBe("");
		expect(await newKeys(page)).toEqual(kept);
		expect(await desktop.unknown()).toEqual([]);
	}
	expect(errors).toEqual([]);
}

test.describe("1.3.0 and 1.4.0 side by side", () => {
	test("on the web, 1.3.0 → 1.4.0 → 1.3.0 → 1.4.0 keeps the layout, colours and New releases, and all 1.3.0 kept", async ({
		page,
	}) => {
		test.setTimeout(120_000);
		await sideBySide(page, null);
	});

	test("after 1.3.0 ran, Statsify still opens on the playlist chosen in 1.4.0, but not for another account", async ({
		page,
	}) => {
		const errors = trackErrors(page);
		const log = await mockSpotify(page, SIDE_BY_SIDE);
		await seedRelease(page, "v1.3.0");
		await page.goto("/library");
		const pinned = page.getByRole("list", { name: "Pinned" });
		await pinned.getByRole("button", { name: "Options for Playlist 1" }).click();
		await page.getByRole("menuitem", { name: "Open Statsify here" }).click();
		await expect(page.locator("[data-toast]").filter({ hasText: "Statsify will open on Playlist 1" })).toBeVisible();

		// 1.3.0 ran and changed the theme: 1.4.0 opens on the playlist.
		await awayFromTheApp(page);
		await page.evaluate(() => {
			const settings = JSON.parse(localStorage.getItem("ss.settings") ?? "{}");
			localStorage.setItem("ss.settings", JSON.stringify({ state: { ...settings.state, theme: "light" }, version: 2 }));
		});
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1, name: "Playlist 1" })).toBeVisible();
		await expect(page).toHaveURL(/\/playlist\/playlist0$/);
		// The Overview link still opens the Overview.
		await sidebar(page).getByRole("link", { name: "Overview", exact: true }).click();
		await expect(page.getByRole("heading", OVERVIEW)).toBeVisible();

		// 1.3.0 signed in as someone else: their Statsify opens on the Overview.
		log.switchAccount("other");
		await awayFromTheApp(page);
		await page.evaluate(() => {
			const expiresAt = Date.now() + 3_600_000;
			localStorage.setItem(
				"ss.auth",
				JSON.stringify({ accessToken: "access-other", refreshToken: "refresh-other", expiresAt, scope: "" }),
			);
		});
		await page.goto("/");
		await expect(page.getByRole("heading", OVERVIEW)).toBeVisible();
		await expect(page).toHaveURL(/\/$/);
		expect(errors).toEqual([]);
	});

	test("1.3.0 signed out and in as someone else: the first account's New releases go once the next is known", async ({
		page,
	}) => {
		const errors = trackErrors(page);
		const log = await mockSpotify(page, SIDE_BY_SIDE);
		await seedRelease(page, "v1.3.0");
		const releasesOf = () =>
			page.evaluate(async () => {
				if (!(await indexedDB.databases()).some((d) => d.name === "ss.releases")) return null;
				return new Promise<unknown>((resolve) => {
					const open = indexedDB.open("ss.releases");
					// Deleted since it was listed: opening would make a new, empty one, there for good.
					open.onupgradeneeded = () => open.transaction?.abort();
					open.onerror = () => resolve(null);
					open.onsuccess = () => {
						try {
							const get = open.result.transaction("meta").objectStore("meta").get("account");
							get.onsuccess = () => {
								open.result.close();
								resolve(get.result ?? null);
							};
						} catch {
							open.result.close();
							resolve(null);
						}
					};
				});
			});
		await page.goto("/releases");
		await expect(main(page).getByText("Checked all 3 artists")).toBeVisible({ timeout: 30_000 });
		await expect.poll(releasesOf).toBe("user:me");

		// 1.3.0 signed out (emptying the kept playlists it knows) and signed in as someone else.
		log.switchAccount("other");
		await awayFromTheApp(page);
		await page.evaluate(async () => {
			const expiresAt = Date.now() + 3_600_000;
			localStorage.setItem(
				"ss.auth",
				JSON.stringify({ accessToken: "access-other", refreshToken: "refresh-other", expiresAt, scope: "" }),
			);
			await new Promise((resolve) => {
				const open = indexedDB.open("ss.library");
				open.onsuccess = () => {
					const tx = open.result.transaction(["lists", "index"], "readwrite");
					tx.objectStore("lists").clear();
					tx.objectStore("index").clear();
					tx.oncomplete = () => resolve(open.result.close());
				};
			});
		});
		await page.goto("/library");
		await expect(page.getByRole("heading", { level: 1, name: "Library" })).toBeVisible();
		await expect.poll(releasesOf).toBeNull();
		expect(errors).toEqual([]);
	});

	for (const os of ["windows", "linux"] as const) {
		test(`on the ${os === "windows" ? "Windows" : "Linux"} desktop, the same, and the shell's copy keeps 1.4.0's choices too`, async ({
			page,
		}) => {
			test.setTimeout(120_000);
			await sideBySide(page, os);
		});
	}
});
