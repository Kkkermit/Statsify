import { expect, test, type Locator, type Page } from "@playwright/test";
import { box, seedDemo, sidewaysScroll, trackErrors } from "./helpers";

/** Covers that lean toward the pointer (app/components/media/tilt.ts). */

const mainCover = (page: Page) =>
	page
		.locator("#main")
		.getByRole("img", { name: /cover$/ })
		.first();
/** The transform on the part of the cover that leans (the artwork's parent). */
const lean = (cover: Locator) => cover.evaluate((img) => getComputedStyle(img.parentElement!).transform);
const centreX = async (cover: Locator) => {
	const { x, width } = await box(cover);
	return x + width / 2;
};

/** Move the mouse to a point on the cover, in fractions of its size. */
async function pointAt(page: Page, cover: Locator, x: number, y: number) {
	const at = await box(cover);
	await page.mouse.move(at.x + at.width * x, at.y + at.height * y, { steps: 5 });
}

test("the Now Playing cover leans and slides toward the pointer, then settles when it leaves", async ({ page }) => {
	const errors = trackErrors(page);
	await seedDemo(page);
	await page.goto("/now-playing");
	const cover = mainCover(page);
	await expect(cover).toBeVisible();
	expect(await lean(cover)).toBe("none");
	const rest = await centreX(cover);

	await pointAt(page, cover, 0.5, 0.5);
	await pointAt(page, cover, 0.97, 0.5);
	await expect.poll(() => lean(cover)).toMatch(/^matrix3d\(/);
	await expect.poll(() => centreX(cover)).toBeGreaterThan(rest + 2);
	await pointAt(page, cover, 0.03, 0.5);
	await expect.poll(() => centreX(cover)).toBeLessThan(rest - 2);

	await page.mouse.move(2, 400, { steps: 5 });
	await expect.poll(() => lean(cover)).toBe("none");
	expect(Math.abs((await centreX(cover)) - rest)).toBeLessThan(0.5);
	expect(errors).toEqual([]);
});

for (const [name, settings] of [
	["reduced motion", { motion: "reduced" }],
	["performance mode", { performance: true }],
] as const) {
	test(`covers stay still with ${name}`, async ({ page }) => {
		await seedDemo(page, settings);
		await page.goto("/now-playing");
		const cover = mainCover(page);
		await expect(cover).toBeVisible();
		const rest = await centreX(cover);
		await pointAt(page, cover, 0.5, 0.5);
		await pointAt(page, cover, 0.97, 0.1);
		await page.waitForTimeout(400);
		expect(await lean(cover)).toBe("none");
		expect(await centreX(cover)).toBeCloseTo(rest, 1);
		await expect(cover.locator("xpath=../..")).not.toHaveAttribute("data-tilt");
	});
}

test("covers that lean still open what they link to, in cards too", async ({ page }) => {
	await seedDemo(page);
	await page.goto("/");
	const art = page.locator("#main").getByRole("link", { name: "Open now playing" }).locator("img");
	await expect(art).toBeVisible();
	await pointAt(page, art, 0.9, 0.2);
	await expect.poll(() => lean(art)).toMatch(/^matrix3d\(/);
	await page.mouse.down();
	await page.mouse.up();
	await expect(page).toHaveURL(/\/now-playing$/);

	// A card's title link covers the whole card, its leaning cover included.
	await page.goto("/top/artists");
	const link = page.locator("#main [data-card-link]").first();
	await expect(link).toBeVisible();
	const name = (await link.textContent()) ?? "";
	const cardArt = page.locator("#main img").first();
	await pointAt(page, cardArt, 0.75, 0.35);
	await expect.poll(() => lean(cardArt)).toMatch(/^matrix3d\(/);
	await page.mouse.down();
	await page.mouse.up();
	await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
});

test("a leaning cover never makes a narrow window scroll sideways", async ({ page }) => {
	await page.setViewportSize({ width: 340, height: 720 });
	await seedDemo(page);
	await page.goto("/now-playing");
	const cover = mainCover(page);
	await expect(cover).toBeVisible();
	for (const x of [0.02, 0.98]) {
		await pointAt(page, cover, x, 0.5);
		await expect.poll(() => lean(cover)).toMatch(/^matrix3d\(/);
		expect(await sidewaysScroll(page), `pointer at ${x}`).toBeLessThanOrEqual(1);
	}
});
