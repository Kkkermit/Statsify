import { expect, test, type Page } from "@playwright/test";
import { fakeDesktop } from "./fake-desktop";
import { cssVar, noSeriousA11y, openPage, playerBar, seedColours, seedDemo, trackErrors } from "./helpers";
import { mockSpotify } from "./mock-spotify";
import { empty } from "./respond";

/** The accent (yours or the album's), the background tint and the chart colour. */

/** The default accent as Midnight shows it. */
const OWN_GREEN = "#7ed957";
const BLUE = "#4dabf7";
const TINT_NAMES = ["--bg", "--surface-1", "--surface-2", "--surface-3", "--border", "--border-strong"];

const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const reddish = (hex: string) => {
	const [r, g, b] = rgb(hex);
	return r > g + 60 && r > b + 60;
};

/** A CSS variable as drawn: the theme's own value unless the app sets one. */
const drawnVar = (page: Page, name: string) =>
	page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);

/** A cover of one flat colour. The app reads covers through a canvas, which needs the CORS header. */
function cover(fill: string) {
	return {
		status: 200,
		contentType: "image/svg+xml",
		headers: { "access-control-allow-origin": "*" },
		body: `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="${fill}"/></svg>`,
	};
}

test.describe("your own accent", () => {
	test("presets and your own colour recolour the app, and stay after a restart", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/settings");
		const group = page.getByRole("radiogroup", { name: "Accent colour" });
		await expect(group.getByRole("radio")).toHaveCount(10);
		await group.getByRole("radio", { name: "Blue" }).click();
		await expect.poll(() => drawnVar(page, "--accent")).toBe("#4dabf7");
		await page.keyboard.press("ArrowRight");
		await expect(group.getByRole("radio", { name: "Purple" })).toHaveAttribute("aria-checked", "true");
		await expect(group.getByRole("radio", { name: "Purple" })).toBeFocused();

		await group.getByRole("radio", { name: "Custom colour" }).click();
		await page.getByRole("textbox", { name: "Hex" }).fill("#ff3366");
		await expect.poll(() => drawnVar(page, "--accent")).toBe("#ff3366");
		await expect(page.getByRole("spinbutton", { name: "Red" })).toHaveValue("255");
		await page.getByRole("spinbutton", { name: "Blue" }).fill("0");
		await expect.poll(() => drawnVar(page, "--accent")).toBe("#ff3300");
		const hue = page.getByRole("slider", { name: "Hue" });
		await hue.fill("200");
		await expect.poll(() => drawnVar(page, "--accent")).not.toBe("#ff3300");
		const chosen = await drawnVar(page, "--accent");
		await noSeriousA11y(page, "settings with a custom accent");

		// Read at once: painted with the first frame.
		await page.reload();
		expect(await cssVar(page, "--accent")).toBe(chosen);
		await expect(page.getByRole("radiogroup", { name: "Accent colour" }).getByRole("radio", { name: "Custom colour" })).toHaveAttribute("aria-checked", "true");
	});

	test("on Light, text in a pale accent is darkened so it stays readable", async ({ page }) => {
		await seedDemo(page, { theme: "light", accent: "yellow" });
		await page.goto("/settings");
		await expect.poll(() => drawnVar(page, "--accent-text")).not.toBe("#fcd34d");
		await expect(page.getByText(/Shown a little darker on this theme/)).toBeVisible();
	});
});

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
		await expect(page.locator("html")).toHaveAttribute("data-accent", "lime");

		// The demo's first two songs share an album; the third has another.
		const album = playerBar(page).locator('a[href^="/album/"]');
		const firstAlbum = await album.getAttribute("href");
		await page.waitForTimeout(1_600);
		const next = playerBar(page).getByRole("button", { name: "Next", exact: true });
		await next.click();
		await expect(album).not.toHaveText((await album.textContent()) ?? "");
		expect(await album.getAttribute("href")).toBe(firstAlbum);
		expect(await cssVar(page, "--accent")).toBe(first);
		await next.click();
		await expect(album).not.toHaveAttribute("href", firstAlbum ?? "");
		// After a single skip the colours don't wait for skipping to stop.
		await expect.poll(() => cssVar(page, "--accent"), { timeout: 1_000 }).not.toBe(first);
		expect(await cssVar(page, "--accent")).not.toBe(OWN_GREEN);
		expect(await cssVar(page, "--chart-1")).not.toBe("");
		expect(await cssVar(page, "--accent-text")).not.toBe("");
		await noSeriousA11y(page, "overview with an album accent");
		expect(errors).toEqual([]);
	});

	test("a black-and-white cover keeps your own accent, and nothing playing brings it back after a while", async ({
		page,
	}) => {
		const errors = trackErrors(page);
		// The first song has no cover; the next three have a red, a grey and a red one.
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
				return empty(route);
			},
		);
		await seedColours(page, { accentFrom: "album" });
		await page.goto("/");
		const song = playerBar(page).locator('a[href^="/album/"]');
		await expect(song).toHaveText("Track 1");
		expect(await cssVar(page, "--accent")).toBe(BLUE);

		const next = playerBar(page).getByRole("button", { name: "Next", exact: true });
		await next.click();
		await expect.poll(async () => reddish(await cssVar(page, "--accent"))).toBe(true);
		const red = await cssVar(page, "--accent");

		// Past the time the colours wait for after quick skips.
		await page.waitForTimeout(1_600);
		await next.click();
		await expect(song).toHaveText("Track 27");
		await expect.poll(() => cssVar(page, "--accent"), { timeout: 2_000 }).toBe(BLUE);

		await page.waitForTimeout(1_600);
		await next.click();
		await expect(song).toHaveText("Track 40");
		await expect.poll(() => cssVar(page, "--accent"), { timeout: 2_000 }).toBe(red);

		// The album's colours stay a few seconds: a song may follow.
		nothing = true;
		await expect.poll(() => nothingServed, { timeout: 10_000 }).toBeGreaterThan(0);
		await expect(playerBar(page).getByText("Nothing playing. Pick a track, playlist or album.")).toBeVisible();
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
		await playerBar(page).getByRole("button", { name: "Next", exact: true }).click();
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

		await colours.getByRole("radio", { name: "Blue" }).focus();
		await page.keyboard.press("ArrowRight");
		await expect(colours.getByRole("radio", { name: "Purple" })).toHaveAttribute("aria-checked", "true");
		await expect(colours.getByRole("radio", { name: "Purple" })).toBeFocused();
		await expect.poll(() => cssVar(page, "--surface-1")).not.toBe(blueish);

		const strength = page.getByRole("radiogroup", { name: "Tint strength" });
		await strength.getByRole("radio", { name: "Strong" }).click();
		await expect(strength.getByRole("radio", { name: "Strong" })).toHaveAttribute("aria-checked", "true");
		await noSeriousA11y(page, "settings with a strong tint");

		// Read at once: painted with the first frame.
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

		// Without the app's code, the page is as index.html's script paints it.
		await page.route(/\/assets\/.*\.js$/, (route) => route.abort());
		await page.reload();
		expect(await cssVar(page, "--accent")).toBe(want.accent);
		expect(await cssVar(page, "--surface-1")).toBe(want.surface);
		expect(await cssVar(page, "--bg")).toBe(want.bg);
		const [r, g, b] = rgb(want.bg);
		expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe(`rgb(${r}, ${g}, ${b})`);

		// With it, no frame shows other colours as the app starts.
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
		await expect(playerBar(page).getByRole("button", { name: /^(Play|Pause)$/ })).toBeVisible();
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
		// Visible, as the first, partial day has no plays at some times of day.
		const column = page
			.getByRole("img", { name: /Highest/ })
			.first()
			.locator(".bg-chart")
			.filter({ visible: true })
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
		// See-through, the panels take the tint and the glass is the album backdrop's.
		await expect.poll(() => cssVar(page, "--surface-1")).toMatch(/^#[0-9a-f]{6}$/);
		expect(await cssVar(page, "--bg")).toBe("");
		const before = await cssVar(page, "--accent");
		for (let i = 0; i < 2; i++) {
			await playerBar(page).getByRole("button", { name: "Next", exact: true }).click();
			await page.waitForTimeout(1_600);
		}
		await expect.poll(() => cssVar(page, "--accent")).not.toBe(before);
		// Without a reload, which would start the record of requests over.
		await openPage(page, "Settings");
		await page.getByRole("radiogroup", { name: "Background tint" }).getByRole("radio", { name: "Your colour" }).click();
		await page.getByRole("radiogroup", { name: "Accent from" }).getByRole("radio", { name: "Your colour" }).click();
		await expect.poll(() => cssVar(page, "--accent")).toBe(OWN_GREEN);
		await page.waitForTimeout(600);
		expect(await desktop.materials()).toEqual(["acrylic"]);
		expect(await desktop.unknown()).toEqual([]);
		expect(errors).toEqual([]);
	});
});
