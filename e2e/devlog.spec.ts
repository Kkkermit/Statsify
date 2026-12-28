import { expect, test, type Page } from "@playwright/test";
import { fullScreenPlayer, noSeriousA11y, seedDemo, sidewaysScroll, trackErrors, visit } from "./helpers";
import { mockSpotify } from "./mock-spotify";

/** The right-click menu and the developer log. */

const devlog = (page: Page) => page.getByRole("dialog", { name: "Developer log" });

test("right-click shows the app's menu; text fields and Shift keep the normal one", async ({ page }) => {
	await seedDemo(page);
	await visit(page);
	await page.mouse.click(700, 400, { button: "right" });
	const menu = page.getByRole("menu", { name: "Menu" });
	await expect(menu).toBeVisible();
	for (const item of ["Back", "Forward", "Reload", "Developer log", "Developer tools", "Keyboard shortcuts"])
		await expect(menu.getByRole("menuitem", { name: new RegExp(`^${item}`) })).toBeVisible();
	await expect(menu.getByRole("menuitem").first()).toBeFocused();
	await page.keyboard.press("ArrowUp");
	await expect(menu.getByRole("menuitem", { name: /^Keyboard shortcuts/ })).toBeFocused();
	await page.keyboard.press("Escape");
	await expect(menu).toBeHidden();

	await page.keyboard.down("Shift");
	await page.mouse.click(700, 400, { button: "right" });
	await page.keyboard.up("Shift");
	await expect(menu).toBeHidden();
	await page.locator("#global-search").click({ button: "right" });
	await expect(menu).toBeHidden();

	await page.mouse.click(700, 400, { button: "right" });
	await menu.getByRole("menuitem", { name: /^Keyboard shortcuts/ }).click();
	await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
});

test("the right-click menu lists the shortcuts with the ? key off too, and not where there are none", async ({ page }) => {
	const menu = page.getByRole("menu", { name: "Menu" });
	await visit(page);
	await page.mouse.click(700, 400, { button: "right" });
	await expect(menu.getByRole("menuitem", { name: /^Developer log/ })).toBeVisible();
	await expect(menu.getByRole("menuitem", { name: /^Keyboard shortcuts/ })).toHaveCount(0);

	await seedDemo(page, { singleKeyShortcuts: false });
	await visit(page, "/setup");
	await page.mouse.click(700, 400, { button: "right" });
	await expect(menu.getByRole("menuitem", { name: /^Developer log/ })).toBeVisible();
	await expect(menu.getByRole("menuitem", { name: /^Keyboard shortcuts/ })).toHaveCount(0);

	await visit(page);
	await page.mouse.click(700, 400, { button: "right" });
	await menu.getByRole("menuitem", { name: /^Keyboard shortcuts/ }).click();
	await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
});

test("over the full-screen player, Esc closes the developer log first, then the player", async ({ page }) => {
	await seedDemo(page);
	await visit(page);
	await page.keyboard.press("f");
	const player = fullScreenPlayer(page);
	await expect(player).toBeVisible();
	await page.keyboard.press("Control+Shift+L");
	await expect(devlog(page)).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(devlog(page)).toBeHidden();
	await expect(player).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(player).toBeHidden();
});

test("the developer log shows every API call with endpoint, status and data, and never the token", async ({ page }) => {
	await mockSpotify(page);
	await page.goto("/top/tracks");
	await expect(page.getByRole("table", { name: "Top tracks" })).toBeVisible();
	await page.mouse.click(900, 300, { button: "right" });
	await page.getByRole("menuitem", { name: /^Developer log/ }).click();
	await expect(devlog(page)).toBeVisible();
	await noSeriousA11y(page, "developer log");

	await devlog(page).getByRole("radio", { name: /^Network/ }).click();
	const list = devlog(page).getByRole("list", { name: "Log entries" });
	const topTracks = list.getByText(/GET https:\/\/api\.spotify\.com\/v1\/me\/top\/tracks\?.* → 200/).first();
	await expect(topTracks).toBeVisible();
	await topTracks.click();
	await expect(list.getByText(/"authorization": "•••"/).first()).toBeVisible();
	await expect(list.getByText(/access-0/)).toHaveCount(0);
	await expect(list.getByText(/"name": "Track 1"/).first()).toBeVisible();

	await devlog(page).getByPlaceholder(/Filter/).fill("/me/top/tracks");
	await expect(devlog(page).getByText(/entr(y|ies), newest first/)).toBeVisible();
	const [download] = await Promise.all([
		page.waitForEvent("download"),
		devlog(page).getByRole("button", { name: "Export" }).click(),
	]);
	expect(download.suggestedFilename()).toMatch(/^statsify-log-.*\.json$/);
	const text = Buffer.concat(await (await download.createReadStream()).toArray()).toString("utf8");
	const exported = JSON.parse(text) as { entries: { kind: string; url?: string }[] };
	expect(exported.entries.some((e) => e.kind === "api" && e.url?.includes("/v1/me/top/tracks"))).toBe(true);
	expect(text).not.toContain("access-0");
	expect(text).not.toContain("refresh-0");

	await devlog(page).getByPlaceholder(/Filter/).fill("");
	await devlog(page).getByRole("radio", { name: "Events" }).click();
	await expect(list.getByText("/top/tracks").first()).toBeVisible();
	await devlog(page).getByRole("radio", { name: "System" }).click();
	await expect(devlog(page).getByText("signed-in", { exact: true })).toBeVisible();

	await page.keyboard.press("Control+Shift+L");
	await expect(devlog(page)).toBeHidden();
	await page.keyboard.press("Control+Shift+L");
	await expect(devlog(page)).toBeVisible();
});

test("a server error is a retryable error state, one click from its details [all sizes]", async ({ page }) => {
	const errors = trackErrors(page);
	await mockSpotify(page, { fail: { "/me/top/tracks": 500 } });
	await page.goto("/top/tracks");
	const alert = page.getByRole("alert").filter({ hasText: /spotify had a problem/i });
	await expect(alert).toBeVisible({ timeout: 20_000 });
	await expect(alert.getByRole("button", { name: "Try again" })).toBeVisible();
	await noSeriousA11y(page, "error state");
	await alert.getByRole("button", { name: "Details" }).click();
	await expect(devlog(page)).toBeVisible();
	await expect(devlog(page).getByRole("radio", { name: /^Errors/ })).toHaveAttribute("aria-checked", "true");
	await devlog(page).getByRole("radio", { name: /^Network/ }).click();
	await expect(devlog(page).getByRole("list", { name: "Log entries" }).getByText(/\/v1\/me\/top\/tracks.* → 500/).first()).toBeVisible();
	expect(await sidewaysScroll(page)).toBeLessThanOrEqual(1);
	expect(errors).toEqual([]);
});
