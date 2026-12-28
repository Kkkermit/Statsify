import { expect, test, type Page } from "@playwright/test";
import {
	announced,
	box,
	cssVar,
	customiseBar,
	EVERY_WIDGET,
	lastWidget,
	playerBar,
	recordAnnouncements,
	seedColours,
	seedDemo,
	seedLayout,
	startCustomising,
	widgetNames,
} from "./helpers";

/** Moving things and customise mode from the keyboard, by touch and for screen readers. */

/** Whether the focused control can be seen: inside `<main>`, and not under the customise bar (WCAG 2.4.11). */
const focusInSight = (page: Page) =>
	page.evaluate(() => {
		const el = document.activeElement;
		if (!el || el === document.body) return "nothing focused";
		const r = el.getBoundingClientRect();
		const main = document.getElementById("main")!.getBoundingClientRect();
		const bar = document.querySelector("[data-customise-bar]")?.getBoundingClientRect();
		// In a short window the bar scrolls with the page, and covers nothing.
		const stuck = bar && getComputedStyle(document.querySelector("[data-customise-bar]")!).position === "sticky";
		const top = stuck && bar.top <= main.top + 16 ? Math.max(main.top, bar.bottom) : main.top;
		return r.top >= top - 1 && r.bottom <= main.bottom + 1
			? "in sight"
			: `out of sight (${Math.round(r.top)}..${Math.round(r.bottom)}, window ${Math.round(top)}..${Math.round(main.bottom)})`;
	});

test("a moved widget's menu button stays in sight, clear of the customise bar, and its tooltip moves with it", async ({
	page,
}) => {
	await seedDemo(page, { motion: "reduced" });
	await seedLayout(page, { overview: EVERY_WIDGET });
	await recordAnnouncements(page);
	await page.goto("/");
	await expect(lastWidget(page)).toBeVisible();
	await startCustomising(page);
	const options = page.getByRole("button", { name: "Options for Now playing" });
	await options.focus();
	for (let i = 2; i <= 8; i++) {
		await page.keyboard.press("Alt+ArrowDown");
		await expect
			.poll(() => announced(page).then((s) => s.at(-1)))
			.toBe(`Moved Now playing to position ${i} of ${EVERY_WIDGET.length}`);
		await expect(options).toBeFocused();
		await expect.poll(() => focusInSight(page)).toBe("in sight");
	}
	for (let i = 0; i < 3; i++) {
		await page.keyboard.press("Alt+ArrowUp");
		await expect(options).toBeFocused();
		await expect.poll(() => focusInSight(page)).toBe("in sight");
	}
	for (const move of ["Move to bottom", "Move to top"]) {
		await options.click();
		await page.getByRole("menuitem", { name: move }).click();
		await expect(options).toBeFocused();
		await expect.poll(() => focusInSight(page)).toBe("in sight");
	}
	await expect
		.poll(() => announced(page).then((s) => s.slice(-2)))
		.toEqual([14, 1].map((at) => `Moved Now playing to position ${at} of 14`));

	// In Settings, a row's tooltip moves with it.
	await page.goto("/settings");
	const streams = page.getByRole("list", { name: "Stats pages" }).getByRole("button", { name: "Options for Streams" });
	await streams.focus();
	await page.keyboard.press("Shift+Tab");
	await page.keyboard.press("Tab");
	const tip = page.getByRole("tooltip", { includeHidden: true });
	await expect(tip).toContainText("Options for Streams");
	await page.keyboard.press("Alt+ArrowUp");
	await expect(streams).toBeFocused();
	await expect
		.poll(async () => {
			const [t, b] = [await tip.boundingBox(), await streams.boundingBox()];
			// Above or below the button, pointing at it.
			const middle = b ? b.x + b.width / 2 : 0;
			return t && b
				? (t.y + t.height <= b.y || t.y >= b.y + b.height) && t.x < middle && t.x + t.width > middle
				: false;
		})
		.toBe(true);
});

