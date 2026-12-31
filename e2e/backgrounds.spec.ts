import { expect, test, type Page } from "@playwright/test";
import {
	coloursApplied,
	fullScreenPlayer,
	openFullScreenPlayer,
	openPage,
	seedColours,
	seedDemo,
	seedStorage,
	STRONG_TINTS,
	trackErrors,
	visit,
} from "./helpers";
import { mockSpotify } from "./mock-spotify";
import { colourAt, contrastBehind, paintedAlpha } from "./pixels";

/** Text over the album colours, the see-through glass, and performance mode, measured in pixels. */

const backdrop = (page: Page) => page.getByTestId("album-backdrop");

/** The alpha of a computed colour, whichever syntax the browser reports it in. */
async function bodyAlpha(page: Page): Promise<number> {
	const colour = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
	const m = /\/\s*([\d.]+)\s*\)$/.exec(colour) ?? /rgba\([^)]*,\s*([\d.]+)\)$/.exec(colour);
	return m ? Number(m[1]) : colour.startsWith("rgb(") || colour.startsWith("color(") ? 1 : 0;
}

/** What's behind the window: plain white by default, so how much of it shows can be measured. */
async function behindTheWindow(page: Page, colour = "#ffffff"): Promise<void> {
	await page.addInitScript((c) => {
		document.addEventListener("DOMContentLoaded", () => {
			const style = document.createElement("style");
			style.textContent = `html { background: ${c} !important; }`;
			document.head.appendChild(style);
		});
	}, colour);
}

/** Roughly what Windows 11 draws for dark Acrylic. */
const DARK_ACRYLIC = "#2c2c2c";

