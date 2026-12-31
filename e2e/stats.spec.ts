import { expect, test, type Locator, type Page } from "@playwright/test";
import { fakeDesktop } from "./fake-desktop";
import type { PlayRow } from "./fake-history";
import { box, enterDemo, historyFile, noSeriousA11y, openPage, seedDemo, settled, sidewaysScroll, trackErrors } from "./helpers";
import { mockSpotify } from "./mock-spotify";
import { webApiError } from "./respond";

/** The stats and history pages: charts, rankings and the details sheet, at every size and while loading or failing. */

/** The elements inside `root` matching `selector` whose text is cut short. */
const cutShort = (root: Locator, selector: string) =>
	root.evaluate(
		(el, sel) =>
			Array.from(el.querySelectorAll<HTMLElement>(sel))
				.filter((e) => e.getClientRects().length > 0)
				.map((e) => ({ text: e.textContent, cut: e.scrollWidth > e.clientWidth + 1 }))
				.filter((e) => e.cut),
		selector,
	);

/** The labels inside `root` whose text matches `pattern`: how many, which wrap and which overlap. */
const labelLayout = (root: Locator, pattern: string) =>
	root.evaluate((el, source) => {
		const re = new RegExp(source);
		const leaves = Array.from(el.querySelectorAll<HTMLElement>("*")).filter(
			(e) => e.children.length === 0 && re.test(e.textContent?.trim() ?? "") && e.getClientRects().length > 0,
		);
		const boxes = leaves.map((e) => {
			const range = document.createRange();
			range.selectNodeContents(e);
			return {
				text: e.textContent,
				lines: new Set(Array.from(range.getClientRects()).map((r) => Math.round(r.top))).size,
				box: e.getBoundingClientRect(),
			};
		});
		const overlaps = boxes.flatMap((a, i) =>
			boxes
				.slice(i + 1)
				.filter(
					(b) =>
						a.box.right > b.box.left + 1 &&
						b.box.right > a.box.left + 1 &&
						a.box.bottom > b.box.top + 1 &&
						b.box.bottom > a.box.top + 1,
				)
				.map((b) => `${a.text} / ${b.text}`),
		);
		return { count: boxes.length, wrapped: boxes.filter((b) => b.lines > 1).map((b) => b.text), overlaps };
	}, pattern);

async function openStreams(page: Page, range = "1m") {
	await enterDemo(page, `/streams?range=${range}`);
	await settled(page);
}

test("rankings sort every way, remember the choice, and open details [all sizes]", async ({ page }) => {
	const errors = trackErrors(page);
	await enterDemo(page, "/streams?range=1y");
	await settled(page);
	const rankings = page.getByRole("region", { name: /Your songs/ });
	await expect(rankings).toBeVisible();
	await page.getByRole("radio", { name: "Artists" }).click();
	await page.getByLabel("Sort by").selectOption("streams-asc");
	await settled(page);
	const list = page.getByRole("list", { name: /Your artists, fewest streams/ });
	const counts = await list.getByRole("button").evaluateAll((els) => els.map((e) => Number(/: ([\d,]+) streams?/.exec(e.getAttribute("aria-label") ?? "")?.[1].replace(/,/g, "") ?? NaN)));
	expect(counts.length).toBeGreaterThan(3);
	expect(counts).toEqual([...counts].sort((a, b) => a - b));

	await page.getByPlaceholder("Filter artists").fill("zzzz-nothing");
	await expect(page.getByText(/No artists match/)).toBeVisible();
	await page.getByRole("button", { name: "Clear filter" }).click();

	await page.reload();
	await settled(page);
	await expect(page.getByLabel("Sort by")).toHaveValue("streams-asc");
	await expect(page.getByRole("radio", { name: "Artists" })).toHaveAttribute("aria-checked", "true");

	await page.getByLabel("Sort by").selectOption("streams");
	await settled(page);
	await page.getByRole("list", { name: /Your artists, most streams/ }).getByRole("button").first().click();
	const dialog = page.getByRole("dialog");
	await expect(dialog.getByText("Artist", { exact: true })).toBeVisible();
	for (const label of ["Streams", "Listening time", "Rank by streams", "First listened", "Last listened"]) await expect(dialog.getByText(label, { exact: true })).toBeVisible();
	await expect(dialog.getByText(/^Past year:/).first()).toBeVisible();
	// Into one of the artist's songs, and back.
	await dialog.getByRole("list", { name: "Top songs" }).getByRole("button").first().click();
	await expect(dialog.getByText("Song", { exact: true })).toBeVisible();
	await expect(dialog.getByRole("heading", { name: "Recent plays" })).toBeVisible();
	await noSeriousA11y(page, "song details");
	await dialog.getByRole("button", { name: "Back" }).click();
	await expect(dialog.getByText("Artist", { exact: true })).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(dialog).toBeHidden();
	expect(errors).toEqual([]);
});