test("in customise mode Tab reaches every widget's menu in the order on screen, never a preview, never under the bar", async ({
	page,
}) => {
	await seedDemo(page, { motion: "reduced" });
	await seedLayout(page, { overview: EVERY_WIDGET });
	await page.goto("/");
	await expect(lastWidget(page)).toBeVisible();
	await startCustomising(page);
	// The page's order is the order seen: top to bottom, then left to right (WCAG 2.4.3).
	const frames = page.getByRole("list", { name: "Overview widgets" }).locator(":scope > li");
	const boxes = await frames.evaluateAll((lis) =>
		lis.map((li) => {
			const r = li.getBoundingClientRect();
			return { top: Math.round(r.top), left: Math.round(r.left) };
		}),
	);
	const reading = [...boxes].sort((a, b) => a.top - b.top || a.left - b.left);
	expect(boxes).toEqual(reading);
	expect(new Set(boxes.map((b) => b.left)).size).toBe(2);

	const reached: string[] = [];
	for (let i = 0; i < 30 && reached.length < EVERY_WIDGET.length; i++) {
		await page.keyboard.press("Tab");
		const now = await page.evaluate(() => {
			const el = document.activeElement!;
			return { name: el.getAttribute("aria-label") ?? "", inert: Boolean(el.closest("[inert]")) };
		});
		expect(now.inert, `${now.name} is inside a preview`).toBe(false);
		await expect.poll(() => focusInSight(page), now.name).toBe("in sight");
		if (now.name.startsWith("Options for ")) reached.push(now.name.slice("Options for ".length));
	}
	expect(reached).toEqual(await frames.locator("[data-drag-handle] > span").allTextContents());
	for (let i = 1; i < reached.length; i++) {
		await page.keyboard.press("Shift+Tab");
		await expect.poll(() => focusInSight(page)).toBe("in sight");
	}
	await expect(page.getByRole("button", { name: `Options for ${reached[0]}` })).toBeFocused();
});

test("Esc puts a dragged row back and says so, and every row has its moves in a menu and a hint", async ({ page }) => {
	await seedDemo(page, { motion: "reduced" });
	await recordAnnouncements(page);
	await page.goto("/settings");
	const stats = page.getByRole("list", { name: "Stats pages" });
	const rows = stats.locator(":scope > li");
	const order = ["Overview", "Top charts", "Streams", "Recently played", "Insights"];
	await expect(rows).toHaveText(order);
	for (const name of order) {
		const menu = stats.getByRole("button", { name: `Options for ${name}` });
		await expect(menu).toHaveAccessibleDescription(
			"Drag to reorder, use the options menu, or press Alt with the up or down arrow.",
		);
		await expect(menu).toHaveAttribute("aria-keyshortcuts", "Alt+ArrowUp Alt+ArrowDown");
	}
	await stats.getByRole("button", { name: "Options for Streams" }).click();
	await expect(page.getByRole("menu").getByRole("menuitem")).toHaveText([
		"Move up",
		"Move down",
		"Move to top",
		"Move to bottom",
	]);
	await page.keyboard.press("Escape");

	const from = await box(rows.nth(2));
	const to = await box(rows.nth(0));
	await page.mouse.move(from.x + 30, from.y + from.height / 2);
	await page.mouse.down();
	await page.mouse.move(to.x + 30, to.y + 4, { steps: 10 });
	await expect(rows).toHaveText(["Streams", "Overview", "Top charts", "Recently played", "Insights"]);
	await page.keyboard.press("Escape");
	await page.mouse.up();
	await expect(rows).toHaveText(order);
	await expect.poll(() => announced(page).then((s) => s.at(-1))).toBe("Move cancelled. Streams is back at position 3");
	await expect(page).toHaveURL(/\/settings$/);
	await expect(page.getByRole("button", { name: "Reset sidebar" })).toHaveCount(0);
});

