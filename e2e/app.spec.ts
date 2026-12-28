import { gzipSync } from "node:zlib";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { enterDemo, noSeriousA11y, settled, setVisible } from "./helpers";
import { mockSpotify } from "./mock-spotify";

async function expectNoHorizontalScroll(page: Page) {
	// The app shell scrolls inside <main>, which can scroll sideways while the page itself doesn't.
	const overflow = await page.evaluate(() => {
		const main = document.getElementById("main");
		return Math.max(document.documentElement.scrollWidth - window.innerWidth, main ? main.scrollWidth - main.clientWidth : 0);
	});
	expect(overflow).toBeLessThanOrEqual(1);
}

test.describe("first run", () => {
	test("landing page explains the app and offers sign-in or demo", async ({ page, baseURL }) => {
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1, name: /by the numbers/i })).toBeVisible();
		await noSeriousA11y(page, "landing");
		await expectNoHorizontalScroll(page);
		await page.getByRole("button", { name: "Connect Spotify" }).click();
		await expect(page).toHaveURL(/\/setup$/);
		await expect(page.getByRole("heading", { name: "Connect to Spotify" })).toBeVisible();
		await expect(page.getByLabel("Redirect URI")).toHaveText(`${baseURL}/callback`);
		await noSeriousA11y(page, "setup");
		await page.getByLabel("Client ID").fill("not-valid");
		await page.getByRole("button", { name: "Save and sign in" }).click();
		await expect(page.getByText(/doesn't look right/)).toBeVisible();
		// Focus goes back to the field, which says it's invalid and why.
		await expect(page.getByLabel("Client ID")).toBeFocused();
		await expect(page.getByLabel("Client ID")).toHaveAttribute("aria-invalid", "true");
		await expect(page.getByLabel("Client ID")).toHaveAccessibleDescription(/doesn't look right/);
	});

	test("the landing page's feature cards rise in as they scroll into view, and are there at once with reduced motion", async ({ page }, info) => {
		test.skip(info.project.name !== "desktop", "Runs once, on the desktop project");
		const cards = page.getByRole("region", { name: "Features" }).getByRole("listitem");
		const shown = () => cards.evaluateAll((items) => items.filter((item) => getComputedStyle(item).opacity === "1").length);
		// Short enough that every card starts below the fold.
		await page.setViewportSize({ width: 1366, height: 600 });
		await page.goto("/");
		await expect(cards).toHaveCount(6);
		expect(await shown()).toBe(0);
		for (const card of await cards.all()) await card.scrollIntoViewIfNeeded();
		await expect.poll(shown).toBe(6);

		// The system's setting, then the app's own.
		await page.emulateMedia({ reducedMotion: "reduce" });
		await page.reload();
		await expect(cards).toHaveCount(6);
		expect(await shown()).toBe(6);
		await page.emulateMedia({ reducedMotion: null });
		await page.evaluate(() => localStorage.setItem("ss.settings", JSON.stringify({ state: { motion: "reduced" }, version: 2 })));
		await page.reload();
		await expect(cards).toHaveCount(6);
		expect(await shown()).toBe(6);
	});

	test("demo mode opens the dashboard", async ({ page }) => {
		await page.goto("/");
		await page.getByRole("button", { name: "Explore the demo" }).first().click();
		await expect(page.getByRole("heading", { level: 1, name: /good (morning|afternoon|evening)|up late/i })).toBeVisible();
		await expect(page.getByRole("region", { name: "Player" })).toBeVisible();
	});
});

const ROUTES: [string, RegExp][] = [
	["/", /good (morning|afternoon|evening)|up late/i],
	["/top/tracks", /your top tracks/i],
	["/top/artists", /your top artists/i],
	["/top/albums", /your top albums/i],
	["/top/genres", /your top genres/i],
	["/streams", /^streams$/i],
	["/streams?range=custom", /^streams$/i],
	["/recent", /recently played/i],
	["/insights", /insights/i],
	["/insights?tab=export", /insights/i],
	["/library", /library/i],
	["/library?tab=liked", /library/i],
	["/releases", /new releases/i],
	["/search?q=the", /search/i],
	["/now-playing", /.+/],
	["/lyrics", /.+/],
	["/import", /import your listening history/i],
	["/settings", /settings/i],
	["/nope", /page not found/i],
];

