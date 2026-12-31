import { expect, test, type Locator, type Page } from "@playwright/test";
import { box, openPage, seedDemo, settled, THEMES, visit } from "./helpers";

/** Controls and tables that several pages share: they look and answer alike wherever they stand. */

/** Other settings for the next page load: `seedDemo` counts once. */
const saveSettings = (page: Page, settings: Record<string, unknown>) =>
	page.evaluate((state) => localStorage.setItem("ss.settings", JSON.stringify({ state, version: 2 })), settings);

const height = async (locator: Locator) => (await box(locator)).height;

test("controls that stand side by side are equally tall", async ({ page }) => {
	await seedDemo(page);
	await visit(page, "/library");
	const main = page.getByRole("main");
	const tabs = main.getByRole("radiogroup", { name: "Library section" });
	const viewOptions = main.getByRole("button", { name: "View options" });
	expect(await height(viewOptions)).toBeCloseTo(await height(tabs), 0);

	await page.getByRole("link", { name: "Focus Flow", exact: true }).click();
	const filter = main.getByRole("searchbox", { name: "Search this playlist" }).locator("..");
	await expect(filter).toBeVisible();
	const wanted = await height(filter);
	for (const control of [main.getByLabel("Sort by"), main.getByRole("button", { name: "Sort descending" }), viewOptions])
		expect(await height(control)).toBeCloseTo(wanted, 0);

	await openPage(page, "New releases");
	const kinds = await height(main.getByRole("radiogroup").first());
	for (const control of [main.getByLabel("Period"), main.getByRole("button", { name: /^Check/ }), viewOptions])
		expect(await height(control)).toBeCloseTo(kinds, 0);
});

test("on a tablet, a page's actions stay side by side when its description is long", async ({ page }) => {
	await page.setViewportSize({ width: 820, height: 1180 });
	await seedDemo(page);
	await visit(page, "/releases");
	const main = page.getByRole("main");
	const check = main.getByRole("button", { name: /^Check/ });
	const options = await main.getByRole("button", { name: "View options" }).elementHandle();
	// Both in one go: the page is still rising into place.
	const apart = await check.evaluate((a, b) => {
		const [first, second] = [a.getBoundingClientRect(), b!.getBoundingClientRect()];
		return { down: Math.abs(second.y - first.y), gap: second.x - first.right };
	}, options);
	expect(apart.down).toBeLessThan(1);
	expect(apart.gap).toBeGreaterThan(0);
});

test("stat tiles in a row keep the same room under their figure, whether or not it leads somewhere", async ({ page }) => {
	await seedDemo(page);
	await visit(page, "/");
	const lead = page.getByRole("region", { name: "Key stats" }).getByRole("button").first();
	await expect(lead).toBeVisible();
	// The figure's line is as tall as its words: no strip under a button that a plain figure doesn't have.
	expect(await lead.evaluate((b) => b.parentElement!.getBoundingClientRect().height - b.getBoundingClientRect().height)).toBeLessThan(1);
});

test("a list's filter is cleared with its own button, which leaves the cursor in the field", async ({ page }) => {
	await seedDemo(page);
	await visit(page, "/library");
	const field = page.getByRole("searchbox", { name: "Filter playlists" });
	const clear = page.getByRole("main").getByRole("button", { name: "Clear filter" });
	await expect(clear).toHaveCount(0);
	await field.fill("zzzz");
	const target = await box(clear);
	expect(Math.min(target.width, target.height)).toBeGreaterThanOrEqual(24);
	await clear.click();
	await expect(field).toHaveValue("");
	await expect(field).toBeFocused();
	await expect(clear).toHaveCount(0);
});

test("a text field in use stands out: with the pointer over it, in High contrast and in Windows contrast themes", async ({ page }) => {
	const fields = [page.getByRole("textbox", { name: "Search Spotify and your library" }), page.getByRole("searchbox", { name: "Filter playlists" })];
	/** How the field's box, its label, shows that it is in use. */
	const shown = (field: Locator) =>
		field.evaluate((el) => {
			const box = getComputedStyle(el.closest("label")!);
			return { border: box.borderTopColor === getComputedStyle(el).color, ring: box.outlineStyle === "none" ? 0 : parseFloat(box.outlineWidth) };
		});
	await seedDemo(page, { motion: "reduced" });
	await visit(page, "/library");
	for (const field of fields) {
		await field.click();
		await expect.poll(() => shown(field)).toEqual({ border: true, ring: 0 });
	}
	await page.emulateMedia({ forcedColors: "active" });
	for (const field of fields) {
		await field.click();
		await expect.poll(async () => (await shown(field)).ring).toBeGreaterThanOrEqual(2);
	}
	await page.emulateMedia({ forcedColors: "none" });
	await saveSettings(page, { theme: "contrast" });
	await visit(page, "/library");
	for (const field of fields) {
		await expect.poll(async () => (await shown(field)).ring).toBe(0);
		await field.click();
		await expect.poll(async () => (await shown(field)).ring).toBeGreaterThanOrEqual(2);
	}
});

