import { expect, test, type Page } from "@playwright/test";
import { box, noSeriousA11y, seedDemo, settled, sidewaysScroll, trackErrors } from "./helpers";
import { mockSpotify } from "./mock-spotify";

/** View options: density and columns on song lists; a grid or a list, small or large, on card pages. */

const viewOptions = (page: Page) => page.getByRole("button", { name: "View options", exact: true });

async function choose(page: Page, item: string) {
	await viewOptions(page).click();
	const menu = page.getByRole("menu", { name: "View options" });
	await menu.getByRole("menuitemradio", { name: item, exact: true }).click();
}

test("a compact 10,000-song playlist keeps about 20 rows in the page, 48 px apart", async ({ page }) => {
	const errors = trackErrors(page);
	await mockSpotify(page, { playlistSizes: [10_000] });
	await page.goto("/playlist/playlist0");
	await expect(page.getByRole("status").filter({ hasText: /^10,000 tracks$/ })).toBeVisible({ timeout: 60_000 });
	await viewOptions(page).click();
	const menu = page.getByRole("menu", { name: "View options" });
	await expect(menu.getByRole("menuitemradio", { name: "Comfortable" })).toHaveAttribute("aria-checked", "true");
	await menu.getByRole("menuitemradio", { name: "Compact" }).click();
	const rows = page.getByRole("row");
	await expect.poll(async () => (await box(rows.nth(1))).y - (await box(rows.nth(0))).y).toBe(48);
	expect(await rows.count()).toBeLessThan(40);
	await page.locator("#main").evaluate((el) => el.scrollBy(0, 48 * 5_000));
	await expect(page.locator('[role="row"][aria-rowindex="5005"]')).toBeVisible();
	expect(await rows.count()).toBeLessThan(40);
	const at = (i: number) => page.locator(`[role="row"][aria-rowindex="${i}"]`).boundingBox();
	expect((await at(5006))!.y - (await at(5005))!.y).toBe(48);

	await viewOptions(page).click();
	await noSeriousA11y(page, "a compact playlist with View options open");
	const added = menu.getByRole("menuitemcheckbox", { name: "Date added" });
	await expect(added).toHaveAttribute("aria-checked", "true");
	await added.click();
	await expect(rows.first().getByRole("cell")).toHaveCount(4);
	expect(errors).toEqual([]);
});

test("card pages as a grid or a list, small or large, kept after a reload [all sizes]", async ({ page }) => {
	const errors = trackErrors(page);
	await seedDemo(page);
	await page.goto("/library");
	const card = page.getByRole("link", { name: "Focus Flow", exact: true });
	await expect(card).toBeVisible();
	const gridWidth = (await box(card)).width;

	await choose(page, "List");
	await expect(card).toBeVisible();
	await expect(page.getByRole("button", { name: "Play Focus Flow" })).toBeAttached();
	await expect(page.getByRole("button", { name: "More for Focus Flow" })).toBeAttached();
	const listBox = await box(card);
	// A row's name has the page's width beside a small cover.
	expect(listBox.width).toBeGreaterThan(gridWidth);
	await choose(page, "Small");
	await settled(page);
	await noSeriousA11y(page, "Library as a small list");
	expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);

	await page.reload();
	await viewOptions(page).click();
	const menu = page.getByRole("menu", { name: "View options" });
	await expect(menu.getByRole("menuitemradio", { name: "List" })).toHaveAttribute("aria-checked", "true");
	await expect(menu.getByRole("menuitemradio", { name: "Small" })).toHaveAttribute("aria-checked", "true");
	await menu.getByRole("menuitemradio", { name: "Grid" }).click();
	await expect.poll(async () => (await box(card)).width).toBeLessThan(gridWidth - 10);
	expect(errors).toEqual([]);
});

test("choices are radio and checkbox items in labelled groups, the keyboard moves through all of them, and a choice is kept", async ({
	page,
}) => {
	await seedDemo(page, { motion: "reduced" });
	await page.goto("/library?tab=liked");
	await expect(page.getByRole("heading", { level: 1, name: "Library" })).toBeVisible();
	const button = viewOptions(page);
	await button.focus();
	await page.keyboard.press("Enter");
	const menu = page.getByRole("menu", { name: "View options" });
	await expect(menu.getByRole("group", { name: "Density" }).getByRole("menuitemradio")).toHaveText([
		"Comfortable",
		"Compact",
	]);
	const columns = menu.getByRole("group", { name: "Columns" }).getByRole("menuitemcheckbox");
	await expect(columns).toHaveText(["Album", "Date added", "Length"]);
	await expect(menu.getByRole("menuitemradio", { name: "Comfortable" })).toHaveAttribute("aria-checked", "true");
	await expect(menu.getByRole("menuitemradio", { name: "Compact" })).toHaveAttribute("aria-checked", "false");
	for (const item of await columns.all()) await expect(item).toHaveAttribute("aria-checked", /^(true|false)$/);
	await expect(menu.getByRole("menuitemradio", { name: "Comfortable" })).toBeFocused();
	await page.keyboard.press("ArrowDown");
	await page.keyboard.press("ArrowDown");
	await expect(menu.getByRole("menuitemcheckbox", { name: "Album" })).toBeFocused();
	await page.keyboard.press("End");
	await expect(menu.getByRole("menuitemcheckbox", { name: "Length" })).toBeFocused();
	await page.keyboard.press("Home");
	await page.keyboard.press("ArrowDown");
	await page.keyboard.press(" ");
	await expect(menu).toBeHidden();
	await expect(button).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(menu.getByRole("menuitemradio", { name: "Compact" })).toHaveAttribute("aria-checked", "true");
	await expect(menu.getByRole("menuitemradio", { name: "Comfortable" })).toHaveAttribute("aria-checked", "false");
	await page.keyboard.press("Escape");
	await expect(button).toBeFocused();
});
