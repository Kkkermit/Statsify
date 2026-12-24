import { expect, test, type Locator, type Page } from "@playwright/test";
import { fakeDesktop } from "./fake-desktop";
import { noSeriousA11y, seedDemo, trackErrors } from "./helpers";
import { mockSpotify } from "./mock-spotify";

/**
 * Laying pages out: customise mode on the Overview (moving widgets by dragging, from their menus
 * and with Alt + arrows, removing, adding, resetting, and the ways out of it), the layout kept on
 * the device, and the sidebar and phone tabs in Settings › Layout.
 */

const bar = (page: Page) => page.getByRole("region", { name: "Customising Overview" });
const widgets = (page: Page) => page.getByRole("list", { name: "Overview widgets" });
/** The widgets in customise mode, by the names on their headers, in reading order. */
const frames = (page: Page) => widgets(page).locator(":scope > li [data-drag-handle] > span").allTextContents();
/** The Overview's sections as the page shows them, by their headings. */
const sections = (page: Page) =>
	page
		.getByRole("main")
		.locator("h2")
		.evaluateAll((hs) =>
			hs
				.map((h) => h.textContent ?? "")
				.filter((t) =>
					["Top tracks this month", "Recently played", "Top artists this month", "When you listen"].includes(t),
				),
		);
const DEFAULT = ["Now playing", "Key stats", "Top tracks", "Recently played", "Top artists", "Listening clock"];

async function customise(page: Page) {
	await page.getByRole("button", { name: "Customise", exact: true }).first().click();
	await expect(bar(page)).toBeVisible();
	await expect(widgets(page)).toBeVisible();
}

/** Pick from a widget's menu. */
async function fromMenu(page: Page, widget: string, item: string) {
	await page.getByRole("button", { name: `Options for ${widget}` }).click();
	await page.getByRole("menuitem", { name: item }).click();
}