test("on a phone, a search field's hint that doesn't fit ends in an ellipsis", async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 568 });
	await seedDemo(page);
	await visit(page);
	const field = page.getByRole("textbox", { name: "Search Spotify and your library" });
	await expect(field).toHaveCSS("text-overflow", "ellipsis");
});

test("a segmented control's pill sits on the chosen option, and moves with it [all sizes]", async ({ page }) => {
	await seedDemo(page, { motion: "reduced" });
	await visit(page, "/streams");
	const group = page.getByRole("radiogroup", { name: "Time range" });
	const off = () =>
		group.evaluate((el) => {
			// Without anchor positioning the option draws its own.
			if (!CSS.supports("anchor-scope: --chosen")) return 0;
			const pill = getComputedStyle(el, "::before");
			if (pill.content === "none") return Infinity;
			const option = el.querySelector<HTMLElement>("[aria-checked='true']")!;
			return Math.max(Math.abs(parseFloat(pill.left) - option.offsetLeft), Math.abs(parseFloat(pill.width) - option.offsetWidth));
		});
	expect(await off()).toBeLessThan(1);
	for (const name of ["6 months", "24 hours"]) {
		await group.getByRole("radio", { name }).click();
		await expect.poll(off).toBeLessThan(1);
	}
	await group.getByRole("radio", { name: "24 hours" }).press("ArrowRight");
	await expect(group.getByRole("radio", { name: "1 week" })).toBeFocused();
	await expect.poll(off).toBeLessThan(1);
});

test("a row's chosen option stays in view when the screen is turned", async ({ page }) => {
	await seedDemo(page);
	await page.setViewportSize({ width: 820, height: 600 });
	await visit(page, "/top/genres?range=all_time");
	const main = page.getByRole("main");
	const kinds = main.getByRole("navigation", { name: "Chart type" });
	const chosen = [kinds.getByRole("link", { name: "Genres" }), main.getByRole("radio", { name: /^All time/, checked: true })];
	for (const option of chosen) await expect(option).toBeInViewport({ ratio: 0.99 });
	await page.setViewportSize({ width: 360, height: 740 });
	for (const option of chosen) await expect(option).toBeInViewport({ ratio: 0.99 });
});

test("Windows contrast themes keep the chosen option marked", async ({ page }) => {
	await page.emulateMedia({ forcedColors: "active" });
	await seedDemo(page);
	await visit(page, "/streams");
	const group = page.getByRole("radiogroup", { name: "Time range" });
	const fill = (name: string) => group.getByRole("radio", { name }).evaluate((el) => getComputedStyle(el).backgroundColor);
	await expect(group.getByRole("radio", { name: "1 week" })).toBeChecked();
	expect(await fill("1 week")).not.toBe(await fill("1 month"));
});

test("a control that is off doesn't light up under the pointer", async ({ page }) => {
	await seedDemo(page);
	await visit(page, "/settings");
	const frosted = page.getByRole("switch", { name: "Frosted glass blur" });
	await expect(frosted).toBeDisabled();
	const look = () => frosted.evaluate((el) => [getComputedStyle(el).backgroundColor, getComputedStyle(el).borderColor].join());
	const before = await look();
	await frosted.hover({ force: true });
	await page.waitForTimeout(300);
	expect(await look()).toBe(before);

	const reduced = page.getByRole("switch", { name: "See-through", exact: true });
	const off = await reduced.evaluate((el) => getComputedStyle(el).borderColor);
	await reduced.hover();
	await expect.poll(() => reduced.evaluate((el) => getComputedStyle(el).borderColor)).not.toBe(off);
});

/** A colour as [r, g, b], as the browser paints it on `under`. */
const contrast = (page: Page, over: string, under: string) =>
	page.evaluate(
		([a, b]) => {
			const canvas = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true })!;
			const luminance = (...layers: string[]) => {
				canvas.clearRect(0, 0, 1, 1);
				for (const layer of layers) {
					canvas.fillStyle = layer;
					canvas.fillRect(0, 0, 1, 1);
				}
				const [r, g, bl] = [...canvas.getImageData(0, 0, 1, 1).data].map((v) => {
					const c = v / 255;
					return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
				});
				return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
			};
			const [x, y] = [luminance(b, a), luminance(b)].sort((p, q) => q - p);
			return (x + 0.05) / (y + 0.05);
		},
		[over, under],
	);

