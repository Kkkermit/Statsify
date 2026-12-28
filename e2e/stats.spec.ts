import { expect, test, type Locator, type Page } from "@playwright/test";
import { fakeDesktop } from "./fake-desktop";
import type { PlayRow } from "./fake-history";
import { box, enterDemo, seedDemo, settled, trackErrors } from "./helpers";
import { mockSpotify } from "./mock-spotify";

/**
 * The stats and history pages (Overview, Top charts, Streams, Insights, Import) and their charts
 * at the sizes and in the states where their layout used to give way: tablets and phones, slow
 * and failing requests, empty accounts.
 */

/** Every element matched by `selector` inside `root` shows its whole text. */
const whole = (root: Locator, selector: string) =>
	root.evaluate(
		(el, sel) =>
			Array.from(el.querySelectorAll<HTMLElement>(sel))
				.filter((e) => e.getClientRects().length > 0)
				.map((e) => ({ text: e.textContent, cut: e.scrollWidth > e.clientWidth + 1 }))
				.filter((e) => e.cut),
		selector,
	);

/** Text leaves inside `root` matching `pattern`: how many lines each takes, and whether two overlap. */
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

test("song, artist and album names keep their room in the rankings [all sizes]", async ({ page }) => {
	// Tablets used to get every column at once, which left a song's name about 50 px.
	await openStreams(page);
	const rankings = page.getByRole("region", { name: "Your songs" });
	await expect(rankings.getByRole("listitem").first()).toBeVisible();
	expect(await whole(rankings, "li:nth-child(-n+5) [data-row-button] > span:first-child")).toEqual([]);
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
	expect(await whole(plays, "li:nth-child(-n+6) button p:first-child")).toEqual([]);
	// The time a play ended moves under its name rather than disappearing.
	await expect(plays.getByRole("listitem").first().locator("time:visible")).toHaveText(/ago|\d/);

	// The rankings put the figure under the name there, rather than beside it.
	const rankings = page.getByRole("region", { name: "Your songs" });
	expect(await whole(rankings, "li:nth-child(-n+5) [data-row-button] > span:first-child")).toEqual([]);
	await expect(rankings.getByRole("listitem").first()).toContainText(/\d+ streams?/);

	await rankings.locator("[data-row-button]").first().click();
	const stats = page.getByRole("dialog").getByRole("region", { name: "All-time stats" });
	await expect(stats).toContainText("Skipped");
	expect(await whole(stats, "p")).toEqual([]);
});

test("chart axes keep each label on one line, apart from the next, on a phone", async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 568 });
	await openStreams(page, "1w");
	const chart = page.getByRole("region", { name: /^Streams · / });
	const days = await labelLayout(chart, "^[A-Z][a-z]{2} \\d{1,2}$");
	expect(days.count).toBeGreaterThan(1);
	expect(days.wrapped).toEqual([]);
	expect(days.overlaps).toEqual([]);

	await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Overview" }).click();
	const clock = page.getByRole("region", { name: "Listening clock" });
	const hours = await labelLayout(clock, "^\\d{1,2} (AM|PM)$");
	expect(hours.count).toBeGreaterThan(1);
	expect(hours.wrapped).toEqual([]);
	expect(hours.overlaps).toEqual([]);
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

	const week = page.getByRole("region", { name: "When you listen" });
	const ranges = await labelLayout(week, "^(\\w+s, )?\\d{1,2} (AM|PM)–\\d{1,2} (AM|PM)$");
	expect(ranges.count).toBeGreaterThan(0);
	expect(ranges.wrapped).toEqual([]);

	const forgotten = page.getByRole("region", { name: "Forgotten favourites" });
	expect(await whole(forgotten, "li:nth-child(-n+5) button > span:nth-child(2) > span:first-child")).toEqual([]);
});

test("the listening heatmap keeps each day's total on one line", async ({ page }) => {
	// 46 Mondays with an hour each, and one with eleven minutes: the longest a total gets before it's in days.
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
	// Its settings ask for reduced motion: the picked day grows at once.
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
		const box = (await chart.boundingBox())!;
		const at = [box.x + box.width * x, box.y + box.height * y] as const;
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
	const streams = page.getByRole("region", { name: "Streams · Last month" });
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
		await page.goto("/insights?view=taste");
		const song = page.getByRole("table", { name: "On the rise" }).getByRole("row").first().getByRole("cell").nth(1);
		// The cover, then room for a good part of the title, as on a 320 px phone.
		expect((await box(song)).width, `${width} px`).toBeGreaterThan(120);
	}
});

