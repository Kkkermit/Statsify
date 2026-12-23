import { expect, test, type Locator, type Page } from "@playwright/test";
import { seedDemo } from "./helpers";
import { mockSpotify } from "./mock-spotify";

/**
 * Alignment rules the pages share, measured in pixels: what a page paints stays inside its
 * gutters, a heading's link lines up with the heading, sections and rows of a kind are spaced
 * and set alike, tiles in a row start level, and no focus ring is cut off.
 */

const box = async (locator: Locator) => {
	const b = await locator.boundingBox();
	if (!b) throw new Error("not on screen");
	return b;
};

/**
 * Everything the page paints (text, images, icons, fields, boxes with a fill or border) that
 * reaches past the page's gutters, by more than a pixel. Rows that scroll sideways are left
 * out: they bleed to the screen's edge on purpose and hide the rest.
 */
const pastGutters = (page: Page) =>
	page
		.locator("#main > div")
		.first()
		.evaluate((pageEl) => {
			const cs = getComputedStyle(pageEl);
			const r = pageEl.getBoundingClientRect();
			const left = r.left + parseFloat(cs.paddingLeft);
			const right = r.right - parseFloat(cs.paddingRight);
			const scrolls = (el: Element) => ["auto", "scroll", "hidden", "clip"].includes(getComputedStyle(el).overflowX);
			const clipped = (el: Element) => {
				for (let p: Element | null = el; p && p !== pageEl; p = p.parentElement) if (scrolls(p)) return true;
				return false;
			};
			const shown = (el: Element) =>
				el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && !el.closest(".sr-only");
			const out: string[] = [];
			const check = (b: DOMRect, el: Element) => {
				if (b.width && b.height && (b.left < left - 1 || b.right > right + 1))
					out.push(`${el.tagName.toLowerCase()} "${(el.textContent ?? "").trim().slice(0, 40)}"`);
			};
			const walker = document.createTreeWalker(pageEl, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
			for (let n = walker.nextNode(); n; n = walker.nextNode()) {
				const el = n instanceof Element ? n : n.parentElement;
				if (!el || clipped(el) || !shown(el) || ["fixed", "absolute"].includes(getComputedStyle(el).position)) continue;
				if (n instanceof Text) {
					if (!n.textContent?.trim()) continue;
					const range = document.createRange();
					range.selectNodeContents(n);
					for (const b of range.getClientRects()) check(b, el);
					continue;
				}
				const s = getComputedStyle(el);
				const paints =
					s.backgroundColor !== "rgba(0, 0, 0, 0)" ||
					s.backgroundImage !== "none" ||
					parseFloat(s.borderLeftWidth) > 0 ||
					parseFloat(s.borderRightWidth) > 0;
				if (paints || ["IMG", "svg", "CANVAS", "INPUT", "SELECT"].includes(el.tagName))
					check(el.getBoundingClientRect(), el);
			}
			return [...new Set(out)];
		});

test.describe("on a 320 px phone, nothing reaches past the page's gutters", () => {
	test.use({ viewport: { width: 320, height: 720 } });

	const DEMO = [
		"/",
		"/top/tracks",
		"/top/genres",
		"/streams",
		"/recent",
		"/insights",
		"/library",
		"/search?q=the",
		"/now-playing",
		"/lyrics",
		"/import",
		"/settings",
	];
	for (const path of DEMO)
		test(`demo ${path}`, async ({ page }) => {
			await seedDemo(page, { motion: "reduced" });
			await page.goto(path);
			await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
			await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
			await expect.poll(() => pastGutters(page)).toEqual([]);
		});

	// The fake account's fifth names are 400 letters with no space to break at.
	for (const [path, heading] of [
		["/playlist/playlist4", /^A+ Playlist$/],
		["/artist/artist4", /^A+ Artist$/],
		["/library", "Library"],
	] as const)
		test(`signed in, long names: ${path}`, async ({ page }) => {
			await mockSpotify(page, { hostile: true, playlistSizes: [8, 8, 8, 8, 30] });
			await page.goto(path);
			await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
			await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
			await expect.poll(() => pastGutters(page)).toEqual([]);
		});
});

test("on a phone, a See all that wraps under its section's title starts where the title does", async ({ page }) => {
	await page.setViewportSize({ width: 375, height: 720 });
	await seedDemo(page, { motion: "reduced" });
	await page.goto("/");
	const section = page.getByRole("region", { name: "Top tracks this month" });
	const link = section.getByRole("link", { name: "See all" });
	const [title, linkBox] = await Promise.all([box(section.getByRole("heading", { level: 2 })), box(link)]);
	expect(linkBox.y).toBeGreaterThan(title.y + title.height);
	// Its text, not its padding, which only widens the target.
	const text = await link.evaluate((el) => {
		const range = document.createRange();
		range.selectNodeContents(el.firstChild!);
		return range.getBoundingClientRect().left;
	});
	expect(Math.abs(text - title.x)).toBeLessThanOrEqual(1);
});

test("Overview's sections sit the same distance below what comes before them", async ({ page }) => {
	await seedDemo(page, { motion: "reduced" });
	await page.goto("/");
	await expect(page.getByRole("region", { name: "Top tracks this month" }).getByRole("row").first()).toBeVisible();
	const gaps = await page
		.locator("#main > div")
		.first()
		.evaluate((pageEl) =>
			["top-tracks", "top-artists", "clock"].map((id) => {
				const section = document.getElementById(`${id}-heading`)!.closest("section")!;
				let block: Element = section;
				while (block.parentElement !== pageEl) block = block.parentElement!;
				return Math.round(
					section.getBoundingClientRect().top - block.previousElementSibling!.getBoundingClientRect().bottom,
				);
			}),
		);
	expect(new Set(gaps).size).toBe(1);
});