test("a range restored from the address is selected where you can see it [all sizes]", async ({ page }) => {
	await enterDemo(page, "/streams?range=custom&from=2026-03-01&to=2026-03-31");
	const group = page.getByRole("radiogroup", { name: "Time range" });
	const custom = group.getByRole("radio", { name: "Custom" });
	await expect(custom).toHaveAttribute("aria-checked", "true");
	await expect
		.poll(async () => {
			const [g, c] = await Promise.all([group.boundingBox(), custom.boundingBox()]);
			return Boolean(g && c && c.x >= g.x - 1 && c.x + c.width <= g.x + g.width + 1);
		})
		.toBe(true);
});

test("the detail sheet shows whole dates, years included [all sizes]", async ({ page }) => {
	await enterDemo(page, "/streams?range=1m");
	await page.getByRole("region", { name: /your songs/i }).getByRole("button").filter({ hasText: /\w/ }).first().click();
	const dialog = page.getByRole("dialog");
	await expect(dialog.getByText("First listened", { exact: true })).toBeVisible();
	const stats = dialog.getByRole("region", { name: "All-time stats" });
	await expect(stats).toContainText(/First listened\s*\w{3} \d{1,2}, 20\d\d/);
	expect(await cutShort(stats, "p")).toEqual([]);
});

test("song, artist and album names keep their room in the rankings [all sizes]", async ({ page }) => {
	await openStreams(page);
	const rankings = page.getByRole("region", { name: "Your songs" });
	await expect(rankings.getByRole("listitem").first()).toBeVisible();
	expect(await cutShort(rankings, "li:nth-child(-n+5) [data-row-button] > span:first-child")).toEqual([]);
	const width = await rankings
		.locator("li [data-row-button]")
		.first()
		.evaluate((el) => el.clientWidth);
	expect(width).toBeGreaterThan(120);
});

test("a 320 px phone keeps room for each play's song name, and every figure in the detail sheet", async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 568 });
	await openStreams(page);
	const plays = page.getByRole("region", { name: "Every play" });
	await expect(plays.getByRole("button").first()).toBeVisible();
	expect(await cutShort(plays, "li:nth-child(-n+6) button p:first-child")).toEqual([]);
	// The time a play ended is under its name.
	await expect(plays.getByRole("listitem").first().locator("time:visible")).toHaveText(/\d:\d\d/);

	// The rankings put the figure under the name.
	const rankings = page.getByRole("region", { name: "Your songs" });
	expect(await cutShort(rankings, "li:nth-child(-n+5) [data-row-button] > span:first-child")).toEqual([]);
	await expect(rankings.getByRole("listitem").first()).toContainText(/\d+ streams?/);

	await rankings.locator("[data-row-button]").first().click();
	const stats = page.getByRole("dialog").getByRole("region", { name: "All-time stats" });
	await expect(stats).toContainText("Skip rate");
	expect(await cutShort(stats, "p")).toEqual([]);
});

test("chart axes keep each label on one line, apart from the next, on a phone", async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 568 });
	await openStreams(page, "1w");
	const chart = page.getByRole("region", { name: /^Streams · / });
	const days = await labelLayout(chart, "^[A-Z][a-z]{2} \\d{1,2}$");
	expect(days.count).toBeGreaterThan(1);
	expect(days.wrapped).toEqual([]);
	expect(days.overlaps).toEqual([]);

	await openPage(page, "Overview");
	const clock = page.getByRole("region", { name: "Listening time by hour of day" });
	const hours = await labelLayout(clock, "^\\d{1,2} (AM|PM)$");
	expect(hours.count).toBeGreaterThan(1);
	expect(hours.wrapped).toEqual([]);
	expect(hours.overlaps).toEqual([]);
});

test("column charts say how much and which period isn't over, apart from each other at 320 px and on a laptop", async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 568 });
	await openStreams(page, "1w");
	const week = page.getByRole("img", { name: /^Streams per day/ });
	await expect(week).toContainText("so far");
	for (const [path, name] of [
		["/streams?range=1w", /^Streams per day/],
		["/streams?range=1m", /^Streams per day/],
		["/streams?range=all", /^Streams per/],
		["/insights", /^Listening by day of week/],
		["/insights", /^New artists per month/],
		["/top/genres?range=all_time", /^Listening per year/],
		["/top/genres", /^Top tracks by release decade/],
	] as const) {
		await page.goto(path);
		await settled(page);
		const chart = page.getByRole("img", { name });
		for (const [width, height] of [
			[320, 568],
			[1366, 768],
		]) {
			await page.setViewportSize({ width, height });
			await expect(chart).toHaveText(/\d/);
			const words = await labelLayout(chart, "\\S");
			expect(words.overlaps, `${path} ${name} at ${width} px`).toEqual([]);
			expect(words.wrapped).toEqual([]);
		}
	}
	// A laptop has room for the figure above each of the seven days.
	await page.goto("/streams?range=1w");
	await settled(page);
	const days = await page.getByRole("img", { name: /^Streams per day/ }).locator("p, span").allTextContents();
	expect(days.filter((text) => /^\d+$/.test(text)).length).toBeGreaterThan(4);
});

