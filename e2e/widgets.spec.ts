import { expect, test, type Locator, type Page } from "@playwright/test";
import { noSeriousA11y, seedDemo, settled, trackErrors } from "./helpers";
import { mockSpotify } from "./mock-spotify";

/**
 * The Overview's widgets: the default page as it always was, every widget the gallery adds (drawn,
 * axe-clean), their widths and options, a widget that fails kept to itself, and the page with no
 * widgets at all. Customise mode itself (moving, removing, Cancel) is customise.spec.ts's.
 */

interface Widget {
	id: string;
	type: string;
	width: "full" | "half";
	options?: Record<string, unknown>;
}

const W = (
	type: string,
	width: Widget["width"] = "full",
	options: Record<string, unknown> = {},
	id = type,
): Widget => ({
	id,
	type,
	width,
	options,
});

/** The Overview laid out this way (once per test: changes made in the app survive reloads). Call before page.goto(). */
async function seedLayout(page: Page, overview: Widget[]) {
	await page.addInitScript((list) => {
		if (sessionStorage.getItem("seeded-layout")) return;
		sessionStorage.setItem("seeded-layout", "1");
		localStorage.setItem("ss.layout", JSON.stringify({ state: { overview: list }, version: 1 }));
	}, overview);
}

const bar = (page: Page) => page.getByRole("region", { name: "Customising Overview" });
const gallery = (page: Page) => page.getByRole("dialog", { name: "Add widget" });
/** The headings of the Overview's sections, in order (the playing song's name, also an h2, left out). */
const h2s = (page: Page) => page.getByRole("main").locator('h2[id$="-heading"]').allTextContents();

async function customise(page: Page) {
	await page.getByRole("button", { name: "Customise", exact: true }).first().click();
	await expect(bar(page)).toBeVisible();
	await expect(page.getByRole("list", { name: "Overview widgets" })).toBeVisible();
}

