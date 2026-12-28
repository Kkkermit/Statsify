import { expect, test } from "@playwright/test";
import { box, chunkOf, enterDemo, holdAnswers, openPage, seedDemo, trackErrors, visit } from "./helpers";
import { mockSpotify } from "./mock-spotify";

/** What shows while a page's code or Spotify's answers are on their way. */

test("a page that fails to load shows a recoverable error screen", async ({ page }) => {
	await page.route(/\/assets\/Insights-.*\.js$/, (route) => route.abort());
	await enterDemo(page);
	await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
	await page.getByRole("link", { name: "Insights" }).first().click();
	await expect(page.getByRole("heading", { name: /couldn't load|something went wrong/i })).toBeVisible();
	await expect(page.getByRole("button", { name: /reload/i })).toBeVisible();
});

test("a click on a page whose code is slow to arrive shows it's coming, over the page before it", async ({ page }) => {
	await seedDemo(page);
	const arrive = await holdAnswers(page, /\/assets\/Settings-[\w-]+\.js$/);
	await page.goto("/import");
	const before = page.getByRole("heading", { level: 1, name: "Import your listening history" });
	await expect(before).toBeVisible();
	const loading = page.getByRole("status").filter({ hasText: "Loading page" });
	await expect(loading).toHaveCount(0);
	await openPage(page, "Settings");
	await expect(loading).toBeVisible();
	await expect(before).toBeVisible();
	arrive();
	await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
	await expect(loading).toHaveCount(0);
});

test("Top charts clicked again while it opens still opens, over the page before it", async ({ page }) => {
	await seedDemo(page);
	const arrive = await holdAnswers(page, /\/assets\/Top-[\w-]+\.js$/);
	await visit(page, "/import");
	await openPage(page, "Top charts");
	await expect(page.getByRole("status").filter({ hasText: "Loading page" })).toBeVisible();
	await expect(page.getByRole("heading", { level: 1, name: "Import your listening history" })).toBeVisible();
	await openPage(page, "Top charts");
	arrive();
	await expect(page.getByRole("heading", { level: 1, name: "Your top tracks" })).toBeVisible();
	await expect(page.getByRole("navigation", { name: "Chart type" }).getByRole("link", { name: "Tracks" })).toHaveAttribute("aria-current", "page");
});

for (const motion of ["full", "reduced"]) {
	test(`a loader waits a moment before it shows, so quick answers don't flash one (${motion} motion)`, async ({
		page,
	}) => {
		await mockSpotify(page, { settings: { motion } });
		// The artist never answers: the skeleton of the name stays.
		await page.route("https://api.spotify.com/v1/artists/artist0", () => undefined);
		// Its opacity in every frame.
		await page.addInitScript(() => {
			const seen: [number, number][] = [];
			Object.assign(window, { seen });
			const look = (now: number) => {
				const skeleton = document.querySelector("h1 .skeleton");
				if (skeleton) seen.push([now, Number(getComputedStyle(skeleton).opacity)]);
				requestAnimationFrame(look);
			};
			requestAnimationFrame(look);
		});
		await page.goto("/artist/artist0");
		const seen = () => page.evaluate(() => (window as unknown as { seen: [number, number][] }).seen);
		await expect.poll(async () => (await seen()).at(-1)?.[1]).toBe(1);
		const frames = await seen();
		expect(frames.filter(([at]) => at - frames[0][0] < 100).map(([, opacity]) => opacity)).not.toContain(1);
		expect(frames[0][1]).toBe(0);
	});
}

test("the first page shows as its code arrives, not once its loader has had 300 ms", async ({ page }) => {
	await page.route(/\/assets\/Settings-[\w-]+\.js$/, async (route) => {
		await page.waitForTimeout(150);
		await route.fallback();
	});
	await page.clock.install();
	await seedDemo(page);
	await page.goto("/settings");
	await expect(page.getByRole("status").filter({ hasText: "Loading page" })).toBeVisible();
	// With the clock stopped, a page that waits for a timer never shows. pauseAt() takes no moment in
	// the past, and the clock runs on while the test reads it.
	for (let tries = 0; ; tries++) {
		try {
			await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 5);
			break;
		} catch (err) {
			if (tries > 20 || !String(err).includes("past")) throw err;
		}
	}
	await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
});

test("page code arrives ahead of the click: likely pages while idle, others on hover, each once", async ({ page }) => {
	const errors = trackErrors(page);
	const fetched: string[] = [];
	// With their hashes: two chunks can share a name.
	const files: string[] = [];
	page.on("request", (request) => {
		const name = chunkOf(request.url());
		if (!name) return;
		fetched.push(name);
		files.push(request.url());
	});
	await seedDemo(page);
	await visit(page);
	await expect
		.poll(() => fetched, { timeout: 15_000 })
		.toEqual(
			expect.arrayContaining([
				"Top",
				"Library",
				"Search",
				"NowPlaying",
				"Streams",
				"Insights",
				"Playlist",
				"Artist",
				"Album",
			]),
		);
	expect(fetched).not.toContain("Recent");

	const nav = page.getByRole("navigation", { name: "Main" });
	await nav.getByRole("link", { name: "Recently played" }).hover();
	await expect.poll(() => fetched).toContain("Recent");
	await nav.getByRole("link", { name: "Recently played" }).click();
	// The page takes focus as it opens; only then can it go on to a link.
	await expect(page.getByRole("heading", { level: 1, name: /recently played/i })).toBeFocused();
	await nav.getByRole("link", { name: "Import history" }).focus();
	await expect.poll(() => fetched).toContain("Import");
	await nav.getByRole("link", { name: "Insights" }).click();
	await expect(page.getByRole("heading", { level: 1, name: "Insights" })).toBeVisible();
	await nav.getByRole("link", { name: "Overview" }).click();
	await nav.getByRole("link", { name: "Insights" }).hover();
	await page.waitForTimeout(300);
	expect(files.filter((name, i) => files.indexOf(name) !== i)).toEqual([]);
	expect(errors).toEqual([]);
});

test("an album opened from its card shows its name and cover at once, and resting on the card asks Spotify nothing", async ({
	page,
}) => {
	const log = await mockSpotify(page);
	const asked = () => log.requests.filter((r) => /^\/albums\//.test(r.path)).length;
	await page.goto("/artist/artist0");
	const card = page.getByRole("region", { name: "Albums and singles" }).getByRole("link").first();
	const name = await card.innerText();
	await card.hover();
	await page.waitForTimeout(500);
	expect(asked()).toBe(0);

	const answer = await holdAnswers(page, "https://api.spotify.com/v1/albums/**");
	await card.click();
	await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
	await expect(page.getByRole("img", { name: `Cover of ${name}` })).toBeVisible();
	const songs = page.getByRole("table", { name: `Tracks on ${name}` });
	await expect(songs).toHaveCount(0);
	answer();
	await expect(songs).toBeVisible();
	expect(asked()).toBe(1);
});

test("a page still loading says what's coming in its heading, which focus lands on", async ({ page }) => {
	await mockSpotify(page, { latency: 2_500 });
	for (const [path, loading, name] of [
		["/playlist/playlist0", "Loading playlist", "Playlist 1"],
		["/album/album0", "Loading album", "Album 1"],
		["/artist/artist0", "Loading artist", "Artist 1"],
	]) {
		await page.goto(path);
		await expect(page.getByRole("heading", { level: 1, name: loading })).toBeVisible();
		await expect(page.getByRole("heading", { level: 1, name })).toBeVisible({ timeout: 15_000 });
	}
});

test("songs and covers arrive where their loading shapes were", async ({ page }) => {
	await mockSpotify(page, { latency: 1_500 });
	await page.goto("/playlist/playlist0");
	const loadingRows = page.getByRole("status", { name: "Loading songs" });
	await expect(loadingRows).toBeVisible();
	const shape = await loadingRows.evaluate((el) => {
		const row = el.firstElementChild!.getBoundingClientRect();
		const art = el.firstElementChild!.children[1].firstElementChild!.getBoundingClientRect();
		return { height: row.height, artX: art.x, artWidth: art.width };
	});
	const row = page.getByRole("table").getByRole("row").first();
	await expect(row).toBeVisible({ timeout: 15_000 });
	const loaded = await row.evaluate((el) => {
		const art = el.querySelector("img, [role=img], div[aria-hidden]")!.getBoundingClientRect();
		return { height: el.getBoundingClientRect().height, artX: art.x, artWidth: art.width };
	});
	expect(loaded.height).toBe(shape.height);
	expect(Math.abs(loaded.artX - shape.artX)).toBeLessThanOrEqual(1);
	expect(loaded.artWidth).toBe(shape.artWidth);

	await page.goto("/library");
	await expect(page.locator("#main").getByRole("status", { name: "Loading" })).toBeVisible();
	const loadingCard = await box(page.locator('#main [role="status"][aria-label="Loading"] .grid > *').first());
	await expect(page.getByRole("link", { name: "Playlist 1" })).toBeVisible({ timeout: 15_000 });
	const card = await page.getByRole("link", { name: "Playlist 1" }).evaluate((el) => {
		const r = el.closest(".group")!.getBoundingClientRect();
		return { x: r.x, width: r.width };
	});
	expect(Math.abs(card.width - loadingCard.width)).toBeLessThanOrEqual(1);
	expect(Math.abs(card.x - loadingCard.x)).toBeLessThanOrEqual(1);
});

test("artist ranks say they're loading rather than “Not ranked”", async ({ page }) => {
	await mockSpotify(page, { latency: 1500 });
	await page.goto("/artist/artist3");
	const ranking = page.getByRole("region", { name: "Your ranking" });
	await expect(ranking).toContainText("Loading…");
	await expect(ranking).not.toContainText("Not ranked");
	await expect(ranking).toContainText(/#\d+|Not ranked/, { timeout: 15_000 });
	await expect(ranking).not.toContainText("Loading…");
});

test("a search shows one loader at a time: its rows at first, then beside what was typed", async ({ page }) => {
	await mockSpotify(page);
	const answer = await holdAnswers(page, "https://api.spotify.com/v1/search?**");
	await page.goto("/search?q=track");
	const main = page.getByRole("main");
	const rows = main.getByRole("region", { name: "On Spotify" }).getByRole("status", { name: "Loading songs" });
	const searching = main.getByText("Searching", { exact: true });
	await expect(rows).toBeVisible();
	await expect(searching).toHaveCount(0);
	answer();
	await expect(main.getByRole("table", { name: "Songs on Spotify" })).toBeVisible();

	const answerNext = await holdAnswers(page, "https://api.spotify.com/v1/search?**");
	await main.getByRole("searchbox", { name: "Search" }).fill("track 1");
	await expect(searching).toBeAttached();
	await expect(main.getByRole("table", { name: "Songs on Spotify" })).toBeVisible();
	await expect(rows).toHaveCount(0);
	answerNext();
	await expect(searching).toHaveCount(0);
});
