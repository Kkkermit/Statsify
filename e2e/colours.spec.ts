import { expect, test, type Page } from "@playwright/test";
import { fakeDesktop } from "./fake-desktop";
import { noSeriousA11y, seedDemo, trackErrors } from "./helpers";
import { mockSpotify } from "./mock-spotify";

/**
 * Colours beyond the accent preset (settings/colors.ts): the accent from the playing song's cover,
 * the background tint, a chart colour of its own, and what High contrast ignores. Album colours
 * follow the song at once, keep your own for a black-and-white cover, and come back to your own a
 * while after nothing plays; the start-up cache paints them on the first frame; and none of it
 * touches the desktop window's material.
 */

/** The midnight theme's own accent for the default green: what "your own colours" look like. */
const OWN_GREEN = "#7ed957";
const BLUE = "#4dabf7";
const TINT_NAMES = ["--bg", "--surface-1", "--surface-2", "--surface-3", "--border", "--border-strong"];

const cssVar = (page: Page, name: string) =>
	page.evaluate((n) => document.documentElement.style.getPropertyValue(n).trim(), name);
const player = (page: Page) => page.getByRole("region", { name: "Player" });

/** Seed `ss.colors` once per test (as seedDemo does the settings), so changes made in the app survive reloads. */
async function seedColours(page: Page, colours: Record<string, unknown>) {
	await page.addInitScript((c) => {
		if (sessionStorage.getItem("colours-seeded")) return;
		sessionStorage.setItem("colours-seeded", "1");
		localStorage.setItem("ss.colors", JSON.stringify({ state: c, version: 1 }));
	}, colours);
}

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
/** A colour that is clearly red: red well above green and blue. */
const reddish = (hex: string) => {
	const [r, g, b] = rgb(hex);
	return r > g + 60 && r > b + 60;
};

/** A cover of one flat colour, served with the CORS header Spotify's CDN sends (a canvas can read it). */
function cover(fill: string) {
	return {
		status: 200,
		contentType: "image/svg+xml",
		headers: { "access-control-allow-origin": "*" },
		body: `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="${fill}"/></svg>`,
	};
}