test("month axes say the year the way a day axis can't be mistaken for", async ({ page }) => {
	await enterDemo(page, "/insights");
	await settled(page);
	const discovery = page.getByRole("region", { name: "New artists per month" });
	const months = await labelLayout(discovery, "^[A-Z][a-z]{2} ’\\d\\d$");
	expect(months.count).toBeGreaterThan(1);
	// "Oct 23" would read as the 23rd of October.
	expect((await labelLayout(discovery, "^[A-Z][a-z]{2} \\d\\d$")).count).toBe(0);
});

test("Insights on a phone: the calendar opens on the latest weeks, hours and dates stay whole, favourites keep their names", async ({
	page,
}) => {
	await page.setViewportSize({ width: 375, height: 667 });
	await enterDemo(page, "/insights");
	await settled(page);
	const calendar = page.getByRole("region", { name: /^Listening calendar\. Use the arrow keys/ });
	await expect
		.poll(() => calendar.evaluate((el) => el.scrollWidth - el.clientWidth - el.scrollLeft))
		.toBeLessThanOrEqual(2);
	expect(await calendar.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
	// Named or not, every day of the week is the same distance from the next.
	const days = await calendar.evaluate((el) =>
		[...el.querySelectorAll("[data-day]")].slice(1, 200).map((day) => day.getBoundingClientRect().top),
	);
	const rows = [...new Set(days.map(Math.round))].sort((a, b) => a - b);
	const gaps = rows.slice(1).map((top, i) => top - rows[i]);
	expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThanOrEqual(1);

	const week = page.getByRole("region", { name: "When you listen" });
	const ranges = await labelLayout(week, "^(\\w+s, )?\\d{1,2} (AM|PM)–\\d{1,2} (AM|PM)$");
	expect(ranges.count).toBeGreaterThan(0);
	expect(ranges.wrapped).toEqual([]);

	const forgotten = page.getByRole("region", { name: "Forgotten favourites" });
	expect(await cutShort(forgotten, "li:nth-child(-n+5) button > span:nth-child(2) > span:first-child")).toEqual([]);
});

test("the heatmap marks empty hours and can be read by keyboard; the calendar opens a day", async ({ page }) => {
	const errors = trackErrors(page);
	await enterDemo(page, "/insights");
	const heat = page.getByRole("region", { name: /Listening by day of the week and hour/ });
	await heat.scrollIntoViewIfNeeded();
	await expect(page.getByText("Busiest hour:")).toBeVisible();
	await heat.focus();
	await page.keyboard.press("ArrowRight");
	await expect(page.locator("p[aria-live]").filter({ hasText: /day, \d/ }).first()).toBeVisible();

	const calendar = page.getByRole("region", { name: /Listening calendar\. Use the arrow keys/ });
	await calendar.scrollIntoViewIfNeeded();
	await expect(page.getByText(/of \d[\d,]* days with listening/)).toBeVisible();
	await calendar.focus();
	await page.keyboard.press("Enter");
	await expect(page).toHaveURL(/\/streams\?range=custom&from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}/);
	const url = new URL(page.url());
	expect(url.searchParams.get("from")).toBe(url.searchParams.get("to"));
	await noSeriousA11y(page, "streams for one day");
	expect(errors).toEqual([]);
});

test("Insights top lists show pictures and open details", async ({ page }) => {
	await enterDemo(page, "/insights");
	await settled(page);
	const artists = page.getByRole("list", { name: "Top artists" });
	await artists.scrollIntoViewIfNeeded();
	await expect(artists.locator("img").first()).toBeVisible();
	await expect(page.getByRole("list", { name: "Top albums" }).locator("img").first()).toBeVisible();
	await artists.getByRole("button").first().click();
	await expect(page.getByRole("dialog").getByText("Artist", { exact: true })).toBeVisible();
});

test("the long-tail charts say what they list", async ({ page }) => {
	await seedDemo(page);
	await page.goto("/insights");
	await settled(page);
	const once = page.getByRole("region", { name: "Played just once" });
	await expect(once).toContainText("Songs you played once in this period");
	await expect(once).not.toContainText(/\b1 artists\b/);
	await expect(page.getByRole("region", { name: "Most skipped" })).toContainText(/\d+% of \d+ plays?/);
});

