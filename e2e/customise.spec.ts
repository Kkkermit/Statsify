import { expect, test, type Page } from "@playwright/test";
import { fakeDesktop } from "./fake-desktop";
import type { PlayRow } from "./fake-history";
import {
	box,
	customiseBar as bar,
	holdAnswers,
	noSeriousA11y,
	openPage,
	seedDemo,
	seedLayout,
	sidewaysScroll,
	startCustomising,
	toastSaying,
	trackErrors,
	visit,
	widget,
	widgetNames,
} from "./helpers";
import { mockSpotify } from "./mock-spotify";

/** Laying pages out: customise mode, and the sidebar and phone tabs in Settings. */

const widgets = (page: Page) => page.getByRole("list", { name: "Overview widgets" });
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

/** Pick from a widget's menu. */
async function fromMenu(page: Page, widget: string, item: string) {
	await page.getByRole("button", { name: `Options for ${widget}` }).click();
	await page.getByRole("menuitem", { name: item }).click();
}

async function openOverview(page: Page) {
	await seedDemo(page);
	await visit(page);
}

test.describe("customise mode", () => {
	test("Done and Esc keep the changes, Cancel puts the page back, and going to another page keeps them", async ({
		page,
	}) => {
		const errors = trackErrors(page);
		await openOverview(page);
		await startCustomising(page);
		await expect(bar(page).getByRole("heading", { name: "Customising Overview" })).toBeFocused();
		expect(await widgetNames(page)).toEqual(DEFAULT);
		await expect(page.getByRole("button", { name: "Customise", exact: true })).toHaveAttribute("aria-pressed", "true");
		await noSeriousA11y(page, "customise mode");

		await fromMenu(page, "Listening clock", "Move to top");
		expect(await widgetNames(page)).toEqual(["Listening clock", ...DEFAULT.slice(0, 5)]);
		await bar(page).getByRole("button", { name: "Done" }).click();
		await expect(bar(page)).toHaveCount(0);
		await expect(page.getByRole("button", { name: "Customise", exact: true })).toBeFocused();
		await expect
			.poll(() => sections(page))
			.toEqual(["When you listen", "Top tracks this month", "Recently played", "Top artists this month"]);

		await startCustomising(page);
		await fromMenu(page, "Listening clock", "Move to bottom");
		await page.keyboard.press("Escape");
		await expect(bar(page)).toHaveCount(0);
		await expect
			.poll(() => sections(page))
			.toEqual(["Top tracks this month", "Recently played", "Top artists this month", "When you listen"]);

		await startCustomising(page);
		await fromMenu(page, "Top artists", "Move to top");
		await fromMenu(page, "Key stats", "Remove");
		expect(await widgetNames(page)).toEqual([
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

		await startCustomising(page);
		await fromMenu(page, "Recently played", "Move up");
		await openPage(page, "Streams");
		await expect(page.getByRole("heading", { level: 1, name: "Streams" })).toBeVisible();
		await expect(bar(page)).toHaveCount(0);
		await openPage(page, "Overview");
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
		await expect(bar(page)).toBeVisible();
		await other.goto("/");
		await other.getByRole("button", { name: "Account", exact: true }).click();
		await other.getByRole("menuitem", { name: "Sign out" }).click();
		await page.getByRole("button", { name: "Explore the demo" }).click();
		const customise = page.getByRole("button", { name: "Customise", exact: true });
		await expect(customise).toHaveAttribute("aria-pressed", "false");
		await expect(bar(page)).toHaveCount(0);
	});

	test("Customise chosen, then another page before its code arrived: the Overview isn't in customise mode on return", async ({
		page,
	}) => {
		await seedDemo(page);
		const arrive = await holdAnswers(page, /\/assets\/customiseMode-[\w-]+\.js$/);
		await page.goto("/");
		await page.getByRole("button", { name: "Customise", exact: true }).click();
		await openPage(page, "Library");
		await expect(page.getByRole("heading", { level: 1, name: "Library" })).toBeVisible();
		const arrived = page.waitForResponse(/\/assets\/customiseMode-/);
		arrive();
		await (await arrived).finished();
		await openPage(page, "Overview");
		const customise = page.getByRole("button", { name: "Customise", exact: true });
		await expect(customise).toHaveAttribute("aria-pressed", "false");
		await expect(bar(page)).toHaveCount(0);
		await customise.click();
		await expect(bar(page)).toBeVisible();
	});

	test("Esc in full screen on the Windows app leaves customise mode, and the window stays full screen", async ({
		page,
	}) => {
		await fakeDesktop(page);
		await openOverview(page);
		await page.keyboard.press("F11");
		const titleBar = page.getByRole("button", { name: "Maximise" });
		await expect(titleBar).toHaveCount(0);
		await startCustomising(page);
		await page.keyboard.press("Escape");
		await expect(bar(page)).toHaveCount(0);
		await page.waitForTimeout(300);
		await expect(titleBar).toHaveCount(0);
		await page.locator("body").press("Escape");
		await expect(titleBar).toBeVisible();
	});

	test("widgets move by dragging their header in reading order, with Alt and the arrows, and from their menu", async ({
		page,
	}) => {
		await openOverview(page);
		await startCustomising(page);
		const handle = (name: string) =>
			widgets(page).locator(":scope > li").filter({ hasText: name }).locator("[data-drag-handle]").first();

		// Top tracks and Recently played share a row: over the right half of the second, Key stats goes after both.
		await handle("Key stats").evaluate((el) => el.scrollIntoView({ block: "start" }));
		const stats = await box(handle("Key stats"));
		await page.mouse.move(stats.x + 40, stats.y + stats.height / 2);
		await page.mouse.down();
		const target = await box(handle("Recently played"));
		await page.mouse.move(target.x + target.width * 0.75, target.y + target.height / 2, { steps: 15 });
		await page.mouse.up();
		await expect
			.poll(() => widgetNames(page))
			.toEqual(["Now playing", "Top tracks", "Recently played", "Key stats", "Top artists", "Listening clock"]);
		await expect(page).toHaveURL(/\/$/);

		// Esc during a drag puts the widget back, and stays in customise mode.
		await page.getByRole("main").evaluate((main) => main.scrollTo({ top: 0 }));
		const tracks = await box(handle("Top tracks"));
		await page.mouse.move(tracks.x + 40, tracks.y + tracks.height / 2);
		await page.mouse.down();
		const now = await box(handle("Now playing"));
		await page.mouse.move(now.x + 40, now.y + 5, { steps: 10 });
		await expect
			.poll(() => widgetNames(page))
			.toEqual(["Top tracks", "Now playing", "Recently played", "Key stats", "Top artists", "Listening clock"]);
		await page.keyboard.press("Escape");
		await page.mouse.up();
		await expect
			.poll(() => widgetNames(page))
			.toEqual(["Now playing", "Top tracks", "Recently played", "Key stats", "Top artists", "Listening clock"]);
		await expect(bar(page)).toBeVisible();

		const options = page.getByRole("button", { name: "Options for Top artists" });
		await options.focus();
		await page.keyboard.press("Alt+ArrowUp");
		await page.keyboard.press("Alt+ArrowUp");
		await expect
			.poll(() => widgetNames(page))
			.toEqual(["Now playing", "Top tracks", "Top artists", "Recently played", "Key stats", "Listening clock"]);
		await expect(options).toBeFocused();

		await fromMenu(page, "Now playing", "Move down");
		await expect
			.poll(() => widgetNames(page))
			.toEqual(["Top tracks", "Now playing", "Top artists", "Recently played", "Key stats", "Listening clock"]);
		await page.getByRole("button", { name: "Options for Top tracks" }).click();
		const width = page.getByRole("group", { name: "Width" });
		await expect(width.getByRole("menuitemradio", { name: "Half width" })).toHaveAttribute("aria-checked", "true");
		await width.getByRole("menuitemradio", { name: "Full width" }).click();
		await page.getByRole("button", { name: "Options for Top tracks" }).click();
		await expect(page.getByRole("menuitemradio", { name: "Full width" })).toHaveAttribute("aria-checked", "true");
		await page.keyboard.press("Escape");
		// Esc closed the menu, not customise mode.
		await expect(bar(page)).toBeVisible();
	});

	test("on a page scrolled down, a widget dragged up passes only what the pointer passes", async ({ page }) => {
		const overview = ["now-playing", "top-tracks", "quick-links", "pinned", "recent"].map((type) => widget(type));
		await seedLayout(page, { overview });
		await openOverview(page);
		await expect(page.getByRole("table", { name: "Recently played" }).getByRole("row").first()).toBeVisible();
		await startCustomising(page);
		const frame = (name: string) =>
			widgets(page)
				.locator(":scope > li")
				.filter({ has: page.locator("[data-drag-handle]", { hasText: name }) });
		const main = page.getByRole("main");
		// The browser's scroll anchoring holds on to what is at the top of the window. The widget below it is
		// then clear of the bottom edge, where a drag scrolls the page.
		await frame("Pinned").evaluate((el) => el.scrollIntoView({ block: "start" }));
		const grip = await box(frame("Recently played").locator("[data-drag-handle]"));
		const pinned = await box(frame("Pinned"));
		const top = await main.evaluate((el) => el.scrollTop);
		expect(top).toBeGreaterThan(200);
		await page.mouse.move(grip.x + 60, grip.y + grip.height / 2);
		await page.mouse.down();
		// Just past Pinned's middle, with a hand's small movements.
		const y = pinned.y + pinned.height / 2 - 12;
		await page.mouse.move(grip.x + 60, y, { steps: 12 });
		for (let i = 0; i < 6; i++) {
			await page.mouse.move(grip.x + 60 + (i % 2), y);
			await page.waitForTimeout(30);
		}
		await page.mouse.up();
		expect(await widgetNames(page)).toEqual(["Now playing", "Top tracks", "Quick links", "Recently played", "Pinned"]);
		expect(Math.abs((await main.evaluate((el) => el.scrollTop)) - top)).toBeLessThan(5);
	});

	test("choosing Customise on Insights brings its bar into view, below the summary on a phone", async ({ page }) => {
		await page.setViewportSize({ width: 390, height: 844 });
		await seedDemo(page);
		await page.goto("/insights");
		await expect(page.getByRole("region", { name: "Summary" }).getByText("Listening time", { exact: true })).toBeVisible();
		await page.getByRole("button", { name: "Customise", exact: true }).click();
		const insights = page.getByRole("region", { name: "Customising Insights" });
		await expect(insights.getByRole("heading", { name: "Customising Insights" })).toBeFocused();
		await expect(insights.getByRole("button", { name: "Done" })).toBeInViewport({ ratio: 1 });
		await expect(page.getByRole("button", { name: "Options for Charts" })).toBeInViewport();
	});

	test("removing and adding widgets, and Reset to default, each with Undo", async ({ page }) => {
		await openOverview(page);
		await startCustomising(page);
		await fromMenu(page, "Listening clock", "Remove");
		expect(await widgetNames(page)).toEqual(DEFAULT.slice(0, 5));
		await expect(page.getByRole("button", { name: "Options for Top artists" })).toBeFocused();
		const toast = toastSaying(page, "Removed Listening clock");
		// The toast keeps clear of the bar's buttons.
		const done = await box(bar(page).getByRole("button", { name: "Done" }));
		expect((await box(toast)).y).toBeGreaterThan(done.y + done.height);
		await toast.getByRole("button", { name: "Undo" }).click();
		await expect.poll(() => widgetNames(page)).toEqual(DEFAULT);

		await fromMenu(page, "Key stats", "Remove");
		await fromMenu(page, "Now playing", "Remove");
		await bar(page).getByRole("button", { name: "Add widget" }).click();
		await page
			.getByRole("dialog", { name: "Add widget" })
			.getByRole("button", { name: "Key stats", exact: true })
			.click();
		await expect
			.poll(() => widgetNames(page))
			.toEqual(["Top tracks", "Recently played", "Top artists", "Listening clock", "Key stats"]);
		await expect(page.getByRole("button", { name: "Options for Key stats" })).toBeFocused();

		await bar(page).getByRole("button", { name: "Reset to default" }).click();
		await expect.poll(() => widgetNames(page)).toEqual(DEFAULT);
		await toastSaying(page, "Overview reset to default")
			.getByRole("button", { name: "Undo" })
			.click();
		await expect
			.poll(() => widgetNames(page))
			.toEqual(["Top tracks", "Recently played", "Top artists", "Listening clock", "Key stats"]);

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
		await startCustomising(page);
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
		await startCustomising(other);
		await fromMenu(other, "Listening clock", "Move to top");
		await other.keyboard.press("Escape");
		await expect
			.poll(() => sections(page))
			.toEqual(["When you listen", "Top artists this month", "Top tracks this month", "Recently played"]);
		await other.close();
	});

	test("Insights' sections, moved and hidden, stay that way after a reload", async ({ page }) => {
		const errors = trackErrors(page);
		await seedDemo(page);
		await page.goto("/insights");
		const headings = () =>
			page
				.getByRole("main")
				.locator("h2")
				.evaluateAll((hs) => hs.map((h) => h.textContent ?? ""));
		await expect(page.getByRole("heading", { level: 2, name: "Records" })).toBeVisible();
		const before = await headings();
		expect(before.indexOf("Records")).toBeGreaterThan(before.indexOf("Your top lists"));

		await startCustomising(page);
		await fromMenu(page, "Records", "Move to top");
		await fromMenu(page, "Discovery", "Hide");
		await expect(page.getByRole("button", { name: "Show Discovery" })).toBeVisible();
		await noSeriousA11y(page, "Insights in customise mode");
		await bar(page).getByRole("button", { name: "Done" }).click();

		await page.reload();
		await expect(page.getByRole("heading", { level: 2, name: "Records" })).toBeVisible();
		const after = await headings();
		expect(after.indexOf("Records")).toBeLessThan(after.indexOf("Your top lists"));
		expect(after).not.toContain("Discovery");
		expect(errors).toEqual([]);
	});

	test("an artist's page can be laid out too", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/top/artists");
		await page.locator('#main a[href^="/artist/"]').first().click();
		await startCustomising(page);
		await expect(page.getByRole("button", { name: "Options for Albums and singles" })).toBeVisible();
		await noSeriousA11y(page, "an artist in customise mode");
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

		await stats.getByRole("button", { name: "Options for Streams" }).click();
		await page.getByRole("menuitem", { name: "Move to top" }).click();
		await expect.poll(statsLinks).toEqual(["/", "/streams", "/", "/top", "/recent", "/insights"]);
		await expect(stats.getByRole("button", { name: "Options for Streams" })).toBeFocused();
		await page.keyboard.press("Alt+ArrowDown");
		await expect.poll(statsLinks).toEqual(["/", "/", "/streams", "/top", "/recent", "/insights"]);
		// Near the page's bottom edge, the player bar would take the press.
		await stats.evaluate((list) => list.scrollIntoView({ block: "center" }));
		const row = (name: string) => stats.locator(":scope > li").filter({ hasText: name });
		const from = await box(row("Insights"));
		const to = await box(row("Top charts"));
		await page.mouse.move(from.x + 30, from.y + from.height / 2);
		await page.mouse.down();
		await page.mouse.move(to.x + 30, to.y + 4, { steps: 10 });
		await page.mouse.up();
		await expect.poll(statsLinks).toEqual(["/", "/", "/streams", "/insights", "/top", "/recent"]);

		const show = layout.getByRole("switch", { name: "Show Recently played" });
		await expect(show).toHaveAttribute("aria-checked", "true");
		await show.click();
		await expect(show).toHaveAttribute("aria-checked", "false");
		await expect(sidebar.getByRole("link", { name: "Recently played" })).toHaveCount(0);
		await expect(layout.getByRole("switch", { name: "Show Settings" })).toHaveCount(0);
		await noSeriousA11y(page, "Settings › Layout");

		// Library is already the fourth tab: the two swap.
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
});

test("on every size, widgets move with their menus alone (no dragging on touch) [all sizes]", async ({ page }) => {
	const errors = trackErrors(page);
	await openOverview(page);
	await startCustomising(page);
	await fromMenu(page, "Recently played", "Move to top");
	await fromMenu(page, "Now playing", "Move to bottom");
	expect(await widgetNames(page)).toEqual([
		"Recently played",
		"Key stats",
		"Top tracks",
		"Top artists",
		"Listening clock",
		"Now playing",
	]);
	expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
	await page.getByRole("main").evaluate((main) => main.scrollTo({ top: main.scrollHeight }));
	await expect(bar(page)).toBeInViewport();
	await noSeriousA11y(page, "customise mode");
	await bar(page).getByRole("button", { name: "Done" }).click();
	await expect(bar(page)).toHaveCount(0);
	await expect(page.getByRole("region", { name: "Recently played" })).toBeVisible();
	expect(errors).toEqual([]);
});

test("Customise is there only where Insights has sections to lay out", async ({ page }) => {
	const played = Date.UTC(2023, 8, 5, 10);
	const only: PlayRow = [played, 200_000, "Older", "E", "W", "spotify:track:older", 0, "iOS", "GB", null, null];
	await fakeDesktop(page, { history: { me: [only] } });
	await mockSpotify(page, { empty: true });
	await page.goto("/insights");
	const period = (name: string) => page.getByRole("radio", { name, exact: true }).click();
	const customise = page.getByRole("button", { name: "Customise", exact: true });
	await period("Last 30 days");
	await expect(page.getByText("No plays in this period")).toBeVisible();
	await expect(customise).toHaveCount(0);
	await period("2023");
	await customise.click();
	await expect(bar(page)).toBeVisible();
	// The mode ends rather than wait unseen for a period with plays.
	await period("Last 30 days");
	await expect(bar(page)).toHaveCount(0);
	await period("All time");
	await expect(customise).toHaveAttribute("aria-pressed", "false");
	await expect(bar(page)).toHaveCount(0);
});