test("on a touch screen nothing drags: a swipe over a widget's header or a Settings row scrolls instead [all sizes]", async ({
	page,
	context,
}, info) => {
	test.skip(info.project.name !== "tablet", "A touch screen with room for the sidebar editor");
	await seedDemo(page, { motion: "reduced" });
	await recordAnnouncements(page);
	await page.goto("/");
	await startCustomising(page);
	const cdp = await context.newCDPSession(page);
	const swipe = async (x: number, y: number) => {
		await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
		for (let i = 1; i <= 10; i++)
			await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y + i * 30 }] });
		await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
	};
	const before = await widgetNames(page);
	const header = page.locator("[data-drag-handle]").filter({ hasText: "Key stats" });
	const h = await box(header);
	await swipe(h.x + 40, h.y + h.height / 2);
	await page.waitForTimeout(300);
	expect(await widgetNames(page)).toEqual(before);

	await page.goto("/settings#layout");
	const rows = page.getByRole("list", { name: "Stats pages" }).locator(":scope > li");
	await expect(rows.first()).toBeInViewport();
	const was = await rows.allTextContents();
	const r = await box(rows.nth(1));
	await swipe(r.x + 40, r.y + r.height / 2);
	await page.waitForTimeout(300);
	expect(await rows.allTextContents()).toEqual(was);
	// No drag began, not even one cancelled as the page scrolled.
	expect((await announced(page)).filter((t) => /^Move/.test(t))).toEqual([]);
});

