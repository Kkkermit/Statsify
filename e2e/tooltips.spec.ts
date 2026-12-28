import { expect, test, type Page } from "@playwright/test";
import { box, enterDemo, playerBar, seedDemo, settled, THEMES, visit } from "./helpers";
import { contrastOf } from "./pixels";

/** The tooltip on screen, also one hidden from screen readers because it only repeats a control's name. */
const anyTip = (page: Page) => page.getByRole("tooltip", { includeHidden: true });

test("tooltips are themed, follow the pointer and keyboard, and hide on Escape", async ({ page }) => {
	await enterDemo(page);
	const button = page.getByRole("button", { name: "Keyboard shortcuts" });
	await button.hover();
	const tip = anyTip(page);
	await expect(tip).toHaveText(/Keyboard shortcuts/);
	await expect(tip.locator("kbd")).toHaveText(["?"]);
	const style = await tip.evaluate((el) => ({
		radius: getComputedStyle(el).borderRadius,
		position: getComputedStyle(el).position,
	}));
	expect(style.position).toBe("fixed");
	expect(parseFloat(style.radius)).toBeGreaterThan(4);
	await page.keyboard.press("Escape");
	await expect(tip).toHaveCount(0);
	await page.mouse.move(0, 0);
	await button.focus();
	await page.keyboard.press("Shift+Tab");
	await page.keyboard.press("Tab");
	await expect(tip).toBeVisible();
});

test("tooltips say a toggle's state and its shortcut, and advertise single keys only while they work", async ({
	page,
}) => {
	await seedDemo(page);
	await page.goto("/");
	const player = playerBar(page);
	const tip = anyTip(page);
	const shuffle = player.getByRole("button", { name: "Shuffle" });
	await shuffle.hover();
	await expect(tip).toHaveText("Shuffle: offS");
	await expect(tip.locator("kbd")).toHaveText(["S"]);
	await expect(shuffle).toHaveAttribute("aria-keyshortcuts", "S");
	await player.getByRole("button", { name: "Previous" }).hover();
	await expect(tip.locator("kbd")).toHaveText(["Shift", "←"]);
	await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Insights" }).hover();
	await expect(tip).toHaveText("InsightsGthenI");

	await page.goto("/settings");
	await page.getByRole("switch", { name: "Single-key shortcuts" }).click();
	await shuffle.hover();
	await expect(tip).toHaveText("Shuffle: off");
	await expect(tip.locator("kbd")).toHaveCount(0);
	await expect(shuffle).not.toHaveAttribute("aria-keyshortcuts");
	await player.getByRole("button", { name: "Previous" }).hover();
	await expect(tip.locator("kbd")).toHaveText(["Shift", "←"]);
	// A link that shows its label and has no shortcut needs no tip.
	await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Insights" }).hover();
	await page.waitForTimeout(600);
	await expect(tip).toHaveCount(0);
	await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Search" }).hover();
	await expect(tip.locator("kbd")).toHaveText(["Ctrl", "K"]);
});

test("a tooltip that adds to a control's name describes it while it shows", async ({ page }) => {
	await seedDemo(page);
	await page.goto("/");
	const table = page.getByRole("button", { name: "Table" }).first();
	await table.hover();
	const tip = page.getByRole("tooltip");
	await expect(tip).toHaveText("Show as table");
	await expect(table).toHaveAccessibleDescription("Show as table");
	await page.mouse.move(0, 0);
	await expect(tip).toHaveCount(0);
	await expect(table).not.toHaveAttribute("aria-describedby");
});

test("a tooltip stays while the pointer rests on it, and Esc closes it (WCAG 1.4.13)", async ({ page }) => {
	await seedDemo(page);
	await page.goto("/");
	await page.getByRole("button", { name: "Keyboard shortcuts" }).hover();
	// It only repeats the button's name, so screen readers don't hear it.
	const tip = anyTip(page);
	await expect(tip).toBeVisible();
	await expect(tip).toHaveAttribute("aria-hidden", "true");
	const t = await box(tip);
	await page.mouse.move(t.x + t.width / 2, t.y + t.height / 2, { steps: 4 });
	await page.waitForTimeout(500);
	await expect(tip).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(tip).toHaveCount(0);
	// Moving within the button doesn't bring it back.
	const button = (await page.getByRole("button", { name: "Keyboard shortcuts" }).boundingBox())!;
	await page.mouse.move(button.x + button.width / 2, button.y + button.height / 2, { steps: 3 });
	await page.mouse.move(button.x + button.width / 2 + 2, button.y + button.height / 2 + 2, { steps: 3 });
	await page.waitForTimeout(600);
	await expect(tip).toHaveCount(0);
});