test("the listening heatmap fits a tablet either way up, and a laptop with the queue beside it, totals included", async ({ page }) => {
	await seedDemo(page, { queueOpen: true });
	for (const [width, height] of [
		[768, 1024],
		[820, 1180],
		[1024, 768],
		[1280, 800],
	]) {
		await page.setViewportSize({ width, height });
		await page.goto("/insights");
		const hours = page.getByRole("region", { name: /^Listening by day of the week and hour/ });
		await expect(hours.getByText("Total", { exact: true })).toBeVisible();
		expect(await hours.evaluate((el) => el.scrollWidth - el.clientWidth), `at ${width} px`).toBeLessThanOrEqual(0);
	}
});

test("the listening heatmap keeps each day's total on one line", async ({ page }) => {
	// 46 Mondays with an hour each and one with eleven minutes: the longest total not given in days.
	const monday = Date.UTC(2024, 0, 1, 12);
	const plays = Array.from(
		{ length: 47 },
		(_, i): PlayRow => [monday + i * 7 * 86_400_000, i ? 3_600_000 : 660_000, "Song", "Band", "LP", null, 32, "Windows", "GB", null, null],
	);
	await fakeDesktop(page, { history: { me: plays } });
	await mockSpotify(page, { empty: true });
	await page.goto("/insights");
	const heatmap = page.getByRole("region", { name: "When you listen", exact: true });
	await expect(heatmap.getByText("46 h 11 min", { exact: true })).toBeVisible();
	expect(await labelLayout(heatmap, "^46 h 11 min$")).toEqual({ count: 1, wrapped: [], overlaps: [] });
});

/** Insights on 24 December 2025, with a little listening then and the most on 10 January. */
async function openCalendar(page: Page) {
	await page.clock.setFixedTime(Date.UTC(2025, 11, 24, 12));
	const play = (when: string, ms: number): PlayRow => [Date.parse(when), ms, "Song", "Band", "LP", null, 32, "Windows", "GB", null, null];
	await fakeDesktop(page, {
		history: {
			me: [
				play("2025-01-10T12:00:00Z", 4 * 3_600_000),
				play("2025-12-23T10:00:00Z", 3_600_000),
				play("2025-12-24T10:00:00Z", 1_800_000),
			],
		},
	});
	await mockSpotify(page, { empty: true });
	await page.goto("/insights");
	await settled(page);
	return page.getByRole("region", { name: /^Listening calendar\. Use the arrow keys/ });
}

test("the calendar's day names stay whole when the arrow keys reach its last week", async ({ page }) => {
	const calendar = await openCalendar(page);
	await calendar.focus();
	await page.keyboard.press("End");
	await expect(calendar.locator("[data-day].ring-2")).toBeInViewport();
	for (const key of ["ArrowUp", "ArrowDown", "ArrowDown", "ArrowUp"]) await page.keyboard.press(key);
	expect(await calendar.evaluate((el) => el.scrollLeft)).toBe(0);
});

test("a day of the calendar opens on the first click where the calendar scrolls sideways", async ({ page }) => {
	await page.setViewportSize({ width: 700, height: 800 });
	const calendar = await openCalendar(page);
	// It opens on the latest weeks; the best day, where the keyboard starts, is months out of view.
	await calendar.locator(`[data-day="${Date.UTC(2025, 11, 23) / 86_400_000}"]`).click();
	await expect(page).toHaveURL(/\/streams\?range=custom&from=2025-12-23&to=2025-12-23$/);
});

test("pointing at a chart, or tapping it, says what is there, and a tap's answer stays [all sizes]", async ({ page, hasTouch }) => {
	const point = async (chart: Locator, x: number, y: number) => {
		await chart.scrollIntoViewIfNeeded();
		const b = await box(chart);
		const at = [b.x + b.width * x, b.y + b.height * y] as const;
		await (hasTouch ? page.touchscreen.tap(...at) : page.mouse.move(...at));
	};
	await enterDemo(page, "/insights");
	await settled(page);
	const overTime = page.getByRole("region", { name: "Listening over time" });
	await point(overTime.getByRole("img"), 0.5, 0.5);
	await expect(overTime.getByRole("status")).toHaveText(/^[A-Z][a-z]+ \d{4}: \d+ [dh]\b/);

	// The hour tapped, not the busiest one, which is where the keyboard starts.
	const week = page.getByRole("region", { name: "When you listen", exact: true });
	await point(week.locator('[data-cell="0-3"]'), 0.5, 0.5);
	await expect(week.locator("p[aria-live]")).toContainText("Monday, 3 AM–4 AM");

	await page.goto("/streams?range=1m");
	await settled(page);
	const streams = page.getByRole("region", { name: "Streams · Past month" });
	await point(streams.getByRole("img"), 0.02, 0.5);
	await expect(streams.getByRole("status")).toHaveText(/^[A-Z][a-z]{2}, [A-Z][a-z]{2} \d+ · .*: \d+ streams?$/);
});