test("with reduced motion nothing animates as items move, and album colours change at once", async ({ page }) => {
	await seedDemo(page, { motion: "reduced" });
	await seedColours(page, { accentFrom: "album", tint: "album" });
	await page.goto("/");
	await startCustomising(page);
	// Every animation or transition from here on, except spinners and shimmer, which loop.
	await page.evaluate(() => {
		const seen: string[] = [];
		(window as unknown as { seen: string[] }).seen = seen;
		const watch = () => {
			for (const a of document.getAnimations())
				if (a.playState === "running" && a.effect?.getTiming().iterations !== Infinity) {
					const target = (a.effect as KeyframeEffect | null)?.target as Element | null;
					const what =
						a instanceof CSSTransition ? a.transitionProperty : a instanceof CSSAnimation ? a.animationName : "script";
					seen.push(`${what} on ${target?.tagName.toLowerCase()}.${String(target?.className).slice(0, 40)}`);
				}
			requestAnimationFrame(watch);
		};
		watch();
	});
	const seen = () => page.evaluate(() => [...new Set((window as unknown as { seen: string[] }).seen)]);
	await page.getByRole("button", { name: "Options for Top artists" }).focus();
	await page.keyboard.press("Alt+ArrowUp");
	await page.getByRole("button", { name: "Options for Now playing" }).click();
	await page.getByRole("menuitem", { name: "Move to bottom" }).click();
	const header = page.locator("[data-drag-handle]").filter({ hasText: "Listening clock" });
	const h = await box(header);
	await page.mouse.move(h.x + 40, h.y + h.height / 2);
	await page.mouse.down();
	await page.mouse.move(h.x + 40, h.y - 250, { steps: 8 });
	await page.mouse.up();
	await customiseBar(page).getByRole("button", { name: "Done" }).click();
	const accent = () => cssVar(page, "--accent");
	await expect.poll(accent).toMatch(/^#[0-9a-f]{6}$/);
	const first = await accent();
	const player = playerBar(page);
	// The demo's third song has an album of its own.
	for (let i = 0; i < 2; i++) {
		await page.waitForTimeout(1_600);
		await player.getByRole("button", { name: "Next", exact: true }).click();
	}
	await expect.poll(accent).not.toBe(first);
	await page.waitForTimeout(300);
	expect(await seen()).toEqual([]);
});

test("Customise Overview in Settings opens the Overview with focus on the customise bar, and says how it works", async ({
	page,
}) => {
	await seedDemo(page, { motion: "reduced" });
	await recordAnnouncements(page);
	await page.goto("/settings");
	await page.getByRole("link", { name: "Customise Overview" }).click();
	const heading = customiseBar(page).getByRole("heading", { name: "Customising Overview" });
	await expect(heading).toBeFocused();
	// By now a page just opened has given focus to its own heading.
	await page.waitForTimeout(400);
	await expect(heading).toBeFocused();
	expect(await announced(page)).toContain(
		"Move a widget by dragging its header, from its options menu, or with Alt and the arrow keys. Choose Done or press Escape when you're finished.",
	);
});

test("on Insights, Done, Esc and Cancel each give focus back to Customise and say what happened", async ({ page }) => {
	await seedDemo(page, { motion: "reduced" });
	await recordAnnouncements(page);
	await page.goto("/insights");
	const button = page.getByRole("button", { name: "Customise", exact: true });
	for (const [leave, said] of [
		["Done", "Insights saved"],
		["Escape", "Insights saved"],
		["Cancel", "Insights put back as it was"],
	] as const) {
		await startCustomising(page);
		await expect(button).toHaveAttribute("aria-pressed", "true");
		await expect
			.poll(() => announced(page).then((s) => s.at(-1)))
			.toBe(
				"Move a section by dragging its header, from its options menu, or with Alt and the arrow keys. Choose Done or press Escape when you're finished.",
			);
		if (leave === "Escape") await page.keyboard.press("Escape");
		else await customiseBar(page).getByRole("button", { name: leave }).click();
		await expect(customiseBar(page)).toHaveCount(0);
		await expect(button).toBeFocused();
		await expect(button).toHaveAttribute("aria-pressed", "false");
		await expect.poll(() => announced(page).then((s) => s.at(-1))).toBe(said);
	}
});

test("an empty Overview's Restore default leaves focus on the page's heading", async ({ page }) => {
	await seedDemo(page, { motion: "reduced" });
	await seedLayout(page, { overview: [] });
	await recordAnnouncements(page);
	await page.goto("/");
	const restore = page.getByRole("button", { name: "Restore default" });
	await restore.focus();
	await page.keyboard.press("Enter");
	await expect(page.getByRole("region", { name: "Key stats" })).toBeVisible();
	await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
	await expect.poll(() => announced(page).then((s) => s.at(-1))).toBe("Overview restored to default");
});

test("Reset sidebar and Reset tabs go once used, and focus stays in the group rather than falling off the page", async ({
	page,
}) => {
	await seedDemo(page, { motion: "reduced" });
	await recordAnnouncements(page);
	await page.goto("/settings");
	const layout = page.getByRole("region", { name: "Layout" });
	const focusedText = () => page.evaluate(() => document.activeElement?.textContent?.trim());

	await layout.getByRole("list", { name: "Stats pages" }).getByRole("button", { name: "Options for Streams" }).focus();
	await page.keyboard.press("Alt+ArrowUp");
	const resetSidebar = layout.getByRole("button", { name: "Reset sidebar" });
	await resetSidebar.focus();
	await page.keyboard.press("Enter");
	await expect(resetSidebar).toHaveCount(0);
	await expect.poll(focusedText).toBe("Sidebar");
	await expect.poll(() => announced(page).then((s) => s.at(-1))).toBe("Sidebar reset to default");
	await page.keyboard.press("Tab");
	await expect(layout.getByRole("list", { name: "Stats pages" }).getByRole("switch").first()).toBeFocused();

	await layout.getByRole("combobox", { name: "First tab" }).selectOption({ label: "Streams" });
	const resetTabs = layout.getByRole("button", { name: "Reset tabs" });
	await resetTabs.focus();
	await page.keyboard.press("Enter");
	await expect(resetTabs).toHaveCount(0);
	await expect.poll(focusedText).toBe("Phone tabs");
	await expect.poll(() => announced(page).then((s) => s.at(-1))).toBe("Phone tabs reset to default");
});

test("at 200 % zoom the customise bar scrolls with the page instead of covering half of it", async ({ page }) => {
	// A 1280 × 720 screen at 200 %.
	await page.setViewportSize({ width: 640, height: 360 });
	await seedDemo(page, { motion: "reduced" });
	await page.goto("/");
	await startCustomising(page);
	const main = page.locator("#main");
	const padding = () => main.evaluate((el) => el.style.scrollPaddingTop);
	expect(await padding()).toBe("");
	const last = page.getByRole("button", { name: "Options for Listening clock" });
	for (let i = 0; i < 12 && !(await last.evaluate((el) => el === document.activeElement)); i++) {
		await page.keyboard.press("Tab");
		await expect.poll(() => focusInSight(page)).toBe("in sight");
	}
	await expect(last).toBeFocused();
	await main.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
	await expect(customiseBar(page)).not.toBeInViewport();
	// In a taller window the bar sticks, and focus keeps below it.
	await page.setViewportSize({ width: 640, height: 900 });
	await expect.poll(padding).not.toBe("");
	await main.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
	await expect(customiseBar(page)).toBeInViewport();
});