test("in a dialog, tips show on top of it, its close button stays round, and a drag out of a field keeps it open", async ({
	page,
}) => {
	// With motion on, the dialog is still popping in as the tip shows.
	await seedDemo(page);
	await page.goto("/library");
	await page.getByRole("button", { name: "New folder" }).first().click();
	const dialog = page.getByRole("dialog", { name: "New folder" });
	const close = dialog.getByRole("button", { name: "Close" });
	await close.hover();
	const tip = anyTip(page);
	await expect(tip).toHaveText("CloseEsc");
	// A modal dialog covers anything drawn outside it.
	await expect
		.poll(() =>
			tip.evaluate((el) => {
				const r = el.getBoundingClientRect();
				return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
			}),
		)
		.toBe(true);
	const [t, c] = [await box(tip), await box(close)];
	expect(t.y + t.height).toBeLessThanOrEqual(c.y);
	expect(t.y + t.height).toBeGreaterThan(c.y - 16);
	expect(c.width).toBe(c.height);

	// Selecting the name by dragging past the dialog's edge ends on the backdrop.
	const field = dialog.getByRole("textbox", { name: "Folder name" });
	await field.fill("Road trip");
	const f = await box(field);
	await page.mouse.move(f.x + f.width - 4, f.y + f.height / 2);
	await page.mouse.down();
	await page.mouse.move(4, f.y + f.height / 2, { steps: 8 });
	await page.mouse.up();
	await expect(dialog).toBeVisible();
	await expect(field).toHaveValue("Road trip");
	await page.mouse.click(4, 4);
	await expect(dialog).toBeHidden();
});

test("every control that shows only an icon has a tooltip, and nothing uses title for one", async ({ page }) => {
	// A tablet's width: the sidebar shows icons only.
	await page.setViewportSize({ width: 820, height: 1000 });
	await seedDemo(page);
	for (const path of ["/", "/top/tracks", "/library", "/now-playing", "/settings"]) {
		await visit(page, path);
		await settled(page);
		const missing = await page.evaluate(() =>
			Array.from(document.querySelectorAll<HTMLElement>("button, a[href], [role=button]"))
				// Covers and pictures say what they are.
				.filter((el) => el.checkVisibility() && !el.innerText.trim() && !el.querySelector("img"))
				.filter((el) => !el.closest("[data-tip]") && !(el as HTMLButtonElement).labels?.length)
				.map((el) => el.getAttribute("aria-label") ?? el.outerHTML.slice(0, 80)),
		);
		expect(missing, path).toEqual([]);
		expect(await page.locator("[title]:not(svg *, iframe)").count(), path).toBe(0);
	}
});

test("tooltips stay readable in every theme, see-through or not", async ({ page }) => {
	const tip = anyTip(page);
	for (const theme of THEMES) {
		for (const transparency of [false, true]) {
			await page.addInitScript(
				(settings) => {
					localStorage.setItem("ss.demo", "true");
					localStorage.setItem("ss.settings", JSON.stringify({ state: settings, version: 2 }));
				},
				{ theme, motion: "reduced", transparency, transparencyLevel: 90 },
			);
			await page.goto("/");
			await playerBar(page).getByRole("button", { name: "Shuffle" }).hover();
			await expect(tip).toBeVisible();
			const colours = await tip.evaluate((el) => ({
				bg: getComputedStyle(el).backgroundColor,
				text: getComputedStyle(el).color,
				state: getComputedStyle(el.querySelector("span span")!).color,
				key: getComputedStyle(el.querySelector("kbd")!).color,
			}));
			// Opaque, so nothing behind it can lower its contrast.
			expect(colours.bg, `${theme} tooltip background`).toMatch(/^rgb\(/);
			for (const part of ["text", "state", "key"] as const)
				expect(
					await contrastOf(page, colours[part], colours.bg),
					`${theme}${transparency ? " see-through" : ""} tooltip ${part}`,
				).toBeGreaterThanOrEqual(4.5);
		}
	}
});

test("on touch screens a tap never leaves a tooltip behind [all sizes]", async ({ page, isMobile }, info) => {
	test.skip(!isMobile && info.project.name !== "tablet", "Needs a touch screen");
	await seedDemo(page);
	await visit(page);
	const play = playerBar(page)
		.getByRole("button", { name: /^(Play|Pause)$/ })
		.first();
	await play.tap();
	await playerBar(page).getByRole("button", { name: "Lyrics" }).first().tap();
	await page.waitForTimeout(800);
	await expect(anyTip(page)).toHaveCount(0);
});