test("the top lists are of one width, and a lone Top albums takes its whole row, whatever the sidebars leave", async ({ page }) => {
	await seedDemo(page, { queueOpen: true, motion: "reduced" });
	const list = (name: string) => box(page.getByRole("region", { name, exact: true }));
	// Two columns beside the slim sidebar and beside the full one; one, with the queue open too.
	for (const [width, columns] of [
		[900, 2],
		[1100, 2],
		[1280, 1],
	]) {
		await page.setViewportSize({ width, height: 900 });
		await page.goto("/insights");
		await settled(page);
		const [artists, tracks, albums] = [await list("Top artists"), await list("Top tracks"), await list("Top albums")];
		expect(tracks.y === artists.y ? 2 : 1, `columns at ${width} px`).toBe(columns);
		expect(Math.abs(artists.width - tracks.width), `${width} px`).toBeLessThan(2);
		expect(Math.abs(albums.x + albums.width - tracks.x - tracks.width), `${width} px`).toBeLessThan(2);
	}
});

test("a taste profile's songs keep their names readable, whatever the sidebars leave", async ({ page }) => {
	await seedDemo(page, { queueOpen: true, motion: "reduced" });
	// The full sidebar alone, then the queue open too.
	for (const width of [1024, 1366]) {
		await page.setViewportSize({ width, height: 900 });
		await page.goto("/insights?tab=taste");
		const song = page.getByRole("table", { name: "On the rise" }).getByRole("row").first().getByRole("cell").nth(1);
		expect((await box(song)).width, `${width} px`).toBeGreaterThan(120);
	}
});

test("Import lines up the saved history's figures, row by row", async ({ page }) => {
	await enterDemo(page, "/import");
	const figures = page.getByRole("definition");
	await expect(figures).toHaveCount(8);
	const bottoms = await figures.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().bottom)));
	const lefts = await figures.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().left)));
	// Figures in the same row share a baseline.
	for (let i = 1; i < bottoms.length; i++)
		if (lefts[i] > lefts[i - 1]) expect(Math.abs(bottoms[i] - bottoms[i - 1]), `figure ${i + 1}`).toBeLessThanOrEqual(1);
});

test("a phone shows two figures to a row, whole, and the Overview's first ones without scrolling", async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 740 });
	await enterDemo(page, "/");
	await settled(page);
	const keyStats = page.getByRole("region", { name: "Key stats" });
	for (const label of ["Listening time", "Streams"])
		await expect(keyStats.locator(".card").filter({ hasText: label })).toBeInViewport({ ratio: 1 });

	await page.goto("/top/artists");
	const artist = await page.locator('#main a[href^="/artist/"]').first().getAttribute("href");
	for (const [path, region] of [
		["/", "Key stats"],
		["/insights", "Summary"],
		["/top/genres?range=all_time", "All-time summary"],
		["/streams?range=all", "Totals"],
		[artist!, /^You and /],
	] as const) {
		await page.goto(path);
		await settled(page);
		const tiles = page.getByRole("region", { name: region }).locator(".card");
		await expect(tiles.nth(3)).toBeVisible();
		for (const width of [320, 360]) {
			await page.setViewportSize({ width, height: 740 });
			const figures = await tiles.evaluateAll((cards) =>
				cards.slice(0, 4).map((card) => ({
					y: Math.round(card.getBoundingClientRect().y),
					cut: Array.from(card.querySelectorAll<HTMLElement>("p, p *"))
						// Words only for screen readers are a pixel wide.
						.filter((e) => e.clientWidth > 1 && getComputedStyle(e).overflow !== "visible" && e.scrollHeight > e.clientHeight + 2)
						.map((e) => e.textContent),
				})),
			);
			const inARow = figures.map((tile) => figures.filter((other) => other.y === tile.y).length);
			expect(Math.max(...inARow), `${path} at ${width} px`).toBe(2);
			expect(figures.flatMap((tile) => tile.cut), `${path} at ${width} px`).toEqual([]);
			expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
		}
	}
});

