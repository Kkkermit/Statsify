import { expect, test, type Page } from "@playwright/test";
import { argsOf, fakeDesktop, type FakeDesktop, restartAfter, savedAll } from "./fake-desktop";
import {
	cssVar,
	customiseBar,
	keptLists,
	leaveApp,
	openPage,
	overviewHeading,
	startCustomising,
	storeSignIn,
	toastSaying,
	trackErrors,
} from "./helpers";
import { daysAgo, release } from "./mock-catalogue";
import { CLIENT_ID, mockSpotify } from "./mock-spotify";

/**
 * Updating from earlier releases, and switching to an older one and back. The storage each release left is
 * written as that release wrote it (see app/lib/olderVersions.testdata.ts).
 */

const RELEASES = ["v1.0.0", "v1.2.2"] as const;
type Release = (typeof RELEASES)[number] | "v1.3.0";

/** The persisted stores every release has. */
const STORES = ["ss.settings", "ss.playlist-shelf", "ss.lyrics-offsets", "ss.playlist-sort", "ss.streams-rankings"];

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

/** Put what `release` left in storage, once, over the mock's own sign-in. */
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

/** The theme an older version chose while it ran. */
const chooseLight = (page: Page) =>
	page.evaluate(() => {
		const settings = JSON.parse(localStorage.getItem("ss.settings") ?? "{}");
		localStorage.setItem("ss.settings", JSON.stringify({ state: { ...settings.state, theme: "light" }, version: 2 }));
	});

const storageOf = (page: Page) =>
	page.evaluate(() => Object.fromEntries(Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)])));

/** The pins, with the folder open. Its playlist is named once the library has loaded. */
const seesPins = (page: Page) =>
	expect(page.getByRole("list", { name: "Pinned" }).getByRole("link")).toHaveText([
		"Playlist 1",
		"Road trip",
		/^Playlist( 2)?$/,
	]);

/** Signed in, with the theme, the pins, the folder and the Client ID. */
async function seesEverything(page: Page) {
	await expect(overviewHeading(page)).toBeVisible();
	await expect(page.locator("html")).toHaveAttribute("data-theme", "forest");
	await seesPins(page);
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
			// Older releases ignore the account added to the sign-in.
			const { account, ...auth } = JSON.parse(after["ss.auth"] ?? "{}");
			expect(account).toBe("me");
			expect(auth).toEqual(JSON.parse(before["ss.auth"] ?? "{}"));
			for (const key of STORES) {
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
			for (const key of [...STORES, "ss.fullscreenView", "ss.sidebar-open-folders"]) {
				await expect.poll(() => desktop.savedState.get(key), { message: key }).toBe(stored[key]);
			}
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
		await expect(overviewHeading(page)).toBeVisible();
		await savedAll(page, desktop);

		// v1.0.0 writes no login, Client ID or account with the sign-in.
		await leaveApp(page);
		await chooseLight(page);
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
		expect(log.requests.filter((r) => r.path === "/me").at(-1)?.auth).toBe("Bearer access-v1");
		await expect(page.getByText(/session expired/i)).toHaveCount(0);
	});
});

/** 1.3.0's first-paint script (its index.html), which reads 1.4.0's colour cache. It reads no other key of 1.4.0's. */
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

/**
 * Three artists in the two playlists v1.3.0's pins and folder name. New releases shows the album with its
 * defaults, and the single with the choices made below.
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

const main = (page: Page) => page.locator("#main");
const sidebar = (page: Page) => page.getByRole("navigation", { name: "Main" });
/** The Overview's section headings, in order (the playing song's name left out). */
const overviewSections = (page: Page) => main(page).locator('h2[id$="-heading"]').allTextContents();

/**
 * 1.3.0 runs in the same WebView: it refreshes the sign-in, switches to Light, makes a folder and works out
 * its own colours. On the desktop it saves them to the shell's copy too.
 */
async function run130(page: Page, desktop: FakeDesktop | null) {
	await leaveApp(page);
	const firstPaint = await page.evaluate((script) => {
		new Function(script)();
		const style = document.documentElement.style;
		const names = Array.from({ length: style.length }, (_, i) => style.item(i));
		return Object.fromEntries(names.map((n) => [n, style.getPropertyValue(n)]));
	}, V130_FIRST_PAINT);
	// The tint's are 1.4.0's alone.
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
		for (const [key, value] of Object.entries(changed)) if (key !== "ss.accentVars") desktop.savedState.set(key, value);
		await page.evaluate((generation) => localStorage.setItem("ss.kept", String(generation)), desktop.savedGeneration());
	}
}

/** The song lists and card pages follow `LATER_PARTS`. */
async function expectLaterParts(page: Page) {
	const viewOptions = page.getByRole("menu", { name: "View options" });
	const expectChecked = (role: "menuitemradio" | "menuitemcheckbox", name: string, checked: boolean) =>
		expect(viewOptions.getByRole(role, { name, exact: true })).toHaveAttribute("aria-checked", String(checked));
	await page.goto("/playlist/playlist1");
	await page.getByRole("button", { name: "View options", exact: true }).click();
	await expectChecked("menuitemradio", "Compact", true);
	await expectChecked("menuitemcheckbox", "Album", false);
	await expectChecked("menuitemcheckbox", "Length", false);
	await page.keyboard.press("Escape");
	await page.goto("/library");
	await page.getByRole("button", { name: "View options", exact: true }).click();
	await expectChecked("menuitemradio", "List", true);
	await expectChecked("menuitemradio", "Small", true);
	await page.keyboard.press("Escape");
}