test.describe("every page", () => {
	for (const [path, heading] of ROUTES) {
		test(`${path} renders, is accessible and fits the screen`, async ({ page }) => {
			const errors: string[] = [];
			page.on("pageerror", (e) => errors.push(e.message));
			await enterDemo(page, path);
			await expect(page.getByRole("heading", { level: 1, name: heading }).first()).toBeAttached();
			await page.waitForLoadState("networkidle");
			await settled(page);
			await noSeriousA11y(page, path);
			await expectNoHorizontalScroll(page);
			expect(errors).toEqual([]);
		});
	}
});

test.describe("player", () => {
	test("play, skip, shuffle and repeat", async ({ page, isMobile }) => {
		await enterDemo(page, "/now-playing");
		const main = page.locator("#main");
		const title = main.getByRole("heading", { level: 1 });
		await expect(title).toBeVisible();
		const before = await title.textContent();

		await main.getByRole("button", { name: "Play", exact: true }).click();
		await expect(main.getByRole("button", { name: "Pause", exact: true })).toBeVisible();

		await main.getByRole("button", { name: "Next", exact: true }).click();
		await expect(title).not.toHaveText(before ?? "");

		const shuffle = main.getByRole("button", { name: /shuffle/i }).first();
		await shuffle.click();
		await expect(shuffle).toHaveAttribute("aria-pressed", "true");

		const repeat = main.getByRole("button", { name: /repeat/i }).first();
		await repeat.click();
		await expect(repeat).toHaveAttribute("aria-pressed", "true");

		if (!isMobile) {
			// Space on a focused button activates that button; the global shortcut applies elsewhere.
			await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
			await page.keyboard.press("Space");
			await expect(main.getByRole("button", { name: "Play", exact: true })).toBeVisible();
		}
	});

	test("devices dialog lists Spotify Connect devices", async ({ page }) => {
		await enterDemo(page, "/now-playing");
		await page.locator("#main").getByRole("button", { name: /this pc|choose device/i }).click();
		const dialog = page.getByRole("dialog", { name: "Connect to a device" });
		await expect(dialog.getByRole("button", { name: /living room speaker/i })).toBeVisible();
		await dialog.getByRole("button", { name: /living room speaker/i }).click();
		// The music moves as it is, as with Spotify's own device picker: paused, it stays paused.
		await expect(page.getByText("Ready to play on Living Room Speaker")).toBeVisible();
		await expect(page.locator("#main").getByRole("button", { name: "Play", exact: true })).toBeVisible();
		// Picking the device already playing just closes the dialog.
		await page.locator("#main").getByRole("button", { name: /living room speaker/i }).click();
		await dialog.getByRole("button", { name: /living room speaker/i }).click();
		await expect(dialog).toBeHidden();
		await page.waitForTimeout(300);
		expect(await page.getByText("Ready to play on Living Room Speaker").count()).toBe(1);
	});

	test("track menu opens a 30-second preview", async ({ page }) => {
		await enterDemo(page, "/top/tracks");
		await page.getByRole("button", { name: /more options for/i }).first().click();
		await page.getByRole("menuitem", { name: /preview/i }).click();
		await expect(page.getByRole("complementary", { name: /preview/i })).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(page.getByRole("complementary", { name: /preview/i })).toBeHidden();
	});
});

test.describe("library & playlists", () => {
	test("search a large playlist and render it virtually", async ({ page }) => {
		await enterDemo(page, "/library");
		await page.getByRole("link", { name: "Everything I've Ever Liked" }).click();
		await expect(page.getByRole("heading", { level: 1, name: "Everything I've Ever Liked" })).toBeVisible();
		await expect(page.getByText(/^\d[\d,]* tracks$/).first()).toBeVisible();
		const rows = await page.getByRole("row").count();
		expect(rows).toBeLessThan(80); // ~800 tracks, only visible rows are in the DOM

		await page.getByRole("searchbox", { name: "Search this playlist" }).fill("light");
		await expect(page.getByText(/tracks match “light”/)).toBeVisible();

		await page.getByRole("button", { name: "Playlist stats" }).click();
		await expect(page.getByRole("region", { name: "Most featured artists" })).toBeVisible();
	});

	test("filter playlists by name", async ({ page }) => {
		await enterDemo(page, "/library");
		await page.getByRole("searchbox", { name: "Filter playlists" }).fill("focus");
		await expect(page.getByRole("link", { name: "Focus Flow" })).toBeVisible();
		await expect(page.getByRole("link", { name: "Gym Rotation" })).toHaveCount(0);
	});
});