/** The line above the greeting, straight on the background. */
const date = (page: Page) => page.locator("#main").getByText(/^(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day, /);

/** The page's text over the Always background. The waves start from a random phase, so load it a few times. */
async function expectReadableOverWaves(page: Page, loads: number, ready = async () => {}) {
	for (let load = 0; load < loads; load++) {
		await page.goto("/");
		await expect(backdrop(page).locator("[data-renderer]")).toBeVisible();
		await ready();
		await page.waitForTimeout(600);
		expect(await contrastBehind(page, date(page))).toBeGreaterThanOrEqual(4.5);
		await openPage(page, "Settings");
		const description = page.locator("#main").getByText("Changes apply instantly and are saved on this device.");
		expect(await contrastBehind(page, description)).toBeGreaterThanOrEqual(4.5);
	}
}

/** The Overview's date and the full-screen player's small text, straight on the glass. */
async function expectReadableOnGlass(page: Page) {
	await page.waitForTimeout(800);
	expect(await contrastBehind(page, date(page))).toBeGreaterThanOrEqual(4.5);
	await openFullScreenPlayer(page);
	const dialog = fullScreenPlayer(page);
	await page.waitForTimeout(400);
	expect(await contrastBehind(page, dialog.getByText(/ · \d{4}$/))).toBeGreaterThanOrEqual(4.5);
	expect(await contrastBehind(page, dialog.locator("p.eyebrow"))).toBeGreaterThanOrEqual(4.5);
}

test.describe("text over the album colours", () => {
	for (const theme of ["midnight", "light"] as const) {
		test(`${theme}: page text over the Always background keeps its contrast`, async ({ page }) => {
			await seedDemo(page, { theme, motion: "reduced", albumBackground: "always" });
			await expectReadableOverWaves(page, 3);
		});

		test(`${theme}: the line under the Now Playing cover keeps its contrast over the cover's shadow`, async ({ page }) => {
			await seedDemo(page, { theme, motion: "reduced" });
			await page.goto("/now-playing");
			await expect(page.locator("#main h1")).toBeVisible();
			await page.waitForTimeout(400);
			const status = page.locator("#main section p.eyebrow").first();
			expect(await contrastBehind(page, status)).toBeGreaterThanOrEqual(4.5);
		});

		test(`${theme}: the full-screen player's text keeps its contrast over its waves`, async ({ page }) => {
			await seedDemo(page, { theme, motion: "reduced" });
			await visit(page);
			await page.locator("body").press("f");
			const dialog = page.getByRole("dialog", { name: "Full-screen player" });
			await expect(dialog.locator("[data-renderer]")).toBeVisible();
			await page.waitForTimeout(600);
			expect(await contrastBehind(page, dialog.getByText(/ · \d{4}$/))).toBeGreaterThanOrEqual(4.5);
			const artists = dialog.getByRole("heading", { level: 2 }).locator("xpath=following-sibling::p[1]");
			expect(await contrastBehind(page, artists)).toBeGreaterThanOrEqual(4.5);
			// Large text needs only 3:1.
			await page.keyboard.press("l");
			const lyrics = page.getByRole("dialog", { name: "Full-screen lyrics" });
			const upcoming = lyrics.locator('.lyric-line[data-status="future"]').first();
			await page.mouse.move(300, 300);
			expect(await contrastBehind(page, upcoming)).toBeGreaterThanOrEqual(3);
		});
	}
});

test.describe("with a tint and the album's accent", () => {
	for (const { label, colours, ambient } of STRONG_TINTS) {
		for (const theme of ["midnight", "light"] as const) {
			test(`${theme}, ${label}: text over the Always background keeps its contrast`, async ({ page }) => {
				await seedDemo(page, { theme, motion: "reduced", albumBackground: "always" });
				await seedColours(page, colours);
				await expectReadableOverWaves(page, 2, () => coloursApplied(page));
			});
		}

		test(`${label}: text on the see-through glass keeps its contrast over the window's material`, async ({ page }) => {
			await behindTheWindow(page, DARK_ACRYLIC);
			await seedDemo(page, { transparency: true, transparencyLevel: 50, ambient, motion: "reduced" });
			await seedColours(page, colours);
			await visit(page);
			if (ambient) await expect(backdrop(page)).toHaveAttribute("data-tint", "album");
			await coloursApplied(page);
			await expectReadableOnGlass(page);
		});

		test(`${label}: a see-through window is exactly as see-through as chosen, with and without the album's glass`, async ({
			page,
		}) => {
			const errors = trackErrors(page);
			await seedColours(page, colours);
			await seedDemo(page);
			await page.goto("/");
			for (const [level, ambient] of [
				[40, true],
				[70, false],
			] as const) {
				await page.evaluate(
					(s) => localStorage.setItem("ss.settings", JSON.stringify({ state: s, version: 2 })),
					{ transparency: true, transparencyLevel: level, ambient, motion: "reduced" },
				);
				await page.reload();
				await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
				await coloursApplied(page);
				await page.waitForTimeout(400);
				const expected = 255 * (1 - level / 100);
				for (const where of ["the Overview", "the full-screen player"]) {
					if (where !== "the Overview") {
						await openFullScreenPlayer(page);
						await page.waitForTimeout(400);
					}
					const alpha = await paintedAlpha(page);
					expect(Math.abs(alpha - expected), `${level} %, ${where}: painted alpha ${alpha}`).toBeLessThanOrEqual(1);
				}
				await page.keyboard.press("Escape");
			}
			expect(errors).toEqual([]);
		});
	}
});

test.describe("see-through window", () => {
	test("pages outside the app (landing, set-up) are glass at the chosen transparency, not bare [all sizes]", async ({ page }) => {
		const errors = trackErrors(page);
		await seedStorage(page, {
			"ss.settings": { state: { transparency: true, transparencyLevel: 40 }, version: 2 },
		});
		await page.goto("/");
		await expect(page.getByRole("button", { name: "Explore the demo" })).toBeVisible();
		await expect.poll(() => bodyAlpha(page)).toBeCloseTo(0.6, 2);
		await page.goto("/setup");
		await expect(page.getByRole("heading", { level: 1, name: "Connect to Spotify" })).toBeVisible();
		await expect.poll(() => bodyAlpha(page)).toBeCloseTo(0.6, 2);
		// Inside the app the shell draws the glass.
		await page.goto("/");
		await page.getByRole("button", { name: "Explore the demo" }).click();
		await expect(page.locator("[data-shell]")).toBeAttached();
		await expect.poll(() => bodyAlpha(page)).toBe(0);
		expect(errors).toEqual([]);
	});

	test("text straight on the tinted glass keeps its contrast with the window's material behind it", async ({ page }) => {
		await behindTheWindow(page, DARK_ACRYLIC);
		await seedDemo(page, { transparency: true, transparencyLevel: 50, ambient: true, motion: "reduced" });
		await visit(page);
		await expect(backdrop(page)).toHaveAttribute("data-tint", "album");
		await expectReadableOnGlass(page);
	});

	test("the full-screen player with nothing playing is neutral glass, never the stand-in greens", async ({ page }) => {
		await behindTheWindow(page);
		await mockSpotify(page, { empty: true, settings: { motion: "full", transparency: true, transparencyLevel: 40, ambient: true } });
		await visit(page);
		await page.locator("body").press("f");
		const dialog = page.getByRole("dialog", { name: "Full-screen player" });
		await expect(dialog.getByRole("heading", { name: "Nothing is playing" })).toBeVisible();
		await expect(dialog.locator("[data-renderer]")).toHaveCount(0);
		await expect(backdrop(page)).toHaveAttribute("data-tint", "none");
		await page.waitForTimeout(800);
		// 60 % of Midnight's canvas (#070707) over white.
		const [r, g, b] = await colourAt(page, 24, (page.viewportSize()?.height ?? 768) - 40);
		expect(Math.max(r, g, b) - Math.min(r, g, b), `neutral, not tinted: ${r},${g},${b}`).toBeLessThanOrEqual(3);
		expect(g).toBeGreaterThan(100);
		expect(g).toBeLessThan(112);
	});

	test("the full-screen player without album colours is the plain glass, as see-through as the app", async ({ page }) => {
		await behindTheWindow(page);
		await seedDemo(page, { transparency: true, transparencyLevel: 50, ambient: false });
		await visit(page);
		await page.locator("body").press("f");
		const dialog = page.getByRole("dialog", { name: "Full-screen player" });
		await expect(dialog.getByRole("img", { name: /cover$/ })).toBeVisible();
		await expect(dialog.locator("[data-renderer]")).toHaveCount(0);
		await expect(backdrop(page)).toHaveCount(0);
		await page.waitForTimeout(800);
		// Half of Midnight's canvas over white.
		const [r, g, b] = await colourAt(page, 24, (page.viewportSize()?.height ?? 768) - 40);
		expect(Math.max(r, g, b) - Math.min(r, g, b), `neutral: ${r},${g},${b}`).toBeLessThanOrEqual(3);
		expect(g).toBeGreaterThan(124);
		expect(g).toBeLessThan(137);
	});

	test("the Lyrics page is the same glass as every other page, not a solid slab", async ({ page }) => {
		await seedDemo(page, { transparency: true, transparencyLevel: 60, ambient: false });
		await page.goto("/lyrics");
		await expect(page.locator(".lyric-line").first()).toBeVisible();
		await expect(page.getByTestId("lyrics-backdrop")).toHaveCount(0);
		await expect(page.getByTestId("lyrics-shade")).toHaveCount(0);
		await page.goto("/settings");
		await page.getByRole("switch", { name: "See-through", exact: true }).click();
		await page.goto("/lyrics");
		await expect(page.getByTestId("lyrics-backdrop")).toBeAttached();
		await expect(page.getByTestId("lyrics-shade")).toBeAttached();
	});
});

test.describe("performance mode", () => {
	const eqAnimations = (page: Page) =>
		page.evaluate(() => document.getAnimations().filter((a) => (a as CSSAnimation).animationName === "eq").length);
	const glow = (page: Page) =>
		page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--accent-glow").trim());

	test("turns off glow, the playing bars' animation and blur behind dialogs", async ({ page }) => {
		await seedDemo(page, { performance: true });
		await page.goto("/now-playing");
		await page.locator("#main").getByRole("button", { name: "Play", exact: true }).click();
		await expect(page.locator("#main").getByRole("button", { name: "Pause", exact: true })).toBeVisible();
		await expect(page.locator(".animate-eq").first()).toBeVisible();
		expect(await eqAnimations(page)).toBe(0);
		expect(await glow(page)).toBe("transparent");
		await page.locator("#main").getByRole("button", { name: /This PC/ }).click();
		const dialog = page.locator("dialog[open]");
		await expect(dialog).toBeVisible();
		expect(await dialog.evaluate((el) => getComputedStyle(el, "::backdrop").backdropFilter)).toBe("none");
		await page.keyboard.press("Escape");

		// Without leaving the app, so the demo keeps playing.
		await openPage(page, "Settings");
		await page.getByRole("switch", { name: "Performance mode" }).click();
		await openPage(page, "Now playing");
		await expect(page.locator("#main").getByRole("button", { name: "Pause", exact: true })).toBeVisible();
		await expect.poll(() => eqAnimations(page)).toBeGreaterThan(0);
		expect(await glow(page)).not.toBe("transparent");
	});

	test("see-through panels are frosted glass, until frosted glass or performance mode is turned off", async ({ page }) => {
		await seedDemo(page, { transparency: true, transparencyLevel: 40, blur: true });
		await page.goto("/settings");
		await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
		/** The top bar and a settings panel. */
		const frosted = () =>
			page.evaluate(() =>
				[document.querySelector("#global-search")!.closest(".chrome")!, document.querySelector("#main .card")!].map(
					(el) => getComputedStyle(el).backdropFilter,
				),
			);
		await expect.poll(frosted).toEqual(["blur(22px)", "blur(22px)"]);
		await page.getByRole("switch", { name: "Frosted glass blur" }).click();
		await expect.poll(frosted).toEqual(["none", "none"]);
		await page.getByRole("switch", { name: "Frosted glass blur" }).click();
		await expect.poll(frosted).toEqual(["blur(22px)", "blur(22px)"]);
		await page.getByRole("switch", { name: "Performance mode" }).click();
		await expect.poll(frosted).toEqual(["none", "none"]);
	});
});
