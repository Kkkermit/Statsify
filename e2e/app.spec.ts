import { expect, test } from "@playwright/test";
import {
	cssVar,
	enterDemo,
	historyFile,
	noSeriousA11y,
	overviewHeading,
	playerBar,
	ROUTES,
	seedDemo,
	settled,
	sidewaysScroll,
	trackErrors,
	visit,
} from "./helpers";

/** The demo end to end. The one spec every screen size runs whole. */

test.describe("first run", () => {
	test("landing page explains the app and offers sign-in or demo", async ({ page, baseURL }) => {
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1, name: /by the numbers/i })).toBeVisible();
		await noSeriousA11y(page, "landing");
		expect(await sidewaysScroll(page)).toBeLessThanOrEqual(1);
		await page.getByRole("button", { name: "Connect Spotify" }).click();
		await expect(page).toHaveURL(/\/setup$/);
		await expect(page.getByRole("heading", { name: "Connect to Spotify" })).toBeVisible();
		await expect(page.getByLabel("Redirect URI")).toHaveText(`${baseURL}/callback`);
		await noSeriousA11y(page, "setup");
		await page.getByLabel("Client ID").fill("not-valid");
		await page.getByRole("button", { name: "Save and sign in" }).click();
		await expect(page.getByText(/doesn't look right/)).toBeVisible();
		await expect(page.getByLabel("Client ID")).toBeFocused();
		await expect(page.getByLabel("Client ID")).toHaveAttribute("aria-invalid", "true");
		await expect(page.getByLabel("Client ID")).toHaveAccessibleDescription(/doesn't look right/);
	});

	test("the landing page's feature cards rise in as they scroll into view, and are there at once with reduced motion", async ({ page }, info) => {
		test.skip(info.project.name !== "desktop", "Runs once, on the desktop project");
		const cards = page.getByRole("region", { name: "Features" }).getByRole("listitem");
		const shown = () => cards.evaluateAll((items) => items.filter((item) => getComputedStyle(item).opacity === "1").length);
		// Low enough that every card starts below the fold.
		await page.setViewportSize({ width: 1366, height: 600 });
		await page.goto("/");
		await expect(cards).toHaveCount(6);
		expect(await shown()).toBe(0);
		for (const card of await cards.all()) await card.scrollIntoViewIfNeeded();
		await expect.poll(shown).toBe(6);

		// The system's setting, then the app's.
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
		await expect(overviewHeading(page)).toBeVisible();
		await expect(playerBar(page)).toBeVisible();
	});
});

test.describe("every page", () => {
	for (const [path, heading] of ROUTES) {
		test(`${path} renders, is accessible and fits the screen`, async ({ page }) => {
			const errors = trackErrors(page);
			await enterDemo(page, path);
			await expect(page.getByRole("heading", { level: 1, name: heading })).toBeAttached();
			await page.waitForLoadState("networkidle");
			await settled(page);
			await noSeriousA11y(page, path);
			expect(await sidewaysScroll(page)).toBeLessThanOrEqual(1);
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
			// On a focused button, Space would press that button.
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
		// Paused, it stays paused.
		await expect(page.getByText("Ready to play on Living Room Speaker")).toBeVisible();
		await expect(page.locator("#main").getByRole("button", { name: "Play", exact: true })).toBeVisible();
		// Choosing the same device again only closes the dialog.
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
		// Of about 800 songs, only the rows on screen are in the page.
		expect(await page.getByRole("row").count()).toBeLessThan(80);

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
		await page.locator('input[type="file"]').setInputFiles(historyFile(3, 2019));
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
		expect(await cssVar(page, "--bg-alpha")).toBe("0.6");
		await noSeriousA11y(page, "settings (light)");
		await page.reload();
		await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
	});

	test("skip link moves focus to the main content", async ({ page, isMobile }) => {
		test.skip(isMobile, "Skip links are a keyboard feature");
		await seedDemo(page);
		await visit(page);
		await page.keyboard.press("Tab");
		const skip = page.getByRole("link", { name: "Skip to content" });
		await expect(skip).toBeFocused();
		await page.keyboard.press("Enter");
		await expect(page).toHaveURL(/#main$/);
	});

	test("another skips to the player, past a long page's every row", async ({ page, isMobile }) => {
		test.skip(isMobile, "Skip links are a keyboard feature");
		await seedDemo(page);
		await visit(page, "/top/tracks");
		const first = playerBar(page).getByRole("link", { name: "Open now playing" });
		await expect(first).toBeVisible();
		await page.keyboard.press("Tab");
		await page.keyboard.press("Tab");
		const skip = page.getByRole("link", { name: "Skip to player" });
		await expect(skip).toBeFocused();
		await expect(skip).toBeInViewport({ ratio: 1 });
		await page.keyboard.press("Enter");
		await expect(first).toBeFocused();
		// It stays there, and Tab goes on through the player.
		await page.waitForTimeout(300);
		await expect(first).toBeFocused();
		await page.keyboard.press("Tab");
		await expect(playerBar(page).getByRole("link").nth(1)).toBeFocused();
		await expect(page).toHaveURL(/\/top\/tracks$/);
	});
});