test("Import lines up the saved history's figures, row by row", async ({ page }) => {
	await enterDemo(page, "/import");
	const figures = page.getByRole("definition");
	await expect(figures).toHaveCount(8);
	const tops = await figures.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().bottom)));
	const lefts = await figures.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().left)));
	// Figures that share a row share a baseline, however many lines their label takes.
	for (let i = 1; i < tops.length; i++)
		if (lefts[i] > lefts[i - 1]) expect(Math.abs(tops[i] - tops[i - 1]), `figure ${i + 1}`).toBeLessThanOrEqual(1);
});

test("the now-playing card's controls line up with its text [all sizes]", async ({ page }) => {
	await enterDemo(page, "/");
	const main = page.locator("#main");
	const title = main.getByRole("heading", { level: 2 }).first();
	const shuffle = main.getByRole("button", { name: "Shuffle" }).first();
	const repeat = main.getByRole("button", { name: /^Repeat/ }).first();
	await expect(shuffle).toBeVisible();
	const [t, s, r] = await Promise.all([title.boundingBox(), shuffle.boundingBox(), repeat.boundingBox()]);
	if (!t || !s || !r) throw new Error("no boxes");
	const card = await title.evaluate((el) => getComputedStyle(el.parentElement!).justifyContent);
	if (card === "center") {
		// Under the cover (a phone), centred with the title.
		expect(Math.abs((s.x + r.x + r.width) / 2 - (t.x + t.width / 2))).toBeLessThan(40);
	} else {
		// Beside the cover, starting where the text does (the button's own padding aside).
		expect(Math.abs(s.x - t.x)).toBeLessThan(16);
	}
});