test("the now-playing card's controls line up with its text [all sizes]", async ({ page }) => {
	await enterDemo(page, "/");
	const main = page.locator("#main");
	const title = main.getByRole("heading", { level: 2 }).first();
	const shuffle = main.getByRole("button", { name: "Shuffle" }).first();
	const repeat = main.getByRole("button", { name: /^Repeat/ }).first();
	await expect(shuffle).toBeVisible();
	const [t, s, r] = await Promise.all([box(title), box(shuffle), box(repeat)]);
	const cover = await box(main.getByRole("link", { name: "Open now playing" }));
	if (s.x < cover.x + cover.width) {
		// On a phone, under the cover and the title, centred over the seek bar.
		const seek = await box(main.getByRole("slider", { name: "Seek" }).first());
		expect(s.y).toBeGreaterThanOrEqual(cover.y + cover.height);
		expect(Math.abs((s.x + r.x + r.width) / 2 - (seek.x + seek.width / 2))).toBeLessThan(8);
	} else {
		// Beside the cover, starting where the text does, but for the button's own padding.
		expect(Math.abs(s.x - t.x)).toBeLessThan(16);
	}
});

test("Overview's two song lists sit side by side only when both have room", async ({ page }) => {
	const boxes = async () => ({
		tracks: await box(page.getByRole("region", { name: "Top tracks this month" })),
		recent: await box(page.getByRole("region", { name: "Recently played" })),
	});
	await seedDemo(page, { uiScale: 1.5 });
	await page.goto("/");
	await expect(page.getByRole("table", { name: "Recently played" })).toBeVisible();
	// At the largest interface size, one list is under the other.
	let { tracks, recent } = await boxes();
	expect(recent.y).toBeGreaterThanOrEqual(tracks.y + tracks.height - 1);

	await page.evaluate(() => {
		const s = JSON.parse(localStorage.getItem("ss.settings")!);
		s.state.uiScale = 1;
		localStorage.setItem("ss.settings", JSON.stringify(s));
	});
	await page.reload();
	await expect(page.getByRole("table", { name: "Recently played" })).toBeVisible();
	({ tracks, recent } = await boxes());
	expect(Math.abs(recent.y - tracks.y)).toBeLessThan(2);
});

test("the Delete history dialog fits a 320 px phone, even at the largest interface size", async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 568 });
	await seedDemo(page, { uiScale: 1.5 });
	await page.goto("/import");
	await page.getByRole("button", { name: "Delete history" }).click();
	const dialog = page.getByRole("dialog", { name: "Delete your saved history?" });
	await expect(dialog).toBeVisible();
	const d = await box(dialog);
	for (const name of ["Cancel", "Delete"]) {
		const b = await box(dialog.getByRole("button", { name, exact: true }));
		expect(b.x, name).toBeGreaterThanOrEqual(d.x);
		expect(b.x + b.width, name).toBeLessThanOrEqual(d.x + d.width);
	}
	expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
	expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
});