test.describe("album colours", () => {
	test("in the demo, the accent follows the song: a new album changes it at once, and the page stays readable", async ({
		page,
	}) => {
		const errors = trackErrors(page);
		await seedDemo(page);
		await seedColours(page, { accentFrom: "album" });
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		await expect.poll(() => cssVar(page, "--accent")).not.toBe(OWN_GREEN);
		const first = await cssVar(page, "--accent");
		expect(first).toMatch(/^#[0-9a-f]{6}$/);
		// The preset is still yours: only the colours follow the album.
		await expect(page.locator("html")).toHaveAttribute("data-accent", "lime");

		// The demo's first two songs share an album (and so its colours); the third has its own.
		const album = player(page).locator('a[href^="/album/"]');
		const firstAlbum = await album.getAttribute("href");
		await page.waitForTimeout(1_600);
		const next = player(page).getByRole("button", { name: "Next", exact: true });
		await next.click();
		await expect(album).not.toHaveText((await album.textContent()) ?? "");
		expect(await album.getAttribute("href")).toBe(firstAlbum);
		expect(await cssVar(page, "--accent")).toBe(first);
		await next.click();
		await expect(album).not.toHaveAttribute("href", firstAlbum ?? "");
		// At once: no fade, no waiting for skipping to stop after a single skip.
		await expect.poll(() => cssVar(page, "--accent"), { timeout: 1_000 }).not.toBe(first);
		expect(await cssVar(page, "--accent")).not.toBe(OWN_GREEN);
		// Charts and the text shade follow too.
		expect(await cssVar(page, "--chart-1")).not.toBe("");
		expect(await cssVar(page, "--accent-text")).not.toBe("");
		await noSeriousA11y(page, "overview with an album accent");
		expect(errors).toEqual([]);
	});

	test("a black-and-white cover keeps your own accent, and nothing playing brings it back after a while", async ({
		page,
	}) => {
		const errors = trackErrors(page);
		// The first song of the fake list has no cover; the next three have a red, a grey and a red one.
		await mockSpotify(page, { settings: { accent: "blue" } });
		await page.route("https://i.scdn.co/**", (route) => {
			const url = route.request().url();
			if (url.endsWith("/album13-64") || url.endsWith("/album39-64")) return route.fulfill(cover("#d02020"));
			if (url.endsWith("/album26-64")) return route.fulfill(cover("#8a8a8a"));
			return route.fallback();
		});
		let nothing = false;
		let nothingServed = 0;
		await page.route(
			(url) => url.origin === "https://api.spotify.com" && url.pathname === "/v1/me/player",
			(route) => {
				if (!nothing || route.request().method() !== "GET") return route.fallback();
				nothingServed++;
				return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" } });
			},
		);
		await seedColours(page, { accentFrom: "album" });
		await page.goto("/");
		const song = player(page).locator('a[href^="/album/"]');
		await expect(song).toHaveText("Track 1");
		expect(await cssVar(page, "--accent")).toBe(BLUE);

		const next = player(page).getByRole("button", { name: "Next", exact: true });
		await next.click();
		await expect.poll(async () => reddish(await cssVar(page, "--accent"))).toBe(true);
		const red = await cssVar(page, "--accent");

		// Past the settle time for quick skips, the grey cover's song: your own accent, at once.
		await page.waitForTimeout(1_600);
		await next.click();
		await expect(song).toHaveText("Track 27");
		await expect.poll(() => cssVar(page, "--accent"), { timeout: 2_000 }).toBe(BLUE);

		await page.waitForTimeout(1_600);
		await next.click();
		await expect(song).toHaveText("Track 40");
		await expect.poll(() => cssVar(page, "--accent"), { timeout: 2_000 }).toBe(red);

		// Nothing playing: the album's colours stay a few seconds (a song may follow), then your own.
		nothing = true;
		await expect.poll(() => nothingServed, { timeout: 10_000 }).toBeGreaterThan(0);
		await expect(player(page).getByText("Nothing playing. Pick a track, playlist or album.")).toBeVisible();
		await page.waitForTimeout(2_500);
		expect(await cssVar(page, "--accent")).toBe(red);
		await expect.poll(() => cssVar(page, "--accent"), { timeout: 6_000 }).toBe(BLUE);
		expect(errors).toEqual([]);
	});

	test("High contrast keeps its own colours: no album accent, no tint, and Settings says so", async ({ page }) => {
		const errors = trackErrors(page);
		await seedDemo(page, { theme: "contrast" });
		await seedColours(page, { accentFrom: "album", tint: "album", tintStrength: 3 });
		await page.goto("/settings");
		await expect(page.getByText("High contrast keeps its own colours.")).toBeVisible();
		await expect(page.getByText("Not used with High contrast, which keeps your own accent.")).toBeVisible();
		const accent = await cssVar(page, "--accent");
		expect(accent).toMatch(/^#[0-9a-f]{6}$/);
		await player(page).getByRole("button", { name: "Next", exact: true }).click();
		await page.waitForTimeout(1_000);
		expect(await cssVar(page, "--accent")).toBe(accent);
		for (const name of TINT_NAMES) expect(await cssVar(page, name), name).toBe("");
		await noSeriousA11y(page, "settings on High contrast with album colours chosen");
		expect(errors).toEqual([]);
	});
});

test.describe("background tint", () => {
	test("is chosen in Settings, by keyboard too, and tints the background and panels", async ({ page }) => {
		const errors = trackErrors(page);
		await seedDemo(page);
		await page.goto("/settings");
		const tint = page.getByRole("radiogroup", { name: "Background tint" });
		await expect(tint.getByRole("radio", { name: "Off" })).toHaveAttribute("aria-checked", "true");
		await expect(page.getByRole("radiogroup", { name: "Tint strength" })).toHaveCount(0);
		for (const name of TINT_NAMES) expect(await cssVar(page, name), name).toBe("");

		await tint.getByRole("radio", { name: "Your colour" }).click();
		const colours = page.getByRole("radiogroup", { name: "Tint colour" });
		await expect(colours.getByRole("radio", { name: "Blue" })).toHaveAttribute("aria-checked", "true");
		// Mono has no hue to lend.
		await expect(colours.getByRole("radio", { name: "Mono" })).toHaveCount(0);
		await expect.poll(() => cssVar(page, "--surface-1")).toMatch(/^#[0-9a-f]{6}$/);
		const blueish = await cssVar(page, "--surface-1");
		const [r, , b] = rgb(blueish);
		expect(b).toBeGreaterThan(r);

		// Arrow keys move through the colours and pick them.
		await colours.getByRole("radio", { name: "Blue" }).focus();
		await page.keyboard.press("ArrowRight");
		await expect(colours.getByRole("radio", { name: "Purple" })).toHaveAttribute("aria-checked", "true");
		await expect(colours.getByRole("radio", { name: "Purple" })).toBeFocused();
		await expect.poll(() => cssVar(page, "--surface-1")).not.toBe(blueish);

		const strength = page.getByRole("radiogroup", { name: "Tint strength" });
		await strength.getByRole("radio", { name: "Strong" }).click();
		await expect(strength.getByRole("radio", { name: "Strong" })).toHaveAttribute("aria-checked", "true");
		await noSeriousA11y(page, "settings with a strong tint");

		// Kept after a restart, and painted with the very first frame.
		const kept = await cssVar(page, "--surface-1");
		await page.reload();
		expect(await cssVar(page, "--surface-1")).toBe(kept);
		await expect(
			page.getByRole("radiogroup", { name: "Tint colour" }).getByRole("radio", { name: "Purple" }),
		).toHaveAttribute("aria-checked", "true");

		await page.getByRole("radiogroup", { name: "Background tint" }).getByRole("radio", { name: "Off" }).click();
		for (const name of TINT_NAMES) await expect.poll(() => cssVar(page, name), name).toBe("");
		expect(errors).toEqual([]);
	});

	test("a tint whose code can't be downloaded says so, and shows once it can", async ({ page }) => {
		await seedDemo(page);
		const code = /\/assets\/tint-[\w-]+\.js$/;
		await page.route(code, (route) => route.abort());
		await page.goto("/settings");
		const tint = page.getByRole("radiogroup", { name: "Background tint" });
		await tint.getByRole("radio", { name: "Your colour" }).click();
		const toast = page.locator("[data-toast]").filter({ hasText: "Couldn't open the background tint" });
		await expect(toast).toBeVisible();
		expect(await cssVar(page, "--bg")).toBe("");
		await page.unroute(code);
		await toast.getByRole("button", { name: "Try again" }).click();
		await expect.poll(() => cssVar(page, "--bg")).toMatch(/^#[0-9a-f]{6}$/);
	});

	test("album colours and the tint are there on the first frame after a reload", async ({ page }) => {
		await seedDemo(page);
		await seedColours(page, { accentFrom: "album", tint: "album", tintStrength: 3 });
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		await expect.poll(() => cssVar(page, "--accent")).not.toBe(OWN_GREEN);
		await expect.poll(() => cssVar(page, "--surface-1")).toMatch(/^#[0-9a-f]{6}$/);
		const want = {
			accent: await cssVar(page, "--accent"),
			surface: await cssVar(page, "--surface-1"),
			bg: await cssVar(page, "--bg"),
		};
		expect(want.bg).toMatch(/^#[0-9a-f]{6}$/);

		// With none of the app's code, the page is what the start-up script paints: the same colours.
		await page.route(/\/assets\/.*\.js$/, (route) => route.abort());
		await page.reload();
		expect(await cssVar(page, "--accent")).toBe(want.accent);
		expect(await cssVar(page, "--surface-1")).toBe(want.surface);
		expect(await cssVar(page, "--bg")).toBe(want.bg);
		const [r, g, b] = rgb(want.bg);
		expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe(`rgb(${r}, ${g}, ${b})`);

		// And with it, nothing changes as the app starts: never your own green, never untinted.
		await page.unroute(/\/assets\/.*\.js$/);
		await page.addInitScript(() => {
			const seen: [string, string][] = [];
			(window as unknown as { seen: typeof seen }).seen = seen;
			new MutationObserver(() => {
				const s = document.documentElement.style;
				seen.push([s.getPropertyValue("--accent"), s.getPropertyValue("--surface-1")]);
			}).observe(document, { subtree: true, attributes: true, attributeFilter: ["style"] });
		});
		await page.reload();
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		await expect(player(page).getByRole("button", { name: /^(Play|Pause)$/ })).toBeVisible();
		await page.waitForTimeout(1_500);
		const seen = await page.evaluate(() => (window as unknown as { seen: [string, string][] }).seen);
		expect(seen.length).toBeGreaterThan(0);
		expect(new Set(seen.map(([accent]) => accent))).toEqual(new Set([want.accent]));
		expect(new Set(seen.map(([, surface]) => surface))).toEqual(new Set([want.surface]));
	});
});

test.describe("chart colour", () => {
	test("charts and heatmaps take a colour of their own, chosen in Settings", async ({ page }) => {
		const errors = trackErrors(page);
		await seedDemo(page);
		await page.goto("/settings");
		const accent = await cssVar(page, "--accent");
		const chart = page.getByRole("radiogroup", { name: "Chart colour" });
		await chart.getByRole("radio", { name: "Your colour" }).click();
		await page.getByRole("radiogroup", { name: "Your chart colour" }).getByRole("radio", { name: "Red" }).click();
		await expect.poll(async () => reddish(await cssVar(page, "--chart-1"))).toBe(true);
		expect(await cssVar(page, "--accent")).toBe(accent);
		const red = await cssVar(page, "--chart-1");

		await page.goto("/streams");
		await expect(page.getByRole("heading", { level: 1, name: "Streams" })).toBeVisible();
		const column = page
			.getByRole("img", { name: /Highest/ })
			.first()
			.locator(".bg-chart")
			.first();
		await expect(column).toBeVisible();
		const [r, g, b] = rgb(red);
		expect(await column.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(`rgb(${r}, ${g}, ${b})`);
		expect(await cssVar(page, "--heat-5")).not.toBe(await cssVar(page, "--accent"));
		await noSeriousA11y(page, "streams with a chart colour of its own");
		expect(errors).toEqual([]);
	});
});

test.describe("desktop window", () => {
	test("changing colours never asks Windows for the window material again", async ({ page }) => {
		const errors = trackErrors(page);
		const desktop = await fakeDesktop(page);
		await seedDemo(page, { transparency: true, transparencyLevel: 60, desktopEffect: "acrylic" });
		await seedColours(page, { accentFrom: "album", tint: "album" });
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		await expect.poll(() => desktop.materials()).toEqual(["acrylic"]);
		await expect.poll(() => cssVar(page, "--accent")).not.toBe(OWN_GREEN);
		// See-through over the album backdrop: the panels take the tint, the glass stays the backdrop's.
		await expect.poll(() => cssVar(page, "--surface-1")).toMatch(/^#[0-9a-f]{6}$/);
		expect(await cssVar(page, "--bg")).toBe("");
		const before = await cssVar(page, "--accent");
		for (let i = 0; i < 2; i++) {
			await player(page).getByRole("button", { name: "Next", exact: true }).click();
			await page.waitForTimeout(1_600);
		}
		await expect.poll(() => cssVar(page, "--accent")).not.toBe(before);
		// In the app, not a new page: the window (and its record of requests) stays.
		await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Settings" }).click();
		await page.getByRole("radiogroup", { name: "Background tint" }).getByRole("radio", { name: "Your colour" }).click();
		await page.getByRole("radiogroup", { name: "Accent from" }).getByRole("radio", { name: "Your colour" }).click();
		await expect.poll(() => cssVar(page, "--accent")).toBe(OWN_GREEN);
		await page.waitForTimeout(600);
		expect(await desktop.materials()).toEqual(["acrylic"]);
		expect(await desktop.unknown()).toEqual([]);
		expect(errors).toEqual([]);
	});
});