/**
 * 1.3.0's storage opened in 1.4.0, where a layout, colours and New releases' choices are made, then 1.3.0,
 * then 1.4.0 again, which has all of it.
 */
async function sideBySide(page: Page, os: "windows" | "linux" | null) {
	const errors = trackErrors(page);
	const desktop = os ? await fakeDesktop(page, { os }) : null;
	const log = await mockSpotify(page, SIDE_BY_SIDE);
	await seedRelease(page, "v1.3.0");
	const layout = page.getByRole("region", { name: "Layout" });
	const plays = page.getByText(/^\d+ plays?, short ones included, newest first$/);
	const single = main(page).getByRole("link", { name: "Forty Days Single" });
	const album = main(page).getByRole("link", { name: "Two Days Album" });

	await page.goto("/settings");
	await expect(page.locator("html")).toHaveAttribute("data-theme", "forest");
	await expect(page.getByRole("textbox", { name: "Spotify Client ID" })).toHaveValue(CLIENT_ID);
	await seesPins(page);

	await layout.getByRole("switch", { name: "Show Streams" }).click();
	await layout.getByRole("combobox", { name: "First tab" }).selectOption({ label: "New releases" });
	await layout.getByRole("combobox", { name: "Open on" }).selectOption({ label: "Library" });
	await page.getByRole("radiogroup", { name: "Background tint" }).getByRole("radio", { name: "Your colour" }).click();
	await page.getByRole("radiogroup", { name: "Chart colour" }).getByRole("radio", { name: "Your colour" }).click();
	await expect.poll(() => cssVar(page, "--bg")).not.toBe("");
	await openPage(page, "Overview");
	await startCustomising(page);
	await page.getByRole("button", { name: "Options for Recently played" }).click();
	await page.getByRole("menuitem", { name: "Move to top" }).click();
	await customiseBar(page).getByRole("button", { name: "Done" }).click();
	await expect.poll(async () => (await overviewSections(page))[0]).toBe("Recently played");
	const sections = await overviewSections(page);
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
	await page.goto("/playlist/playlist1");
	await expect(page.getByRole("row").first()).toBeVisible();
	await expect.poll(() => keptLists(page)).toContain("me:playlist:playlist1");
	await page.goto("/streams");
	await expect(plays).toBeVisible();
	const playCount = await plays.textContent();
	await leaveApp(page);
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

	await run130(page, desktop);

	await page.goto("/library");
	await expect(page.getByRole("heading", { level: 1, name: "Library" })).toBeVisible();
	await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
	await expect(main(page).getByRole("link", { name: /Made in 1\.3\.0/ })).toBeVisible();
	await expect(main(page).getByRole("link", { name: /Road trip/ })).toBeVisible();
	await expect.poll(() => log.requests.filter((r) => r.path === "/me").at(-1)?.auth).toBe("Bearer access-130");
	await expect(page.getByText(/session expired/i)).toHaveCount(0);
	await expect(sidebar(page).getByRole("link", { name: "Streams" })).toHaveCount(0);
	await expect.poll(() => cssVar(page, "--bg")).not.toBe("");
	expect(await cssVar(page, "--chart-1")).not.toBe(await cssVar(page, "--accent"));
	expect(await newKeys(page)).toEqual(left);
	if (desktop) {
		for (const key of NEW_KEYS) expect(desktop.savedState.get(key), key).toBe(left[key]);
		expect(desktop.savedState.get("ss.settings")).toContain('"theme":"light"');
		// Linux draws nothing by the window's theme, and has no window materials.
		const themes = async () =>
			(await argsOf<{ value: string }>(desktop, "plugin:window|set_theme")).map((args) => args.value);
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
	await openPage(page, "Overview");
	await expect.poll(() => overviewSections(page)).toEqual(sections);
	await sidebar(page)
		.getByRole("link", { name: /^New releases/ })
		.click();
	await expect(single).toBeVisible();
	await expect(album).toHaveCount(0);
	await expect(main(page).getByLabel("Period")).toHaveValue("90");
	// Nothing is asked of Spotify again.
	expect(log.artistAlbums).toHaveLength(artistChecks);
	await expect.poll(() => keptLists(page)).toContain("me:playlist:playlist1");
	await page.goto("/streams");
	await expect(plays).toHaveText(playCount ?? "");
	await expectLaterParts(page);
	await page.goto("/");
	await expect(page).toHaveURL(/\/library$/);
	await expect(page.getByRole("heading", { level: 1, name: "Library" })).toBeVisible();

	if (desktop) {
		const kept = await newKeys(page);
		await page.goto("/library");
		await restartAfter(page, () => localStorage.clear());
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
		await expect(toastSaying(page, "Statsify will open on Playlist 1")).toBeVisible();

		await leaveApp(page);
		await chooseLight(page);
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1, name: "Playlist 1" })).toBeVisible();
		await expect(page).toHaveURL(/\/playlist\/playlist0$/);
		await openPage(page, "Overview");
		await expect(overviewHeading(page)).toBeVisible();

		log.switchAccount("other");
		await leaveApp(page);
		await storeSignIn(page, "other");
		await page.goto("/");
		await expect(overviewHeading(page)).toBeVisible();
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
					// Deleted since it was listed: don't make a new, empty one.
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

		// Signing out, 1.3.0 empties the kept playlists it knows.
		log.switchAccount("other");
		await leaveApp(page);
		await storeSignIn(page, "other");
		await page.evaluate(async () => {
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