test.describe("signed in", () => {
	test("the listening clock waits for recently played, and says when it couldn't load", async ({ page }) => {
		const errors = trackErrors(page);
		await mockSpotify(page, { latency: 2500 });
		await page.goto("/");
		const clock = page.getByRole("region", { name: "Listening time by hour of day" });
		await expect(clock.getByRole("status", { name: "Loading" })).toBeVisible();
		await expect(clock).not.toContainText("No listening data yet");
		// The loading cards make one row, as tall as the cards that replace it.
		const artists = page.getByRole("region", { name: "Top artists this month" });
		const loading = await box(artists.getByRole("status", { name: "Loading" }));
		await expect(artists.getByRole("list", { name: "Top artists this month" })).toBeVisible({ timeout: 15_000 });
		const loaded = await box(artists.getByRole("list", { name: "Top artists this month" }));
		expect(Math.abs(loading.height - loaded.height)).toBeLessThan(40);
		expect(errors).toEqual([]);
	});

	test("a failed recently played is an error with a retry, not an empty clock", async ({ page }) => {
		await mockSpotify(page, { fail: { "/me/player/recently-played": 500 } });
		await page.goto("/");
		const clock = page.getByRole("region", { name: "Listening time by hour of day" });
		await expect(clock.getByRole("alert")).toBeVisible({ timeout: 20_000 });
		await expect(clock.getByRole("button", { name: "Try again" })).toBeVisible();
		await expect(clock).not.toContainText("No listening data yet");
	});

	test("cards that load in a grid keep the grid's columns", async ({ page }) => {
		await page.setViewportSize({ width: 1920, height: 1080 });
		await mockSpotify(page, { latency: 2500 });
		await page.goto("/top/artists");
		const columns = (cards: Locator) =>
			cards.evaluateAll((els) => {
				const top = Math.round(els[0].getBoundingClientRect().top);
				return els.filter((e) => Math.abs(Math.round(e.getBoundingClientRect().top) - top) < 2).length;
			});
		const main = page.locator("#main");
		const loading = main.getByRole("status", { name: "Loading" });
		await expect(loading).toBeVisible();
		const skeleton = await columns(loading.locator(":scope > div > div"));
		await expect(main.getByRole("link", { name: "Artist 1", exact: true })).toBeVisible({ timeout: 15_000 });
		const cards = await columns(main.getByRole("link", { name: /^Artist \d+$/ }));
		expect(skeleton).toBe(cards);
	});

	test("songs arrive where their placeholders were", async ({ page }) => {
		await mockSpotify(page, { latency: 2500 });
		for (const [path, table] of [
			["/top/tracks", "Top tracks"],
			["/recent", /^Played /],
		] as const) {
			await page.goto(path);
			const loading = page.locator("#main").getByRole("status", { name: "Loading songs" });
			await expect(loading).toBeVisible();
			const before = await box(loading);
			const songs = page.getByRole("table", { name: table }).first();
			await expect(songs).toBeVisible({ timeout: 15_000 });
			const after = await box(songs);
			expect(Math.abs(after.y - before.y), path).toBeLessThan(8);
		}
	});

	test("with reduced motion, a page is where it stays from its first frame", async ({ page }) => {
		// The fake's settings ask for reduced motion. Read as the heading is added, before a frame is
		// drawn: an entrance cut to 1 ms still shows its first keyframe for one frame.
		await mockSpotify(page);
		await page.addInitScript(() => {
			new MutationObserver((_, observer) => {
				const heading = document.querySelector("#main h1");
				if (!heading) return;
				observer.disconnect();
				const top = heading.getBoundingClientRect().top;
				Object.assign(window, { firstFrame: { top, seen: heading.checkVisibility({ opacityProperty: true }) } });
			}).observe(document, { childList: true, subtree: true });
		});
		await page.goto("/recent");
		const heading = page.getByRole("heading", { level: 1, name: "Recently played" });
		await expect(heading).toBeVisible();
		const first = await page.evaluate(
			() => (window as unknown as { firstFrame: { top: number; seen: boolean } }).firstFrame,
		);
		expect(first.seen).toBe(true);
		expect(Math.abs(first.top - (await box(heading)).y)).toBeLessThan(1);
	});

	test("Insights doesn't ask for an import before it knows there's no history", async ({ page }) => {
		await mockSpotify(page, { latency: 2500 });
		await page.goto("/insights");
		await expect(page.getByRole("heading", { level: 1, name: "Insights" })).toBeVisible();
		// The history is kept per account, and Spotify hasn't said who is signed in yet.
		await expect(page.getByRole("status", { name: "Loading your history" })).toBeVisible();
		await expect(page.getByText("Unlock the full picture")).toHaveCount(0);
		await expect(page.getByText("So far these are only the plays Statsify saved.")).toBeVisible({ timeout: 20_000 });
	});

	test("a saved log opened by its address isn't called empty before it has opened", async ({ page }) => {
		await mockSpotify(page, { latency: 2500 });
		await page.goto("/recent?view=log");
		await expect(page.getByRole("heading", { level: 1, name: "Recently played" })).toBeVisible();
		await expect(page.getByRole("main").getByRole("status", { name: "Loading" })).toBeVisible();
		await expect(page.getByText("Your saved log is empty")).toHaveCount(0);
		await expect(page.getByRole("table", { name: "Most recent 300 plays" })).toBeVisible({ timeout: 20_000 });
	});

	test("offline, the history pages say so with a retry instead of loading for ever", async ({ page }) => {
		await mockSpotify(page, { offline: true });
		await page.goto("/streams");
		const alert = page
			.locator("#main")
			.getByRole("alert")
			.filter({ hasText: /offline/i });
		await expect(alert).toBeVisible({ timeout: 30_000 });
		await expect(alert.getByRole("button", { name: "Try again" })).toBeVisible();

		await openPage(page, "Import history");
		await expect(page.getByRole("button", { name: "Choose files" })).toBeDisabled();
		await expect(page.getByText("can't reach Spotify to check which account you're signed in to")).toBeVisible({
			timeout: 30_000,
		});
	});

	test("an account not on the app's user list hears so at the top of the Overview, and is in once it's added", async ({ page }) => {
		await mockSpotify(page);
		let listed = false;
		await page.route("https://api.spotify.com/v1/**", (route) =>
			listed ? route.fallback() : webApiError(route, 403, "User not registered in the Developer Dashboard"),
		);
		await page.goto("/");
		const why = page.getByRole("main").getByRole("alert").first();
		await expect(why).toContainText("Your Spotify account isn't on this app's list yet");
		await expect(why).toBeInViewport({ ratio: 1 });
		await expect(why.getByRole("button", { name: "Open the dashboard" })).toBeVisible();
		listed = true;
		await why.getByRole("button", { name: "Try again" }).click();
		await expect(page.getByRole("heading", { level: 1, name: /Test$/ })).toBeVisible();
		await expect(page.getByText("isn't on this app's list")).toHaveCount(0);
		await expect(page.getByText("Track 1", { exact: true }).first()).toBeVisible();
	});

	test("Import history says an account isn't on the app's user list, rather than blaming the connection", async ({ page }) => {
		await mockSpotify(page);
		await page.route("https://api.spotify.com/v1/**", (route) =>
			webApiError(route, 403, "User not registered in the Developer Dashboard"),
		);
		await page.goto("/import");
		await expect(page.getByRole("button", { name: "Choose files" })).toBeDisabled();
		const why = page.getByRole("main").getByRole("alert").filter({ hasText: "which account you're signed in to" });
		await expect(why).toContainText("User Management", { timeout: 20_000 });
		await expect(why).not.toContainText("can't reach Spotify");
	});

	test("Top genres gives an empty account one explanation, not zeros", async ({ page }) => {
		await mockSpotify(page, { empty: true });
		await page.goto("/top/genres");
		const main = page.locator("#main");
		await expect(main.getByText("Not enough listening yet")).toBeVisible();
		await expect(main.getByText("0 artists in 0 songs")).toHaveCount(0);
		await expect(main.getByText("0:00", { exact: true })).toHaveCount(0);
	});

	test("an empty Overview keeps its notes compact inside their sections", async ({ page }) => {
		await mockSpotify(page, { empty: true });
		await page.goto("/");
		const note = page
			.getByRole("region", { name: "Top tracks this month" })
			.getByRole("heading", { name: "Not enough listening yet" });
		await expect(note).toBeVisible();
		// An empty state with a page to itself has 56 px.
		expect(await note.evaluate((el) => getComputedStyle(el.parentElement!).paddingTop)).toBe("32px");
	});

	test("Top genres shows an error when the top tracks fail", async ({ page }) => {
		await mockSpotify(page, { fail: { "/me/top/tracks": 500 } });
		await page.goto("/top/genres");
		const alert = page.getByRole("alert").filter({ hasText: /spotify had a problem/i });
		await expect(alert).toBeVisible({ timeout: 20_000 });
		await expect(page.getByText("No release dates available.")).toHaveCount(0);
	});
});