async function openOverview(page: Page) {
	await page.goto("/");
	await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

/** Add a widget from the gallery; focus goes to its menu in customise mode. */
async function addWidget(page: Page, name: string) {
	await bar(page).getByRole("button", { name: "Add widget" }).click();
	await gallery(page).getByRole("button", { name, exact: true }).click();
	await expect(gallery(page)).toBeHidden();
	await expect(page.getByRole("button", { name: `Options for ${name}`, exact: true })).toBeFocused();
}

/** Pick from a widget's menu: a choice, or (`action`) a plain item. */
async function choose(page: Page, widget: string, item: string, role: "menuitemradio" | "menuitem" = "menuitemradio") {
	await page.getByRole("button", { name: `Options for ${widget}` }).click();
	await page.getByRole("menu").getByRole(role, { name: item }).click();
}

/** The names of the playlists a picker offers (each button is named by its playlist alone). */
const playlistNames = (list: Locator) => list.getByRole("button").allTextContents();

const box = async (locator: Locator) => {
	const b = await locator.boundingBox();
	if (!b) throw new Error("not on screen");
	return b;
};

test.describe("the Overview's widgets", () => {
	test("the default Overview is laid out as it always was", async ({ page }) => {
		const errors = trackErrors(page);
		await seedDemo(page);
		await openOverview(page);
		await expect(page.getByRole("table", { name: "Top tracks this month" }).getByRole("row").first()).toBeVisible();
		expect(await h2s(page)).toEqual([
			"Top tracks this month",
			"Recently played",
			"Top artists this month",
			"When you listen",
		]);
		// The playing song first, then the key stats, then the sections in that order, in the DOM as on screen.
		const order = await page.evaluate(() => {
			const at = (el: Element | null) => (el ? Array.from(document.querySelectorAll("*")).indexOf(el) : -1);
			return [
				at(document.querySelector('a[href="/now-playing"], #main .card .eyebrow')),
				at(document.querySelector('section[aria-label="Key stats"]')),
				...["top-tracks", "recent", "top-artists", "listening-clock"].map((id) => at(document.getElementById(`${id}-heading`))),
			];
		});
		expect(order.every((n) => n > 0)).toBe(true);
		expect([...order].sort((a, b) => a - b)).toEqual(order);
		// No widget code beyond the page's own: the extra widgets' file isn't fetched.
		const scripts = await page.evaluate(() =>
			performance.getEntriesByType("resource").map((e) => e.name.replace(/.*\//, "")),
		);
		expect(scripts.filter((name) => name.startsWith("extraWidgets-"))).toEqual([]);
		expect(errors).toEqual([]);
	});

	test("every widget in the gallery adds, draws, and passes axe", async ({ page }) => {
		test.setTimeout(90_000);
		const errors = trackErrors(page);
		await seedDemo(page);
		await openOverview(page);
		await customise(page);

		await bar(page).getByRole("button", { name: "Add widget" }).click();
		await expect(gallery(page)).toBeVisible();
		// What the page doesn't hold yet, and the types it may hold more than once.
		const types = await gallery(page)
			.locator("[data-widget-type]")
			.evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.widgetType));
		expect(types).toEqual([
			"top-tracks",
			"top-artists",
			"new-releases",
			"pinned",
			"playlist",
			"this-week",
			"on-this-day",
			"top-genres",
			"top-albums",
			"quick-links",
		]);
		// Each says what it shows and where its data comes from.
		await expect(gallery(page).getByRole("button", { name: "On this day", exact: true })).toHaveAccessibleDescription(
			/today's date in earlier years.*listening history/,
		);
		await noSeriousA11y(page, "widget gallery");
		await gallery(page).getByRole("button", { name: "Close" }).click();

		for (const name of [
			"New releases",
			"Pinned",
			"This week",
			"On this day",
			"Top genres",
			"Top albums",
			"Quick links",
		])
			await addWidget(page, name);

		// Playlist asks which first; focus moves along with each step.
		await bar(page).getByRole("button", { name: "Add widget" }).click();
		await gallery(page).getByRole("button", { name: "Playlist", exact: true }).click();
		await expect(gallery(page).getByRole("heading", { name: "Choose a playlist" })).toBeFocused();
		await gallery(page).getByRole("button", { name: "All widgets" }).click();
		await expect(gallery(page).getByRole("button", { name: "Playlist", exact: true })).toBeFocused();
		await gallery(page).getByRole("button", { name: "Playlist", exact: true }).click();
		const [playlist] = await playlistNames(gallery(page).getByRole("list", { name: "Your playlists" }));
		expect(playlist).toBeTruthy();
		await gallery(page).getByRole("button", { name: playlist, exact: true }).click();
		await expect(page.getByRole("button", { name: `Options for ${playlist}` })).toBeFocused();
		await noSeriousA11y(page, "customise mode with every widget");

		await bar(page).getByRole("button", { name: "Done" }).click();
		await expect(bar(page)).toHaveCount(0);
		const region = (name: string) => page.getByRole("region", { name, exact: true });
		await expect(region("New releases")).toBeVisible();
		await expect(region("Pinned").getByRole("heading", { name: "Nothing pinned yet" })).toBeVisible();
		await expect(region(playlist).getByRole("row").first()).toBeVisible();
		await expect(region(playlist).getByRole("button", { name: `Shuffle ${playlist}` })).toBeEnabled();
		await expect(region("This week").getByText("Listening time", { exact: true })).toBeVisible();
		await expect(region("This week").getByRole("region", { name: "Day by day" })).toBeVisible();
		await expect(
			region("On this day")
				.getByRole("listitem")
				.or(region("On this day").getByRole("heading", { level: 3 }))
				.first(),
		).toBeVisible();
		await expect(region("Top genres").getByRole("list", { name: "Top genres" })).toBeVisible();
		await expect(
			region("Top albums").getByRole("list", { name: "Top albums" }).getByRole("listitem").first(),
		).toBeVisible();
		await expect(region("Quick links").getByRole("link", { name: "Insights" })).toBeVisible();
		await settled(page);
		await noSeriousA11y(page, "Overview with every widget");
		// The layout is kept: after a reload every widget is there again.
		await page.reload();
		await expect(region("Quick links")).toBeVisible();
		await expect(region(playlist)).toBeVisible();
		expect(errors).toEqual([]);
	});

	test("the gallery works from the keyboard, and Esc closes it before customise mode", async ({ page }) => {
		await seedDemo(page);
		await openOverview(page);
		await customise(page);
		await bar(page).getByRole("button", { name: "Add widget" }).focus();
		await page.keyboard.press("Enter");
		await expect(gallery(page).getByRole("button", { name: "Close" })).toBeFocused();
		await page.keyboard.press("Tab");
		await expect(gallery(page).getByRole("button", { name: "Top tracks", exact: true })).toBeFocused();
		await page.keyboard.press("Tab");
		await page.keyboard.press("Escape");
		await expect(gallery(page)).toBeHidden();
		await expect(bar(page)).toBeVisible();
		await expect(bar(page).getByRole("button", { name: "Add widget" })).toBeFocused();

		await page.keyboard.press("Enter");
		await page.keyboard.press("Tab");
		await page.keyboard.press("Tab");
		await expect(gallery(page).getByRole("button", { name: "Top artists", exact: true })).toBeFocused();
		await page.keyboard.press("Enter");
		// Another Top artists, on a period the page doesn't show yet; focus on its menu, ready to move it.
		await expect(page.getByRole("button", { name: "Options for Top artists · 6 months", exact: true })).toBeFocused();
		await page.keyboard.press("Alt+ArrowUp");
		await expect(page.getByRole("button", { name: "Options for Top artists · 6 months", exact: true })).toBeFocused();
		// Moved before When you listen, as it shows before Esc is pressed.
		await expect.poll(() => h2s(page)).toEqual([
			"Top tracks this month",
			"Recently played",
			"Top artists this month",
			"Top artists · 6 months",
			"When you listen",
		]);
		await page.keyboard.press("Escape");
		await expect(bar(page)).toHaveCount(0);
		expect(await h2s(page)).toEqual([
			"Top tracks this month",
			"Recently played",
			"Top artists this month",
			"Top artists · 6 months",
			"When you listen",
		]);
	});

	test("half-width widgets pair up on a wide screen, one column on a narrow one [all sizes]", async ({
		page,
	}, info) => {
		await seedDemo(page);
		await seedLayout(page, [
			W("top-genres", "half"),
			W("top-albums", "half"),
			W("quick-links", "half"),
			W("this-week"),
		]);
		await openOverview(page);
		const genres = page.getByRole("region", { name: "Top genres", exact: true });
		const albums = page.getByRole("region", { name: "Top albums", exact: true });
		const links = page.getByRole("region", { name: "Quick links", exact: true });
		await expect(albums.getByRole("listitem").first()).toBeVisible();
		await expect(links.getByRole("link").first()).toBeVisible();
		const [g, a, l] = [await box(genres), await box(albums), await box(links)];
		if (info.project.name === "desktop") {
			// Side by side, in reading order; the third, without a partner, spans the row.
			expect(Math.abs(a.y - g.y)).toBeLessThan(2);
			expect(a.x).toBeGreaterThan(g.x + g.width);
			expect(l.width).toBeGreaterThan(a.x + a.width - g.x - 2);
		} else {
			expect(Math.abs(a.x - g.x)).toBeLessThan(2);
			// As far apart as any two widgets, on the page's first row too.
			expect(a.y - (g.y + g.height)).toBeCloseTo(l.y - (a.y + a.height), 0);
			expect(a.y - (g.y + g.height)).toBeGreaterThanOrEqual(40);
		}
		expect(l.y).toBeGreaterThan(Math.max(g.y + g.height, a.y + a.height) - 1);
		// Nothing pushes the page sideways.
		expect(await page.locator("#main").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
		await noSeriousA11y(page, `half-width widgets (${info.project.name})`);
	});

	test("the key stats make room for their values at the largest interface size", async ({ page }) => {
		await seedDemo(page, { uiScale: 1.5 });
		await openOverview(page);
		const tiles = page.getByRole("region", { name: "Key stats" }).locator(".card");
		await expect(tiles).toHaveCount(4);
		await expect(tiles.first()).toContainText(/\d+ h/);
		// Two across: four would leave "The Analog Signals" a few letters.
		const [first, third] = [await box(tiles.nth(0)), await box(tiles.nth(2))];
		expect(third.y).toBeGreaterThan(first.y + first.height);
	});

	test("in the narrower half of a row, the nudge to import keeps its words on readable lines", async ({ page }) => {
		await mockSpotify(page, { empty: true });
		await seedLayout(page, [W("top-genres", "half"), W("on-this-day", "half")]);
		await page.goto("/");
		const nudge = page.getByRole("region", { name: "On this day", exact: true }).locator(".card");
		await expect(nudge.getByRole("link", { name: "Import history" })).toBeVisible();
		for (const width of [1280, 1366, 1536, 1920]) {
			await page.setViewportSize({ width, height: 900 });
			// Beside the icon and the button, the words would be down to a couple a line.
			expect((await box(nudge.getByRole("paragraph"))).width, `the nudge's words at ${width} px`).toBeGreaterThan(240);
		}
	});

	test("the playing song's card shows all of its controls at half width, whichever half [all sizes]", async ({
		page,
	}, info) => {
		await seedDemo(page);
		await seedLayout(page, [W("now-playing", "half"), W("top-albums", "half")]);
		await openOverview(page);
		const card = page.getByRole("main").locator(".card").filter({ has: page.getByRole("slider", { name: "Seek" }) });
		const controls = async (at: string) => {
			const edge = await box(card);
			for (const name of ["Shuffle", "Previous", "Next", "Repeat"]) {
				const b = await box(card.getByRole("button", { name }));
				expect(b.x + b.width, `${name} ${at}`).toBeLessThanOrEqual(edge.x + edge.width);
				expect(b.x, `${name} ${at}`).toBeGreaterThanOrEqual(edge.x);
			}
			const seek = await box(card.getByRole("slider", { name: "Seek" }));
			expect(seek.x + seek.width, `the seek bar ${at}`).toBeLessThan(edge.x + edge.width);
			// Wide enough to aim at a place in the song.
			expect(seek.width, `the seek bar ${at}`).toBeGreaterThan(150);
		};
		await expect(card).toBeVisible();
		await controls("on the left");
		await customise(page);
		await choose(page, "Now playing", "Move down", "menuitem");
		await bar(page).getByRole("button", { name: "Done" }).click();
		const widths = info.project.name === "desktop" ? [1280, 1366, 1536, 1920] : [page.viewportSize()!.width];
		for (const width of widths) {
			await page.setViewportSize({ width, height: 900 });
			await controls(`on the right at ${width} px`);
		}
	});

	test("a widget's options are kept after a reload, and its name says them", async ({ page }) => {
		await seedDemo(page);
		await openOverview(page);
		await customise(page);
		await choose(page, "Top tracks", "Last 6 months");
		// Renamed by its period, so two of them can be told apart.
		await choose(page, "Top tracks · 6 months", "10 rows");
		await page.getByRole("button", { name: "Options for Top tracks · 6 months" }).click();
		await expect(
			page.getByRole("group", { name: "Rows" }).getByRole("menuitemradio", { name: "10 rows" }),
		).toHaveAttribute("aria-checked", "true");
		await expect(
			page.getByRole("group", { name: "Range" }).getByRole("menuitemradio", { name: "Last 6 months" }),
		).toHaveAttribute("aria-checked", "true");
		await page.keyboard.press("Escape");
		// Another Top tracks starts on a period the page doesn't show yet: 4 weeks, here.
		await addWidget(page, "Top tracks");
		await choose(page, "Top artists", "Last year");
		await page.keyboard.press("Escape");
		await expect(bar(page)).toHaveCount(0);

		const tracks = page.getByRole("table", { name: "Top tracks · 6 months" });
		await expect(tracks.getByRole("row")).toHaveCount(10);
		await page.reload();
		await expect(tracks.getByRole("row")).toHaveCount(10);
		await expect(page.getByText("Your most-played tracks over the last 6 months")).toBeVisible();
		await expect(page.getByRole("list", { name: "Top artists · 1 year" })).toBeVisible();
		expect(await h2s(page)).toEqual([
			"Top tracks · 6 months",
			"Recently played",
			"Top artists · 1 year",
			"When you listen",
			"Top tracks this month",
		]);
	});

	test("a Playlist widget plays its playlist and can show another", async ({ page }) => {
		await seedDemo(page);
		await openOverview(page);
		await customise(page);
		await bar(page).getByRole("button", { name: "Add widget" }).click();
		await gallery(page).getByRole("button", { name: "Playlist", exact: true }).click();
		const names = await playlistNames(gallery(page).getByRole("list", { name: "Your playlists" }));
		await gallery(page).getByRole("button", { name: names[0], exact: true }).click();
		await choose(page, names[0], "Choose another playlist…", "menuitem");
		const chooser = page.getByRole("dialog", { name: "Choose a playlist" });
		// The one showing is marked.
		await expect(chooser.getByRole("button", { name: names[0], exact: true })).toHaveAttribute("aria-current", "true");
		await chooser.getByRole("button", { name: names[1], exact: true }).click();
		await expect(chooser).toBeHidden();
		await expect(page.getByRole("button", { name: `Options for ${names[1]}` })).toBeFocused();
		await bar(page).getByRole("button", { name: "Done" }).click();

		const widget = page.getByRole("region", { name: names[1], exact: true });
		await expect(widget.getByRole("row").first()).toBeVisible();
		await page.reload();
		await expect(widget.getByRole("row").first()).toBeVisible();
		await expect(widget.getByRole("link", { name: "Open" })).toHaveAttribute("href", /^\/playlist\//);
		const player = page.getByRole("region", { name: "Player" });
		await widget.getByRole("button", { name: `Play ${names[1]}` }).click();
		await expect(player.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
	});

	test("a playlist chooser left with Back doesn't open by itself the next time the page is customised", async ({
		page,
	}) => {
		await seedDemo(page);
		await seedLayout(page, [W("playlist"), W("quick-links")]);
		await page.goto("/library");
		await page
			.getByRole("navigation", { name: "Main" })
			.getByRole("link", { name: "Overview", exact: true })
			.click();
		await customise(page);
		await choose(page, "Playlist", "Choose a playlist…", "menuitem");
		const chooser = page.getByRole("dialog", { name: "Choose a playlist" });
		await expect(chooser).toBeVisible();
		await page.goBack();
		await expect(page.getByRole("heading", { level: 1, name: "Library" })).toBeVisible();
		await page.goForward();
		await customise(page);
		await expect(page.getByRole("button", { name: "Options for Playlist" })).toBeVisible();
		await expect(chooser).toHaveCount(0);
	});

	test("a widget that fails is kept to itself, with Try again and Remove", async ({ page }) => {
		await seedDemo(page);
		await seedLayout(page, [W("top-tracks", "half"), W("this-week"), W("top-genres", "half")]);
		// The extra widgets' code can't be fetched (offline since start-up, a server hiccup).
		await page.route(/\/assets\/extraWidgets-[\w-]+\.js$/, (route) => route.abort());
		await openOverview(page);
		const week = page.getByRole("region", { name: "This week", exact: true });
		const genres = page.getByRole("region", { name: "Top genres", exact: true });
		await expect(week.getByRole("alert")).toContainText("Part of the app couldn't be downloaded.");
		await expect(genres.getByRole("alert")).toBeVisible();
		// The rest of the page and the app carry on.
		await expect(page.getByRole("table", { name: "Top tracks this month" }).getByRole("row").first()).toBeVisible();
		await expect(page.getByRole("region", { name: "Player" })).toBeVisible();
		await noSeriousA11y(page, "a failed widget");

		await page.unroute(/\/assets\/extraWidgets-[\w-]+\.js$/);
		await week.getByRole("button", { name: "Try again" }).click();
		await expect(week.getByText("Listening time", { exact: true })).toBeVisible();
		await genres.getByRole("button", { name: "Remove from Overview" }).click();
		await expect(genres).toHaveCount(0);
		await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
		expect(await h2s(page)).toEqual(["Top tracks this month", "This week"]);
	});

	test("an Overview with no widgets says how to get them back", async ({ page }) => {
		const errors = trackErrors(page);
		await seedDemo(page);
		await seedLayout(page, []);
		await openOverview(page);
		await expect(page.getByRole("heading", { name: "Nothing on your Overview" })).toBeVisible();
		await noSeriousA11y(page, "empty Overview");

		await page.getByRole("main").getByRole("button", { name: "Customise", exact: true }).last().click();
		await expect(bar(page).getByRole("heading", { name: "Customising Overview" })).toBeFocused();
		await expect(page.getByText("Nothing on your Overview")).toBeVisible();
		await addWidget(page, "Quick links");
		await page.keyboard.press("Escape");
		await expect(page.getByRole("region", { name: "Quick links", exact: true })).toBeVisible();
		await page.evaluate(() => {
			localStorage.setItem("ss.layout", JSON.stringify({ state: { overview: [] }, version: 1 }));
		});
		await page.reload();
		await page.getByRole("button", { name: "Restore default" }).click();
		await expect(page.getByRole("region", { name: "Key stats" })).toBeVisible();
		expect(await h2s(page)).toEqual([
			"Top tracks this month",
			"Recently played",
			"Top artists this month",
			"When you listen",
		]);
		expect(errors).toEqual([]);
	});
});