test("scrollbars and sliders can be seen and grabbed in every theme", async ({ page }) => {
	await seedDemo(page);
	await visit(page, "/settings");
	for (const slider of await page.getByRole("slider").all()) expect((await box(slider)).height).toBeGreaterThanOrEqual(24);
	for (const theme of THEMES) {
		await saveSettings(page, { theme });
		await visit(page, "/settings");
		const { thumb, page: canvas } = await page.evaluate(() => ({
			thumb: getComputedStyle(document.querySelector("#main")!).scrollbarColor.match(/^(rgba?\([^)]*\)|#\w+|color\([^)]*\))/)?.[0] ?? "",
			page: getComputedStyle(document.documentElement).getPropertyValue("--bg").trim(),
		}));
		expect(await contrast(page, thumb, canvas), `${theme}: scrollbar`).toBeGreaterThanOrEqual(3);
	}
});

test("a long table's header stays in view, and never over the row that has focus", async ({ page }) => {
	await page.setViewportSize({ width: 1366, height: 700 });
	await seedDemo(page, { motion: "reduced" });
	await visit(page, "/recent?view=log");
	await settled(page);
	const main = page.locator("#main");
	const header = page.getByRole("columnheader", { name: "Song" });
	const top = (await box(main)).y;
	await main.evaluate((m) => m.scrollTo(0, 1500));
	await expect.poll(async () => Math.round((await box(header)).y - top)).toBe(0);
	// Back up with the keyboard: each row reached is whole, below the header.
	const songs = page.getByRole("table").getByRole("button");
	await songs.nth(30).focus();
	for (let i = 0; i < 14; i++) {
		await page.keyboard.press("Shift+Tab");
		const { y } = await box(page.locator(":focus"));
		const under = await box(header);
		expect(y).toBeGreaterThanOrEqual(under.y + under.height);
	}

	// Its rows would show through a see-through header, so there it scrolls away with them.
	await saveSettings(page, { motion: "reduced", transparency: true, transparencyLevel: 60 });
	await visit(page, "/recent?view=log");
	await settled(page);
	await main.evaluate((m) => m.scrollTo(0, 1500));
	await expect(header).not.toBeInViewport();
});

test("Close stays in the corner of a dialog that scrolls [all sizes]", async ({ page }) => {
	await page.setViewportSize({ width: page.viewportSize()!.width, height: 620 });
	await seedDemo(page, { motion: "reduced" });
	await visit(page, "/streams");
	await settled(page);
	await page.getByRole("region", { name: "Your songs" }).locator("[data-row-button]").first().click();
	const dialog = page.getByRole("dialog");
	await expect(dialog.getByRole("heading", { name: "Recent plays" })).toBeAttached();
	await dialog.evaluate((d) => d.scrollTo(0, d.scrollHeight));
	const close = dialog.getByRole("button", { name: "Close" });
	await expect(close).toBeInViewport({ ratio: 1 });
	// It lies over nothing else that can be pressed, and is itself on top.
	await close.click();
	await expect(dialog).toBeHidden();
});

test("a chart's table scrolls from the keyboard", async ({ page }) => {
	await seedDemo(page);
	await visit(page, "/insights");
	await settled(page);
	const chart = page.getByRole("region", { name: "Listening over time", exact: true });
	await chart.getByRole("button", { name: "Table" }).click();
	await page.keyboard.press("Tab");
	const table = page.getByRole("region", { name: "Listening over time, as a table" });
	await expect(table).toBeFocused();
	await page.keyboard.press("End");
	await expect.poll(() => table.evaluate((t) => t.scrollTop)).toBeGreaterThan(100);
});

test("with reduced motion, nothing fades or slides: neither the dimming behind a dialog nor a segmented control's pill", async ({ page }) => {
	await seedDemo(page, { motion: "reduced" });
	await visit(page, "/streams");
	const pill = await page.locator("#main [role='radiogroup']").first().evaluate((el) => {
		const { content, transitionDuration } = getComputedStyle(el, "::before");
		return { drawn: content !== "none", slides: transitionDuration.split(", ").some((d) => d !== "0s") };
	});
	expect(pill).toEqual({ drawn: true, slides: false });
	await page.keyboard.press("?");
	const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
	await expect(dialog).toBeVisible();
	expect(await dialog.evaluate((el) => parseFloat(getComputedStyle(el, "::backdrop").animationDuration))).toBeLessThan(0.01);
});

test("a chosen option can still be read while the page's text is selected", async ({ page }) => {
	await seedDemo(page);
	for (const [path, name] of [["/streams", "1 week"], ["/top/tracks", "Tracks"]]) {
		await visit(page, path);
		const chosen = page.getByRole("main").getByText(name, { exact: true });
		await expect(chosen).toBeVisible();
		await page.keyboard.press("Control+a");
		// The pill behind the words has the colour of the page's text.
		const [words, pill] = await chosen.evaluate((el) => [getComputedStyle(el, "::selection").color, getComputedStyle(document.body).color]);
		expect(words, path).not.toBe(pill);
	}
});