test("the saved log gives each song its room on a 320 px phone", async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 568 });
	await enterDemo(page, "/recent");
	await page.getByRole("radio", { name: /^Saved log/ }).click();
	const table = page.getByRole("table", { name: "Most recent 300 plays in your saved log" });
	await expect(table.getByRole("row").nth(1)).toBeVisible();
	expect(await cutShort(table, "tbody tr:nth-child(-n+6) td:first-child button")).toEqual([]);
	// The When column has no room here, so the time is under the song.
	await expect(table.getByRole("row").nth(1).getByText(/, \d+:\d\d [AP]M$/).filter({ visible: true })).toHaveCount(1);
	expect(await cutShort(table, "tbody tr:nth-last-child(-n+6) td:first-child p:last-child")).toEqual([]);
});

test("the import summary keeps a file's name readable on a 320 px phone", async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 568 });
	await mockSpotify(page, { empty: true });
	await page.goto("/import");
	await page
		.locator('input[type="file"]')
		.setInputFiles({ ...historyFile(1), name: "Streaming_History_Audio_2024-2026_0.json" });
	const file = page.getByRole("cell", { name: "Streaming_History_Audio_2024-2026_0.json" });
	await expect(file).toBeVisible();
	// Two or three lines, not twenty of two letters.
	expect((await box(file)).height).toBeLessThan(100);
	expect(await sidewaysScroll(page)).toBeLessThanOrEqual(1);
});

test("All time on Top charts adds up the whole history, and songs open their stats", async ({ page }) => {
	await enterDemo(page, "/top/tracks");
	await page.getByRole("radio", { name: /All time/ }).click();
	await expect(page.getByText(/Everything from your first listen on/)).toBeVisible();
	const summary = page.getByRole("region", { name: "All-time summary" });
	for (const label of [
		"Streams",
		"Listening time",
		"Different songs",
		"Days listened",
		"First listened",
		"Last listened",
		"Longest streak",
		"Top genre",
	])
		await expect(summary.getByText(label, { exact: true })).toBeVisible();
	await expect(page.getByRole("heading", { name: "Your songs" })).toBeVisible();
	await page.getByRole("link", { name: "Genres & eras" }).click();
	await expect(page.getByRole("list", { name: "Top genres all time" }).getByRole("listitem").first()).toBeVisible({ timeout: 15_000 });
	await noSeriousA11y(page, "all time genres");

	await page.goto("/recent");
	await page.getByRole("table").first().getByRole("button", { name: /^(?!Play|Pause|More)/ }).first().click();
	await expect(page.getByRole("dialog").getByText("Song", { exact: true })).toBeVisible();
	await expect(page.getByRole("dialog").getByText("First listened", { exact: true })).toBeVisible();
});