test("Overview's two song lists sit side by side only when both have room", async ({ page }) => {
	const boxes = async () => {
		const tracks = await page.getByRole("region", { name: "Top tracks this month" }).boundingBox();
		const recent = await page.getByRole("region", { name: "Recently played" }).boundingBox();
		if (!tracks || !recent) throw new Error("no boxes");
		return { tracks, recent };
	};
	await seedDemo(page, { uiScale: 1.5 });
	await page.goto("/");
	await expect(page.getByRole("table", { name: "Recently played" })).toBeVisible();
	// The largest interface size scales the page, not the window: one list under the other.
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
	const d = await dialog.boundingBox();
	for (const name of ["Cancel", "Delete"]) {
		const b = await dialog.getByRole("button", { name, exact: true }).boundingBox();
		expect(b && d && b.x >= d.x && b.x + b.width <= d.x + d.width, name).toBe(true);
	}
	expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
	expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

test.describe("signed in", () => {
	test("the listening clock waits for recently played, and says when it couldn't load", async ({ page }) => {
		const errors = trackErrors(page);
		await mockSpotify(page, { latency: 2500 });
		await page.goto("/");
		const clock = page.getByRole("region", { name: "Listening clock" });
		await expect(clock.getByRole("status", { name: "Loading" })).toBeVisible();
		await expect(clock).not.toContainText("No listening data yet");
		// Loading cards take the shelf's shape: one row, as tall as the cards that replace it.
		const artists = page.getByRole("region", { name: "Top artists this month" });
		const loading = await artists.getByRole("status", { name: "Loading" }).boundingBox();
		await expect(artists.getByRole("list", { name: "Top artists this month" })).toBeVisible({ timeout: 15_000 });
		const loaded = await artists.getByRole("list", { name: "Top artists this month" }).boundingBox();
		expect(Math.abs((loading?.height ?? 0) - (loaded?.height ?? 0))).toBeLessThan(40);
		expect(errors).toEqual([]);
	});

	test("a failed recently played is an error with a retry, not an empty clock", async ({ page }) => {
		await mockSpotify(page, { fail: { "/me/player/recently-played": 500 } });
		await page.goto("/");
		const clock = page.getByRole("region", { name: "Listening clock" });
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
			const before = await loading.boundingBox();
			const songs = page.getByRole("table", { name: table }).first();
			await expect(songs).toBeVisible({ timeout: 15_000 });
			const after = await songs.boundingBox();
			expect(Math.abs((after?.y ?? 0) - (before?.y ?? 0)), path).toBeLessThan(8);
		}
	});

	test("with reduced motion, a page is where it stays from its first frame", async ({ page }) => {
		// mockSpotify asks for reduced motion. Read as the heading is added, before a frame is drawn:
		// an entrance cut to 1 ms still showed its first keyframe until the next frame (the page
		// transparent and 12 px low), where a busy start let the placeholders above be measured.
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
		expect(Math.abs(first.top - ((await heading.boundingBox())?.y ?? 0))).toBeLessThan(1);
	});

	test("Insights doesn't ask for an import before it knows there's no history", async ({ page }) => {
		await mockSpotify(page, { latency: 2500 });
		await page.goto("/insights");
		await expect(page.getByRole("heading", { level: 1, name: "Insights" })).toBeVisible();
		// Spotify hasn't said who is signed in yet, so the history (kept per account) can't open.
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

		await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Import history" }).click();
		await expect(page.getByRole("button", { name: "Choose files" })).toBeDisabled();
		await expect(page.getByText("can't reach Spotify to check which account you're signed in to")).toBeVisible({
			timeout: 30_000,
		});
	});

	test("an account not on the app's user list hears so at the top of the Overview, and is in once it's added", async ({ page }) => {
		await mockSpotify(page);
		let listed = false;
		await page.route("https://api.spotify.com/v1/**", (route) =>
			listed
				? route.fallback()
				: route.fulfill({ status: 403, headers: { "access-control-allow-origin": "*" }, json: { error: { status: 403, message: "User not registered in the Developer Dashboard" } } }),
		);
		await page.goto("/");
		const why = page.getByRole("main").getByRole("alert").first();
		await expect(why).toContainText("Your account isn't on this app's user list");
		await expect(why).toBeInViewport({ ratio: 1 });
		await expect(why.getByRole("button", { name: "Open the dashboard" })).toBeVisible();
		listed = true;
		await why.getByRole("button", { name: "Try again" }).click();
		await expect(page.getByRole("heading", { level: 1, name: /Test$/ })).toBeVisible();
		await expect(page.getByText("user list")).toHaveCount(0);
		await expect(page.getByText("Track 1", { exact: true }).first()).toBeVisible();
	});

	test("Import history says an account isn't on the app's user list, rather than blaming the connection", async ({ page }) => {
		await mockSpotify(page);
		await page.route("https://api.spotify.com/v1/**", (route) =>
			route.fulfill({ status: 403, headers: { "access-control-allow-origin": "*" }, json: { error: { status: 403, message: "User not registered in the Developer Dashboard" } } }),
		);
		await page.goto("/import");
		await expect(page.getByRole("button", { name: "Choose files" })).toBeDisabled();
		const why = page.getByRole("main").getByRole("alert").filter({ hasText: "which account you're signed in to" });
		await expect(why).toContainText("User Management", { timeout: 20_000 });
		await expect(why).not.toContainText("can't reach Spotify");
	});

	test("Top genres: an empty account gets one explanation, not zeros; a failed list, an error", async ({ page }) => {
		await mockSpotify(page, { empty: true });
		await page.goto("/top/genres");
		const main = page.locator("#main");
		await expect(main.getByText("Not enough listening yet")).toBeVisible();
		await expect(main.getByText("0 artists in 0 tracks")).toHaveCount(0);
		await expect(main.getByText("0:00", { exact: true })).toHaveCount(0);
	});

	test("an empty Overview keeps its notes compact inside their sections", async ({ page }) => {
		await mockSpotify(page, { empty: true });
		await page.goto("/");
		const note = page
			.getByRole("region", { name: "Top tracks this month" })
			.getByRole("heading", { name: "Not enough listening yet" });
		await expect(note).toBeVisible();
		// The page-wide empty state's 56 px of padding, halved where it sits inside a section.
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
	expect(await whole(table, "tbody tr:nth-child(-n+6) td:first-child button")).toEqual([]);
	// When it was played, whole too, though the When column has no room here.
	await expect(table.getByRole("row").nth(1).getByText(/, \d+:\d\d [AP]M$/).filter({ visible: true })).toHaveCount(1);
	expect(await whole(table, "tbody tr:nth-last-child(-n+6) td:first-child p:last-child")).toEqual([]);
});

test("the import summary keeps a file's name readable on a 320 px phone", async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 568 });
	await mockSpotify(page, { empty: true });
	await page.goto("/import");
	await page.locator('input[type="file"]').setInputFiles({
		name: "Streaming_History_Audio_2024-2026_0.json",
		mimeType: "application/json",
		buffer: Buffer.from(
			JSON.stringify([
				{ ts: "2024-03-01T12:00:00Z", ms_played: 180_000, master_metadata_track_name: "Song", master_metadata_album_artist_name: "Band" },
			]),
		),
	});
	const file = page.getByRole("cell", { name: "Streaming_History_Audio_2024-2026_0.json" });
	await expect(file).toBeVisible();
	// Two or three lines, not twenty of two letters.
	expect((await file.boundingBox())!.height).toBeLessThan(100);
	expect(await page.evaluate(() => document.querySelector("main")!.scrollWidth - document.querySelector("main")!.clientWidth)).toBeLessThanOrEqual(1);
});