test.describe("history import", () => {
	test("imports an extended streaming history file", async ({ page }) => {
		await enterDemo(page, "/import");
		const plays = Array.from({ length: 3 }, (_, i) => ({
			ts: `2019-0${i + 1}-15T12:00:00Z`,
			ms_played: 180000,
			master_metadata_track_name: `E2E Song ${i}`,
			master_metadata_album_artist_name: "E2E Artist",
			master_metadata_album_album_name: "E2E Album",
			spotify_track_uri: `spotify:track:e2e${i}`,
			platform: "Windows 10",
			conn_country: "GB",
			reason_end: "trackdone",
			skipped: null,
			shuffle: false,
			offline: false,
		}));
		await page.locator('input[type="file"]').setInputFiles({ name: "Streaming_History_Audio_2019.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(plays)) });
		await expect(page.getByRole("heading", { name: "Import complete" })).toBeVisible();
		await expect(page.getByRole("cell", { name: "Extended streaming history" })).toBeVisible();
		await page.goto("/insights");
		await expect(page.getByRole("radio", { name: "2019" })).toBeVisible();
	});
});

test.describe("settings & keyboard", () => {
	test("themes and transparency apply instantly", async ({ page }) => {
		await enterDemo(page, "/settings");
		await page.getByRole("radio", { name: /^Light/ }).click();
		await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
		await page.getByRole("radio", { name: "Teal" }).click();
		await expect(page.locator("html")).toHaveAttribute("data-accent", "emerald");
		await page.getByRole("switch", { name: "Transparent background" }).click();
		await expect(page.locator("html")).toHaveAttribute("data-transparent", "true");
		const slider = page.getByRole("slider", { name: "Transparency level" });
		await slider.focus();
		await slider.press("ArrowRight");
		expect(await page.evaluate(() => document.documentElement.style.getPropertyValue("--bg-alpha"))).toBe("0.6");
		await noSeriousA11y(page, "settings (light)");
		await page.reload();
		await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
	});

	test("skip link moves focus to the main content", async ({ page, isMobile }) => {
		test.skip(isMobile, "Skip links are a keyboard feature");
		await enterDemo(page, "/");
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		await page.keyboard.press("Tab");
		const skip = page.getByRole("link", { name: "Skip to content" });
		await expect(skip).toBeFocused();
		await page.keyboard.press("Enter");
		await expect(page).toHaveURL(/#main$/);
	});
});

/** A demo playlist's id (the catalogue is deterministic, but its ids are generated), from a page of its own. */
async function demoPlaylistId(browser: Browser, name: string): Promise<string> {
	const context = await browser.newContext();
	const page = await context.newPage();
	await enterDemo(page, "/library");
	const href = await page.getByRole("link", { name, exact: true }).first().getAttribute("href");
	await context.close();
	const id = /\/playlist\/([A-Za-z0-9]+)/.exec(href ?? "")?.[1];
	if (!id) throw new Error(`No demo playlist called ${name}`);
	return id;
}

/** Every widget the Overview can hold, once each, paired where they take half the width. */
const allWidgets = (playlistId: string) =>
	[
		["now-playing", "full"],
		["key-stats", "full"],
		["top-tracks", "half"],
		["recent", "half"],
		["top-artists", "full"],
		["listening-clock", "full"],
		["new-releases", "half"],
		["pinned", "half"],
		["playlist", "full", { playlistId, playlistName: "Focus Flow" }],
		["this-week", "half"],
		["on-this-day", "half"],
		["never-played", "half"],
		["top-genres", "half"],
		["top-albums", "half"],
		["quick-links", "full"],
	].map(([type, width, options = {}]) => ({ id: type, type, width, options }));

/** Put these `ss.*` entries in storage before the app's code runs, once per test (reloads keep what the app changed). */
async function seedStorage(page: Page, entries: Record<string, unknown>): Promise<void> {
	await page.addInitScript((all) => {
		if (sessionStorage.getItem("budget-seeded")) return;
		sessionStorage.setItem("budget-seeded", "1");
		for (const [key, value] of Object.entries(all)) localStorage.setItem(key, JSON.stringify(value));
	}, entries);
}

const layout = (state: Record<string, unknown>) => ({ state, version: 1 });
const colours = (state: Record<string, unknown>) => ({ state, version: 1 });
/** "Check once a day" on, for a demo that has opened New releases before: the daily check runs for it. */
const BACKGROUND_RELEASES = {
	"ss.layout": layout({ releases: { days: 30, kinds: "all", background: true } }),
	"ss.releases-seen": { demo: Date.UTC(2026, 0, 1) },
};

/** Chunks are named after their module plus a hash: /assets/Overview-a1b2c3d4.js. */
const chunkOf = (url: string) => /\/assets\/([\w.-]+?)-[\w-]{8}\.js$/.exec(url)?.[1];

/** The chunks the page fetches from now on, by module name. */
function chunksFetched(page: Page): string[] {
	const fetched: string[] = [];
	page.on("request", (request) => {
		const chunk = chunkOf(request.url());
		if (chunk) fetched.push(chunk);
	});
	return fetched;
}

/**
 * Code that start-up must never fetch: customise mode (with the widget gallery), the Overview's
 * extra widgets, New releases' page, its scan and the demo's releases, the menu of View options
 * (its pages bring it) and the full-screen player's lyrics. `tint` too, unless a tint is on.
 */
const LATER = ["customiseMode", "extraWidgets", "Releases", "useReleases", "releases", "keptArtists", "ViewOptions", "ChoiceMenu", "LyricsPanel"];

test("stays light on memory after browsing every page, the Overview with every widget", async ({ page, browser, browserName }, info) => {
	test.skip(browserName !== "chromium");
	// The heap doesn't depend on the window's size: once is enough.
	test.skip(info.project.name !== "desktop", "Runs once, on the desktop project");
	await seedStorage(page, { "ss.layout": layout({ overview: allWidgets(await demoPlaylistId(browser, "Focus Flow")) }) });
	await enterDemo(page, "/");
	await expect(page.getByRole("heading", { level: 2, name: "Quick links" })).toBeVisible();
	await settled(page);
	// Inside the app, as people browse: whatever a page leaves behind adds up. New releases is on
	// the tour (ROUTES), and the Overview with every widget starts and ends it.
	for (const [path, heading] of [...ROUTES, ROUTES[0]]) {
		await page.evaluate((to) => {
			history.pushState(null, "", to);
			dispatchEvent(new PopStateEvent("popstate"));
		}, path);
		await expect(page.getByRole("heading", { level: 1, name: heading }).first()).toBeAttached();
		await settled(page);
	}
	await expect(page.getByRole("heading", { level: 2, name: "Quick links" })).toBeVisible();
	const cdp = await page.context().newCDPSession(page);
	await cdp.send("HeapProfiler.collectGarbage");
	const heapMb = (await cdp.send("Runtime.getHeapUsage")).usedSize / 1_048_576;
	console.log(`JS heap after full tour: ${heapMb.toFixed(1)} MB`);
	// 10 MB in December 2026 (1.2.5 too), counted after garbage collection: three times that is a leak.
	expect(heapMb).toBeLessThan(30);
});

test("rests while hidden, even with music playing, album colours, the daily releases check and every widget", async ({ page, browser }, info) => {
	test.skip(info.project.name !== "desktop", "Runs once, on the desktop project");
	await seedStorage(page, {
		...BACKGROUND_RELEASES,
		"ss.layout": layout({ ...BACKGROUND_RELEASES["ss.layout"].state, overview: allWidgets(await demoPlaylistId(browser, "Focus Flow")) }),
		"ss.colors": colours({ accentFrom: "album", tint: "album" }),
	});
	const fetched = chunksFetched(page);
	// Time flows as usual until the test runs ten minutes of it at once.
	await page.clock.install();
	await enterDemo(page, "/");
	await expect(page.getByRole("heading", { level: 2, name: "Quick links" })).toBeVisible();
	const player = page.getByRole("region", { name: "Player" });
	await player.getByRole("button", { name: "Play", exact: true }).click();
	await expect(player.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
	// The playing song's colours are on the page (the default green is gone).
	const accent = () => page.evaluate(() => document.documentElement.style.getPropertyValue("--accent").trim());
	await expect.poll(accent).toMatch(/^#[0-9a-f]{6}$/);
	await expect.poll(accent).not.toBe("#7ed957");
	await player.getByRole("slider", { name: "Seek" }).evaluate((seek) => {
		const counts = { ticks: 0, html: [] as string[] };
		(window as unknown as { counts: typeof counts }).counts = counts;
		new MutationObserver((records) => (counts.ticks += records.length)).observe(seek, { attributeFilter: ["aria-valuetext"] });
		// Nothing on <html> changes while nobody sees it: no colours, no attributes.
		new MutationObserver((records) => counts.html.push(...records.map((r) => r.attributeName ?? ""))).observe(document.documentElement, { attributes: true });
	});
	await setVisible(page, false);
	for (let minute = 0; minute < 10; minute++) {
		await page.clock.runFor(60_000);
		await page.waitForTimeout(50);
	}
	// The daily releases check woke two minutes in (and waits for the window to show).
	expect(fetched).toContain("useReleases");
	const counts = await page.evaluate(() => (window as unknown as { counts: { ticks: number; html: string[] } }).counts);
	console.log(`Updates in ten hidden minutes: ${counts.ticks}`);
	// The position moves when a poll brings a new one (every 30 s hidden: about 20 in these ten
	// minutes), not every second for nobody to see: 600, all day long in the tray.
	expect(counts.ticks).toBeLessThan(40);
	expect(counts.html).toEqual([]);
});

test("asks Spotify for nothing but the player while hidden, with the daily releases check due and album colours", async ({ page }, info) => {
	test.skip(info.project.name !== "desktop", "Runs once, on the desktop project");
	const log = await mockSpotify(page, { artistCount: 3, playlistSizes: [5], clocked: true });
	await seedStorage(page, {
		...BACKGROUND_RELEASES,
		"ss.releases-seen": { "user:me": Date.UTC(2026, 0, 1) },
		"ss.colors": colours({ accentFrom: "album" }),
	});
	const fetched = chunksFetched(page);
	await page.clock.install();
	await page.goto("/");
	await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
	log.setPlaying(true);
	// The last of what the Overview asks for as it opens: it reads the playlists kept on this device first.
	await expect.poll(() => log.requests.some((r) => r.path.startsWith("/me/playlists"))).toBe(true);
	await setVisible(page, false);
	const from = log.requests.length;
	// The daily check wakes two minutes after start-up, and waits for the window to show.
	for (let minute = 0; minute < 10; minute++) {
		await page.clock.runFor(60_000);
		await page.waitForTimeout(100);
	}
	expect(fetched).toContain("useReleases");
	const hidden = log.requests.slice(from).map((r) => r.path.replace(/\?.*/, ""));
	console.log(`Requests in ten hidden minutes: ${hidden.length}`);
	expect(log.artistAlbums).toEqual([]);
	// The player's poll (every 30 s hidden) and the history sync (every 10 minutes), nothing else.
	expect(hidden.filter((path) => !/^\/me\/player(\/|$)|^\/me\/player\/recently-played$/.test(path))).toEqual([]);
	expect(hidden.length).toBeLessThanOrEqual(25);
	// Shown again, the check goes ahead.
	await setVisible(page, true);
	await page.clock.runFor(5_000);
	await expect.poll(() => log.artistAlbums.length, { timeout: 15_000 }).toBeGreaterThan(0);
});

test("stays idle with every widget on the Overview: next to no work in 30 quiet seconds", async ({ page, browser, browserName }, info) => {
	test.skip(browserName !== "chromium");
	test.skip(info.project.name !== "desktop", "Runs once, on the desktop project");
	await seedStorage(page, {
		"ss.layout": layout({ overview: allWidgets(await demoPlaylistId(browser, "Focus Flow")) }),
		// No waves: what's measured is the app's own work, not the WebGL backdrop's frames.
		"ss.settings": { state: { motion: "full", albumBackground: "never", ambient: false }, version: 2 },
	});
	await enterDemo(page, "/");
	await expect(page.getByRole("heading", { level: 2, name: "Quick links" })).toBeVisible();
	await page.waitForLoadState("networkidle");
	await settled(page);
	// Let the page finish arriving (covers, the idle preload, entrance animations).
	await page.waitForTimeout(5_000);
	const cdp = await page.context().newCDPSession(page);
	await cdp.send("Performance.enable");
	const taskSeconds = async () => (await cdp.send("Performance.getMetrics")).metrics.find((m) => m.name === "TaskDuration")?.value ?? 0;
	const before = await taskSeconds();
	await page.waitForTimeout(30_000);
	const busy = (await taskSeconds()) - before;
	console.log(`Main-thread work in 30 idle seconds, every widget: ${(busy * 1000).toFixed(0)} ms`);
	// About 0.05 s in December 2026 (the demo player's poll every 5 s and its renders, 1.3.0's
	// default Overview much the same). 0.3 s leaves room for a busy machine; a widget that redraws
	// every second, or an animation that never stops, costs several times that.
	expect(busy).toBeLessThan(0.3);
});

const STARTUP: { name: string; seed?: (playlistId: string) => Record<string, unknown>; heading: RegExp; later: string[] }[] = [
	{ name: "the Overview", heading: ROUTES[0][1], later: [...LATER, "tint"] },
	{
		name: "a playlist as the start page",
		seed: (id) => ({ "ss.layout": layout({ start: { kind: "playlist", id, name: "Focus Flow", account: "demo" } }) }),
		heading: /^Focus Flow$/,
		// The playlist's own View options come with it, and the Overview's code doesn't.
		later: [...LATER.filter((chunk) => chunk !== "ViewOptions" && chunk !== "ChoiceMenu"), "tint", "Overview"],
	},
	{ name: "album colours", seed: () => ({ "ss.colors": colours({ accentFrom: "album" }) }), heading: ROUTES[0][1], later: [...LATER, "tint"] },
	{ name: "a background tint", seed: () => ({ "ss.colors": colours({ tint: "choice", tintColor: "#e64980", tintStrength: 3 }) }), heading: ROUTES[0][1], later: LATER },
	{ name: "the daily releases check", seed: () => BACKGROUND_RELEASES, heading: ROUTES[0][1], later: [...LATER, "tint"] },
];

for (const { name, seed, heading, later } of STARTUP) {
	test(`starts with only the code its first page needs: ${name}`, async ({ page, browser, browserName }, info) => {
		test.skip(browserName !== "chromium");
		test.skip(info.project.name !== "desktop", "Runs once, on the desktop project");
		if (seed) await seedStorage(page, seed(seed.length ? await demoPlaylistId(browser, "Focus Flow") : ""));
		// As someone saving data: nothing is fetched ahead for later, so what loads is what starting takes.
		await page.addInitScript(() => Object.defineProperty(navigator, "connection", { value: { saveData: true } }));
		const scripts: Promise<[string, number]>[] = [];
		page.on("response", (response) => {
			if (response.url().endsWith(".js")) scripts.push(response.body().then((body) => [response.url().replace(/.*\//, ""), gzipSync(body).length]));
		});
		await enterDemo(page, "/");
		await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
		await page.waitForLoadState("networkidle");
		await settled(page);
		const loaded = await Promise.all(scripts);
		const kb = loaded.reduce((sum, [, bytes]) => sum + bytes, 0) / 1024;
		console.log(`JavaScript to open ${name}: ${kb.toFixed(1)} KB gzip in ${loaded.length} files`);
		// About 226 KB in 25 files for the Overview with the full-screen player's code (fetched once the
		// window has loaded), its layout and Overview widgets included; 227 KB with a tint, whose code
		// comes only then. The rest is room for features. Code that only some pages or dialogs need
		// belongs with them, not in start-up; what every page needs comes in one file, not a round trip
		// per sliver of it.
		const files = loaded.map(([file, bytes]) => `${file}: ${(bytes / 1024).toFixed(1)} KB`).join("\n");
		expect(kb, files).toBeLessThan(240);
		expect(loaded.length, files).toBeLessThanOrEqual(30);
		expect(loaded.map(([file]) => chunkOf(`/assets/${file}`)).filter((chunk) => chunk && later.includes(chunk)), files).toEqual([]);
	});
}

test("opens an Overview with every widget, its extra widgets one file more", async ({ page, browser, browserName }, info) => {
	test.skip(browserName !== "chromium");
	test.skip(info.project.name !== "desktop", "Runs once, on the desktop project");
	await seedStorage(page, { "ss.layout": layout({ overview: allWidgets(await demoPlaylistId(browser, "Focus Flow")) }) });
	await page.addInitScript(() => Object.defineProperty(navigator, "connection", { value: { saveData: true } }));
	const scripts: Promise<[string, number]>[] = [];
	page.on("response", (response) => {
		if (response.url().endsWith(".js")) scripts.push(response.body().then((body) => [response.url().replace(/.*\//, ""), gzipSync(body).length]));
	});
	await enterDemo(page, "/");
	await expect(page.getByRole("heading", { level: 2, name: "Quick links" })).toBeVisible();
	await page.waitForLoadState("networkidle");
	await settled(page);
	const loaded = await Promise.all(scripts);
	const kb = loaded.reduce((sum, [, bytes]) => sum + bytes, 0) / 1024;
	const files = loaded.map(([file, bytes]) => `${file}: ${(bytes / 1024).toFixed(1)} KB`).join("\n");
	console.log(`JavaScript to open the Overview with every widget: ${kb.toFixed(1)} KB gzip in ${loaded.length} files\n${files}`);
	// No hard limit (people choose these widgets), but still never customise mode's code.
	expect(loaded.map(([file]) => chunkOf(`/assets/${file}`)).filter((chunk) => chunk === "customiseMode" || chunk === "Releases")).toEqual([]);
});

test("brings the details sheet's code when one opens, not with the pages that list songs", async ({ page }, info) => {
	test.skip(info.project.name !== "desktop", "Runs once, on the desktop project");
	await page.addInitScript(() => Object.defineProperty(navigator, "connection", { value: { saveData: true } }));
	const scripts: string[] = [];
	page.on("response", (response) => {
		if (response.url().endsWith(".js")) scripts.push(response.url().replace(/.*\//, ""));
	});
	const sheet = () => scripts.filter((file) => file.startsWith("EntitySheet-"));
	await enterDemo(page, "/insights");
	await expect(page.getByRole("heading", { level: 1, name: /insights/i })).toBeVisible();
	await settled(page);
	await page.evaluate(() => {
		history.pushState(null, "", "/streams");
		dispatchEvent(new PopStateEvent("popstate"));
	});
	const songs = page.getByRole("region", { name: "Your songs" });
	await expect(songs.locator("[data-row-button]").first()).toBeVisible();
	await settled(page);
	expect(sheet()).toEqual([]);

	await songs.locator("[data-row-button]").first().click();
	await expect(page.getByRole("dialog").getByRole("region", { name: "All-time stats" })).toBeVisible();
	expect(sheet()).toHaveLength(1);
});

test.describe("extreme screen sizes", () => {
	for (const size of [
		{ width: 320, height: 640, label: "320px phone / 400% zoom" },
		{ width: 3840, height: 2160, label: "4K" },
	]) {
		test(`${size.label}: every page fits without horizontal scrolling`, async ({ browser }, info) => {
			test.skip(info.project.name !== "desktop", "Runs once with explicit viewports");
			const context = await browser.newContext({ viewport: { width: size.width, height: size.height } });
			const page = await context.newPage();
			const errors: string[] = [];
			page.on("pageerror", (e) => errors.push(e.message));
			await page.addInitScript(() => localStorage.setItem("ss.demo", "true"));
			for (const [path] of ROUTES) {
				await page.goto(path);
				await page.waitForLoadState("networkidle");
				const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
				expect(overflow, `${path} at ${size.width}px`).toBeLessThanOrEqual(1);
			}
			expect(errors).toEqual([]);
			await context.close();
		});
	}
});