async function openOverview(page: Page) {
	await seedDemo(page);
	await page.goto("/");
	await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

const box = async (locator: Locator) => {
	const b = await locator.boundingBox();
	if (!b) throw new Error("not on screen");
	return b;
};

test.describe("customise mode", () => {
	test("Done and Esc keep the changes, Cancel puts the page back, and going to another page keeps them", async ({
		page,
	}) => {
		const errors = trackErrors(page);
		await openOverview(page);
		await customise(page);
		// Focus goes to the bar's heading, and the widgets wait in edit frames.
		await expect(bar(page).getByRole("heading", { name: "Customising Overview" })).toBeFocused();
		expect(await frames(page)).toEqual(DEFAULT);
		await expect(page.getByRole("button", { name: "Customise", exact: true })).toHaveAttribute("aria-pressed", "true");
		await noSeriousA11y(page, "customise mode");

		await fromMenu(page, "Listening clock", "Move to top");
		expect(await frames(page)).toEqual(["Listening clock", ...DEFAULT.slice(0, 5)]);
		await bar(page).getByRole("button", { name: "Done" }).click();
		await expect(bar(page)).toHaveCount(0);
		await expect(page.getByRole("button", { name: "Customise", exact: true })).toBeFocused();
		await expect
			.poll(() => sections(page))
			.toEqual(["When you listen", "Top tracks this month", "Recently played", "Top artists this month"]);

		// Esc is Done.
		await customise(page);
		await fromMenu(page, "Listening clock", "Move to bottom");
		await page.keyboard.press("Escape");
		await expect(bar(page)).toHaveCount(0);
		await expect
			.poll(() => sections(page))
			.toEqual(["Top tracks this month", "Recently played", "Top artists this month", "When you listen"]);

		// Cancel puts back what the page was when customising began.
		await customise(page);
		await fromMenu(page, "Top artists", "Move to top");
		await fromMenu(page, "Key stats", "Remove");
		expect(await frames(page)).toEqual([
			"Top artists",
			"Now playing",
			"Top tracks",
			"Recently played",
			"Listening clock",
		]);
		await bar(page).getByRole("button", { name: "Cancel" }).click();
		await expect(bar(page)).toHaveCount(0);
		await expect(page.getByRole("region", { name: "Key stats" })).toBeVisible();
		await expect
			.poll(() => sections(page))
			.toEqual(["Top tracks this month", "Recently played", "Top artists this month", "When you listen"]);

		// Going to another page leaves customise mode, keeping what was changed.
		await customise(page);
		await fromMenu(page, "Recently played", "Move up");
		await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Streams" }).click();
		await expect(page.getByRole("heading", { level: 1, name: "Streams" })).toBeVisible();
		await expect(bar(page)).toHaveCount(0);
		await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Overview" }).click();
		await expect
			.poll(() => sections(page))
			.toEqual(["Recently played", "Top tracks this month", "Top artists this month", "When you listen"]);
		await expect(widgets(page)).toHaveCount(0);
		expect(errors).toEqual([]);
	});

	test("a session that ends while customising doesn't leave the next one customising", async ({ context }) => {
		const [page, other] = [await context.newPage(), await context.newPage()];
		await mockSpotify(page);
		await mockSpotify(other);
		await page.goto("/");
		await page.getByRole("button", { name: "Customise", exact: true }).click();
		await expect(page.getByRole("region", { name: "Customising Overview" })).toBeVisible();
		// Signed out in another tab: this one's page goes at once, without Done.
		await other.goto("/");
		await other.getByRole("button", { name: "Account", exact: true }).click();
		await other.getByRole("menuitem", { name: "Sign out" }).click();
		await page.getByRole("button", { name: "Explore the demo" }).click();
		const customise = page.getByRole("button", { name: "Customise", exact: true });
		await expect(customise).toHaveAttribute("aria-pressed", "false");
		await expect(page.getByRole("region", { name: "Customising Overview" })).toHaveCount(0);
	});

	test("Customise chosen, then another page before its code arrived: the Overview isn't in customise mode on return", async ({
		page,
	}) => {
		await seedDemo(page);
		let arrive = () => undefined as void;
		const slow = new Promise<void>((resolve) => (arrive = resolve));
		await page.route(/\/assets\/editor-[\w-]+\.js$/, async (route) => {
			await slow;
			await route.continue();
		});
		await page.goto("/");
		await page.getByRole("button", { name: "Customise", exact: true }).click();
		const nav = page.getByRole("navigation", { name: "Main" });
		await nav.getByRole("link", { name: "Library", exact: true }).click();
		await expect(page.getByRole("heading", { level: 1, name: "Library" })).toBeVisible();
		const arrived = page.waitForResponse(/\/assets\/editor-/);
		arrive();
		await (await arrived).finished();
		await nav.getByRole("link", { name: "Overview", exact: true }).click();
		const customise = page.getByRole("button", { name: "Customise", exact: true });
		await expect(customise).toHaveAttribute("aria-pressed", "false");
		await expect(page.getByRole("region", { name: "Customising Overview" })).toHaveCount(0);
		// Chosen again, it opens as ever.
		await customise.click();
		await expect(page.getByRole("region", { name: "Customising Overview" })).toBeVisible();
	});

	test("Esc in full screen on the Windows app leaves customise mode, and the window stays full screen", async ({
		page,
	}) => {
		await fakeDesktop(page);
		await openOverview(page);
		await page.keyboard.press("F11");
		// Full screen hides the title bar.
		await expect(page.getByRole("button", { name: "Maximise" })).toHaveCount(0);
		await customise(page);
		await page.keyboard.press("Escape");
		await expect(bar(page)).toHaveCount(0);
		await page.waitForTimeout(300);
		await expect(page.getByRole("button", { name: "Maximise" })).toHaveCount(0);
		// Out of customise mode, Esc leaves full screen as before.
		await page.locator("body").press("Escape");
		await expect(page.getByRole("button", { name: "Maximise" })).toBeVisible();
	});

	test("widgets move by dragging their header in reading order, with Alt and the arrows, and from their menu", async ({
		page,
	}) => {
		await openOverview(page);
		await customise(page);
		const handle = (name: string) =>
			widgets(page).locator(":scope > li").filter({ hasText: name }).locator("[data-drag-handle]").first();

		// Two half-width widgets share a row: dragging Key stats over Recently played's right half
		// puts it after both, in reading order.
		await handle("Key stats").evaluate((el) => el.scrollIntoView({ block: "start" }));
		const stats = await box(handle("Key stats"));
		await page.mouse.move(stats.x + 40, stats.y + stats.height / 2);
		await page.mouse.down();
		const target = await box(handle("Recently played"));
		await page.mouse.move(target.x + target.width * 0.75, target.y + target.height / 2, { steps: 15 });
		await page.mouse.up();
		await expect
			.poll(() => frames(page))
			.toEqual(["Now playing", "Top tracks", "Recently played", "Key stats", "Top artists", "Listening clock"]);
		// The drag's last press opened nothing.
		await expect(page).toHaveURL(/\/$/);

		// Esc during a drag puts the widget back, and stays in customise mode.
		await page.getByRole("main").evaluate((main) => main.scrollTo({ top: 0 }));
		const tracks = await box(handle("Top tracks"));
		await page.mouse.move(tracks.x + 40, tracks.y + tracks.height / 2);
		await page.mouse.down();
		const now = await box(handle("Now playing"));
		await page.mouse.move(now.x + 40, now.y + 5, { steps: 10 });
		await expect
			.poll(() => frames(page))
			.toEqual(["Top tracks", "Now playing", "Recently played", "Key stats", "Top artists", "Listening clock"]);
		await page.keyboard.press("Escape");
		await page.mouse.up();
		await expect
			.poll(() => frames(page))
			.toEqual(["Now playing", "Top tracks", "Recently played", "Key stats", "Top artists", "Listening clock"]);
		await expect(bar(page)).toBeVisible();

		// Alt + ↑ / ↓ on a widget's menu button moves it one place and keeps focus there.
		const options = page.getByRole("button", { name: "Options for Top artists" });
		await options.focus();
		await page.keyboard.press("Alt+ArrowUp");
		await page.keyboard.press("Alt+ArrowUp");
		await expect
			.poll(() => frames(page))
			.toEqual(["Now playing", "Top tracks", "Top artists", "Recently played", "Key stats", "Listening clock"]);
		await expect(options).toBeFocused();

		// From the menu: Move down, and Width (a choice that says which it is).
		await fromMenu(page, "Now playing", "Move down");
		await expect
			.poll(() => frames(page))
			.toEqual(["Top tracks", "Now playing", "Top artists", "Recently played", "Key stats", "Listening clock"]);
		await page.getByRole("button", { name: "Options for Top tracks" }).click();
		const width = page.getByRole("group", { name: "Width" });
		await expect(width.getByRole("menuitemradio", { name: "Half width" })).toHaveAttribute("aria-checked", "true");
		await width.getByRole("menuitemradio", { name: "Full width" }).click();
		await page.getByRole("button", { name: "Options for Top tracks" }).click();
		await expect(page.getByRole("menuitemradio", { name: "Full width" })).toHaveAttribute("aria-checked", "true");
		await page.keyboard.press("Escape");
		// The menu closes first; the next Esc leaves customise mode.
		await expect(bar(page)).toBeVisible();
	});

	test("on a page scrolled down, a widget dragged up passes only what the pointer passes", async ({ page }) => {
		await page.addInitScript(() => {
			const overview = ["now-playing", "top-tracks", "quick-links", "pinned", "recent"].map((type) => ({
				id: type,
				type,
				width: "full",
				options: {},
			}));
			localStorage.setItem("ss.layout", JSON.stringify({ state: { overview }, version: 1 }));
		});
		await openOverview(page);
		await expect(page.getByRole("table", { name: "Recently played" }).getByRole("row").first()).toBeVisible();
		await customise(page);
		const frame = (name: string) =>
			widgets(page)
				.locator(":scope > li")
				.filter({ has: page.locator("[data-drag-handle]", { hasText: name }) });
		const main = page.getByRole("main");
		// Pinned first in the window: the browser's scroll anchoring holds on to what is at the top. The
		// widget below it is then clear of the bottom edge, where a drag scrolls the page.
		await frame("Pinned").evaluate((el) => el.scrollIntoView({ block: "start" }));
		const grip = await box(frame("Recently played").locator("[data-drag-handle]"));
		const pinned = await box(frame("Pinned"));
		const top = await main.evaluate((el) => el.scrollTop);
		expect(top).toBeGreaterThan(200);
		await page.mouse.move(grip.x + 60, grip.y + grip.height / 2);
		await page.mouse.down();
		// Just past Pinned's middle, then held there with a hand's small movements.
		const y = pinned.y + pinned.height / 2 - 12;
		await page.mouse.move(grip.x + 60, y, { steps: 12 });
		for (let i = 0; i < 6; i++) {
			await page.mouse.move(grip.x + 60 + (i % 2), y);
			await page.waitForTimeout(30);
		}
		await page.mouse.up();
		expect(await frames(page)).toEqual(["Now playing", "Top tracks", "Quick links", "Recently played", "Pinned"]);
		// The page didn't run off under the pointer either.
		expect(Math.abs((await main.evaluate((el) => el.scrollTop)) - top)).toBeLessThan(5);
	});

	test("choosing Customise on Insights brings its bar into view, below the summary on a phone", async ({ page }) => {
		await page.setViewportSize({ width: 390, height: 844 });
		await seedDemo(page);
		await page.goto("/insights");
		await expect(page.getByText("Total listening time")).toBeVisible();
		await page.getByRole("button", { name: "Customise", exact: true }).click();
		const insights = page.getByRole("region", { name: "Customising Insights" });
		await expect(insights.getByRole("heading", { name: "Customising Insights" })).toBeFocused();
		await expect(insights.getByRole("button", { name: "Done" })).toBeInViewport({ ratio: 1 });
		await expect(page.getByRole("button", { name: "Options for Charts" })).toBeInViewport();
	});

	test("removing and adding widgets, and Reset to default, each with Undo", async ({ page }) => {
		await openOverview(page);
		await customise(page);
		await fromMenu(page, "Listening clock", "Remove");
		expect(await frames(page)).toEqual(DEFAULT.slice(0, 5));
		// Focus stays on a widget's menu, not lost with the one removed.
		await expect(page.getByRole("button", { name: "Options for Top artists" })).toBeFocused();
		const toast = page.locator("[data-toast]").filter({ hasText: "Removed Listening clock" });
		// Toasts keep clear of the bar's buttons while customising: they rise from above the player.
		const done = await box(bar(page).getByRole("button", { name: "Done" }));
		expect((await box(toast)).y).toBeGreaterThan(done.y + done.height);
		await toast.getByRole("button", { name: "Undo" }).click();
		await expect.poll(() => frames(page)).toEqual(DEFAULT);

		await fromMenu(page, "Key stats", "Remove");
		await fromMenu(page, "Now playing", "Remove");
		await bar(page).getByRole("button", { name: "Add widget" }).click();
		await page
			.getByRole("dialog", { name: "Add widget" })
			.getByRole("button", { name: "Key stats", exact: true })
			.click();
		await expect
			.poll(() => frames(page))
			.toEqual(["Top tracks", "Recently played", "Top artists", "Listening clock", "Key stats"]);
		await expect(page.getByRole("button", { name: "Options for Key stats" })).toBeFocused();

		await bar(page).getByRole("button", { name: "Reset to default" }).click();
		await expect.poll(() => frames(page)).toEqual(DEFAULT);
		await page
			.locator("[data-toast]")
			.filter({ hasText: "Overview reset to default" })
			.getByRole("button", { name: "Undo" })
			.click();
		await expect
			.poll(() => frames(page))
			.toEqual(["Top tracks", "Recently played", "Top artists", "Listening clock", "Key stats"]);

		// Everything removed: an empty page that says how to get its widgets back.
		for (const name of ["Top tracks", "Recently played", "Top artists", "Listening clock", "Key stats"])
			await fromMenu(page, name, "Remove");
		await expect(bar(page).getByRole("heading", { name: "Customising Overview" })).toBeFocused();
		await bar(page).getByRole("button", { name: "Done" }).click();
		await expect(page.getByRole("heading", { name: "Nothing on your Overview" })).toBeVisible();
		await page.getByRole("button", { name: "Restore default" }).click();
		await expect(page.getByRole("region", { name: "Key stats" })).toBeVisible();
	});

	test("the layout is kept on the device: after a reload, and in a second tab", async ({ page, context }) => {
		await openOverview(page);
		await customise(page);
		await fromMenu(page, "Top artists", "Move to top");
		await page.keyboard.press("Escape");
		await page.reload();
		await expect
			.poll(() => sections(page))
			.toEqual(["Top artists this month", "Top tracks this month", "Recently played", "When you listen"]);

		const other = await context.newPage();
		await other.goto("/");
		await expect
			.poll(() => sections(other))
			.toEqual(["Top artists this month", "Top tracks this month", "Recently played", "When you listen"]);
		// A change in one tab shows in the other.
		await customise(other);
		await fromMenu(other, "Listening clock", "Move to top");
		await other.keyboard.press("Escape");
		await expect
			.poll(() => sections(page))
			.toEqual(["When you listen", "Top artists this month", "Top tracks this month", "Recently played"]);
		await other.close();
	});
});

test.describe("the Layout settings", () => {
	test("orders and hides the sidebar's pages, picks the phone's tabs, and opens the Overview in customise mode", async ({
		page,
	}) => {
		const errors = trackErrors(page);
		await seedDemo(page);
		await page.goto("/settings");
		const layout = page.getByRole("region", { name: "Layout" });
		const stats = layout.getByRole("list", { name: "Stats pages" });
		const sidebar = page.getByRole("navigation", { name: "Main" });
		const statsLinks = () =>
			sidebar
				.getByRole("link")
				.evaluateAll((as) =>
					as
						.map((a) => a.getAttribute("href"))
						.filter((h) => ["/", "/top", "/streams", "/recent", "/insights"].includes(h ?? "")),
				);

		// From the menu.
		await stats.getByRole("button", { name: "Options for Streams" }).click();
		await page.getByRole("menuitem", { name: "Move to top" }).click();
		await expect.poll(statsLinks).toEqual(["/", "/streams", "/", "/top", "/recent", "/insights"]);
		await expect(stats.getByRole("button", { name: "Options for Streams" })).toBeFocused();
		// With Alt and the arrows.
		await page.keyboard.press("Alt+ArrowDown");
		await expect.poll(statsLinks).toEqual(["/", "/", "/streams", "/top", "/recent", "/insights"]);
		// By dragging a row: Insights above Top charts, with the list in the middle of the page first
		// (near its bottom edge a row can sit under the player bar, which would take the press).
		await stats.evaluate((list) => list.scrollIntoView({ block: "center" }));
		const row = (name: string) => stats.locator(":scope > li").filter({ hasText: name });
		const from = await box(row("Insights"));
		const to = await box(row("Top charts"));
		await page.mouse.move(from.x + 30, from.y + from.height / 2);
		await page.mouse.down();
		await page.mouse.move(to.x + 30, to.y + 4, { steps: 10 });
		await page.mouse.up();
		await expect.poll(statsLinks).toEqual(["/", "/", "/streams", "/insights", "/top", "/recent"]);

		// Hidden pages leave the sidebar; Settings has no switch.
		const show = layout.getByRole("switch", { name: "Show Recently played" });
		await expect(show).toHaveAttribute("aria-checked", "true");
		await show.click();
		await expect(show).toHaveAttribute("aria-checked", "false");
		await expect(sidebar.getByRole("link", { name: "Recently played" })).toHaveCount(0);
		await expect(layout.getByRole("switch", { name: "Show Settings" })).toHaveCount(0);
		await noSeriousA11y(page, "Settings › Layout");

		// The phone's tabs: choosing a page already on another tab swaps the two.
		await layout.getByRole("combobox", { name: "First tab" }).selectOption({ label: "Streams" });
		await layout.getByRole("combobox", { name: "Second tab" }).selectOption({ label: "Library" });
		await expect(layout.getByRole("combobox", { name: "Fourth tab" })).toHaveValue("/top");
		await page.setViewportSize({ width: 390, height: 844 });
		const tabs = page.getByRole("navigation", { name: "Main" }).locator(":scope > ul > li");
		await expect(tabs).toHaveText(["Streams", "Library", "Search", "Top", "More"]);
		await page.getByRole("button", { name: "More", exact: true }).click();
		const more = page.getByRole("dialog", { name: "More" });
		await expect(more.getByRole("link", { name: "Overview" })).toBeVisible();
		await expect(more.getByRole("link", { name: "Recently played" })).toHaveCount(0);
		await page.keyboard.press("Escape");
		await page.setViewportSize({ width: 1366, height: 768 });

		// "Customise Overview" opens the Overview in customise mode.
		await layout.getByRole("link", { name: "Customise Overview" }).click();
		await expect(bar(page)).toBeVisible();
		await expect(page).toHaveURL(/\/$/);
		await expect(widgets(page)).toBeVisible();
		expect(errors).toEqual([]);
	});

	test("the pages' names are whole in a narrow window and at the largest interface size", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/settings");
		const layout = page.getByRole("region", { name: "Layout" });
		const clipped = () =>
			layout
				.locator("li[data-reorder-key] > span:not([aria-hidden])")
				.evaluateAll((names) => names.filter((n) => n.scrollWidth > n.clientWidth).map((n) => n.textContent));
		await expect(layout.getByRole("button", { name: "Options for Recently played" })).toBeVisible();
		for (const width of [1366, 1280, 1100, 1024, 820, 390, 320]) {
			await page.setViewportSize({ width, height: 768 });
			expect(await clipped(), `at ${width} px`).toEqual([]);
		}
		await page.setViewportSize({ width: 1366, height: 768 });
		await page.getByRole("slider", { name: "Interface size" }).press("End");
		await expect(page.locator("html")).toHaveCSS("font-size", "24px");
		expect(await clipped(), "at 150 %").toEqual([]);
	});

	test("a pin whose id the start page can't take doesn't claim Statsify will open there", async ({ page }) => {
		await seedDemo(page);
		await page.addInitScript(() => {
			if (localStorage.getItem("ss.playlist-shelf")) return;
			// A folder kept by an older version or an edited file, with an id Statsify doesn't make.
			const shelf = {
				pins: [{ kind: "folder", id: "old_folder-1" }],
				folders: [{ id: "old_folder-1", name: "Evenings", playlists: [] }],
				labels: {},
			};
			localStorage.setItem("ss.playlist-shelf", JSON.stringify({ state: { byAccount: { demo: shelf } }, version: 1 }));
		});
		await page.goto("/library");
		const pinned = page.getByRole("list", { name: "Pinned" });
		await pinned.getByRole("button", { name: "Options for Evenings" }).click();
		await page.getByRole("menuitem", { name: "Open Statsify here" }).click();
		await expect(page.locator("[data-toast]").filter({ hasText: "Statsify can't open on Evenings" })).toBeVisible();
		await expect(page.locator("[data-toast]").filter({ hasText: "Statsify will open on" })).toHaveCount(0);
		const start = await page.evaluate(
			() => (JSON.parse(localStorage.getItem("ss.layout") ?? "{}") as { state?: { start?: unknown } }).state?.start,
		);
		expect(start ?? { kind: "page", path: "/" }).toMatchObject({ kind: "page", path: "/" });
	});

	test("a pin's menu makes Statsify open there, and says so", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/library");
		const card = page
			.locator(".card-interactive")
			.filter({ has: page.getByRole("link", { name: "Focus Flow", exact: true }) });
		await card.hover();
		await card.getByRole("button", { name: "More for Focus Flow" }).click();
		await page.getByRole("menuitem", { name: "Pin to sidebar" }).click();
		const pinned = page.getByRole("list", { name: "Pinned" });
		await pinned.getByRole("button", { name: "Options for Focus Flow" }).click();
		await page.getByRole("menuitem", { name: "Open Statsify here" }).click();
		await expect(page.locator("[data-toast]").filter({ hasText: "Statsify will open on Focus Flow" })).toBeVisible();
		const start = await page.evaluate(
			() => (JSON.parse(localStorage.getItem("ss.layout") ?? "{}") as { state?: { start?: unknown } }).state?.start,
		);
		expect(start).toMatchObject({ kind: "playlist", name: "Focus Flow", account: "demo" });
		// Chosen again, it says what it would undo.
		await pinned.getByRole("button", { name: "Options for Focus Flow" }).click();
		await page.getByRole("menuitem", { name: "Stop opening Statsify here" }).click();
		await expect(page.locator("[data-toast]").filter({ hasText: "Statsify will open on Overview" })).toBeVisible();
		await pinned.getByRole("button", { name: "Options for Focus Flow" }).click();
		await expect(page.getByRole("menuitem", { name: "Open Statsify here" })).toBeVisible();
	});
});

test("on every size, widgets move with their menus alone (no dragging on touch) [all sizes]", async ({ page }) => {
	const errors = trackErrors(page);
	await openOverview(page);
	await customise(page);
	await fromMenu(page, "Recently played", "Move to top");
	await fromMenu(page, "Now playing", "Move to bottom");
	expect(await frames(page)).toEqual([
		"Recently played",
		"Key stats",
		"Top tracks",
		"Top artists",
		"Listening clock",
		"Now playing",
	]);
	// Nothing reaches past the page's edge, and the bar stays in view as the page scrolls.
	const overflow = await page.evaluate(() => {
		const main = document.getElementById("main")!;
		return Math.max(document.documentElement.scrollWidth - window.innerWidth, main.scrollWidth - main.clientWidth);
	});
	expect(overflow).toBeLessThanOrEqual(0);
	await page.getByRole("main").evaluate((main) => main.scrollTo({ top: main.scrollHeight }));
	await expect(bar(page)).toBeInViewport();
	await noSeriousA11y(page, "customise mode");
	await bar(page).getByRole("button", { name: "Done" }).click();
	await expect(bar(page)).toHaveCount(0);
	await expect(page.getByRole("region", { name: "Recently played" })).toBeVisible();
	expect(errors).toEqual([]);
});
