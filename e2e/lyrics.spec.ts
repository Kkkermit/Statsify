import { expect, test, type Page } from "@playwright/test";
import { box, delayAnswers, holdAnswers, noSeriousA11y, openPage, playerBar, seedDemo, sidewaysScroll, trackErrors, visit } from "./helpers";
import { mockSpotify } from "./mock-spotify";
import { contrastBehind } from "./pixels";

/** Lyrics. The fake player is paused at 0:30, on "one two three" (word-synced) or "Sing it from the top". */

const FULL_MOTION = { motion: "full" };
const activeLine = (page: Page) => page.locator('.lyric-line[data-status="active"]');
/** Word states on the current line: 0 not yet, 1 being sung, 2 sung. */
const wordStates = (page: Page) =>
	activeLine(page)
		.locator("[data-w]")
		.evaluateAll((els) => els.map((e) => e.getAttribute("data-s") ?? "0").join(""));

/** The Lyrics page fills the scrolling area, which doesn't scroll. */
async function expectFillsMain(page: Page) {
	const fit = await page.evaluate(() => {
		const main = document.getElementById("main")!;
		const view = main.firstElementChild!.getBoundingClientRect();
		const area = main.getBoundingClientRect();
		return { top: view.top - area.top, side: area.right - view.right, bottom: area.bottom - view.bottom, overflow: main.scrollHeight - main.clientHeight };
	});
	expect(Math.abs(fit.top), "space above the page").toBeLessThanOrEqual(1);
	expect(Math.abs(fit.side), "space beside the page").toBeLessThanOrEqual(1);
	expect(Math.abs(fit.bottom), "space between the page and the player bar").toBeLessThanOrEqual(1);
	expect(fit.overflow, "the page scrolls").toBeLessThanOrEqual(1);
}

test.describe("lyrics", () => {
	test("word-synced lyrics light up the exact word being sung", async ({ page }) => {
		const errors = trackErrors(page);
		await mockSpotify(page, { lyrics: "word", settings: FULL_MOTION });
		await page.goto("/lyrics");
		await expect(page.locator("header").getByText("Word-synced")).toBeVisible();
		await expect(activeLine(page)).toHaveText("one two three");
		await expect.poll(() => wordStates(page)).toBe("000");
		await expect(page.locator('.lyric-line[data-status="past"]').last()).toHaveText("Warm up the room");

		// Paused, the clock moves only with these nudges.
		const sooner = page.getByRole("button", { name: "Show lyrics sooner" });
		for (let i = 0; i < 5; i++) await sooner.click();
		await expect(page.getByRole("group", { name: "Lyrics timing" })).toContainText("0.5 s sooner");
		await expect.poll(() => wordStates(page)).toBe("100");
		const fill = () => activeLine(page).locator("[data-w]").first().evaluate((e) => getComputedStyle(e).getPropertyValue("--p").trim());
		expect(await fill()).toBe("0.500");

		for (let i = 0; i < 10; i++) await sooner.click();
		await expect.poll(() => wordStates(page)).toBe("210");

		const later = page.getByRole("button", { name: "Show lyrics later" });
		for (let i = 0; i < 20; i++) await later.click();
		await expect(page.getByRole("group", { name: "Lyrics timing" })).toContainText("0.5 s later");
		await expect(activeLine(page)).toHaveText("Warm up the room");

		await page.getByRole("button", { name: /^Lyrics timing: .* Reset$/ }).click();
		await expect(activeLine(page)).toHaveText("one two three");
		await expect.poll(() => wordStates(page)).toBe("000");
		expect(errors).toEqual([]);
	});

	test("stays in time with the song while it plays", async ({ page }) => {
		const log = await mockSpotify(page, { lyrics: "word", clocked: true, settings: FULL_MOTION });
		await page.goto("/lyrics");
		await expect(activeLine(page)).toHaveText("one two three");
		await playerBar(page).getByRole("button", { name: "Play", exact: true }).click();

		/** Where the song is in the first frame where `fn` holds. */
		const when = async (fn: () => boolean) => {
			await page.waitForFunction(fn, undefined, { polling: "raf", timeout: 10_000 });
			return log.position();
		};
		const twoStarts = await when(() => document.querySelectorAll('.lyric-line[data-status="active"] [data-w]')[1]?.getAttribute("data-s") === "1");
		const lineTwo = await when(() => document.querySelector('.lyric-line[data-status="active"]')?.textContent === "four five six");
		const sixStarts = await when(() => document.querySelectorAll('.lyric-line[data-status="active"] [data-w]')[2]?.getAttribute("data-s") === "1");
		// The app leads by about 0.1 s on purpose.
		for (const [label, at, expected] of [
			["two", twoStarts, 31_000],
			["line 2", lineTwo, 34_000],
			["six", sixStarts, 36_000],
		] as const) {
			expect(Math.abs(at - expected), `${label} lit at ${at}`).toBeLessThan(250);
		}
		// The whole line is sung for only one second, which a poll on a busy machine can miss.
		await when(() => {
			const words = document.querySelectorAll('.lyric-line[data-status="active"] [data-w]');
			return words.length === 3 && [...words].every((w) => w.getAttribute("data-s") === "2");
		});
	});

	test("a word that has just been sung keeps its colour as the next word starts", async ({ page }) => {
		await mockSpotify(page, { lyrics: "word", clocked: true, settings: FULL_MOTION });
		await page.goto("/lyrics");
		await expect(activeLine(page)).toHaveText("one two three");
		await playerBar(page).getByRole("button", { name: "Play", exact: true }).click();
		// Its colour in every frame from the moment it finishes.
		const samples = await page.evaluate(
			() =>
				new Promise<string[]>((resolve) => {
					const out: string[] = [];
					const tick = () => {
						const words = document.querySelectorAll<HTMLElement>('.lyric-line[data-status="active"] [data-w]');
						const one = words[0];
						if (one?.dataset.s === "2") out.push(getComputedStyle(one).color);
						if (out.length >= 20) resolve(out);
						else requestAnimationFrame(tick);
					};
					requestAnimationFrame(tick);
				}),
		);
		expect(new Set(samples).size, samples.join(" | ")).toBe(1);
		const [sung, singing] = await activeLine(page)
			.locator("[data-w]")
			.evaluateAll((els) => els.slice(0, 2).map((e) => ({ color: getComputedStyle(e).color, transition: getComputedStyle(e).transitionProperty, s: e.getAttribute("data-s") })));
		expect(sung.s).toBe("2");
		expect(sung.transition).not.toMatch(/\bcolor\b|\ball\b/);
		expect(singing.s).toBe("1");
		expect(singing.color).toBe(sung.color);
		// Its lift moves every frame, and a transition would start over each time.
		expect(singing.transition).not.toMatch(/\btransform\b|\ball\b/);
	});

	test("selecting a line in the Now Playing card plays from there", async ({ page }) => {
		const log = await mockSpotify(page, { lyrics: "line" });
		await page.goto("/now-playing");
		const card = page.getByRole("region", { name: "Lyrics" });
		await expect(card.locator('.lyric-line[data-status="active"]')).toHaveText("Sing it from the top");
		await card.getByRole("button", { name: "And a third to follow" }).click();
		await expect.poll(() => log.requests.some((r) => r.method === "PUT" && r.path === "/me/player/seek?position_ms=38000")).toBe(true);
		await expect(card.locator('.lyric-line[data-status="active"]')).toHaveText("And a third to follow");
	});

	test("selecting a line plays from there", async ({ page }) => {
		const log = await mockSpotify(page, { lyrics: "line" });
		await page.goto("/lyrics");
		await expect(activeLine(page)).toHaveText("Sing it from the top");
		await page.getByRole("button", { name: "And a third to follow" }).click();
		await expect(activeLine(page)).toHaveText("And a third to follow");
		await expect.poll(() => log.requests.some((r) => r.method === "PUT" && r.path === "/me/player/seek?position_ms=38000")).toBe(true);
		await expect(page.locator("header").getByText("Synced", { exact: true })).toBeVisible();
	});

	test("selecting a line plays from where it's sung when the timing has been nudged", async ({ page }) => {
		const log = await mockSpotify(page, { lyrics: "line", settings: { lyricsOffsetMs: -500 } });
		await page.goto("/lyrics");
		for (let i = 0; i < 2; i++) await page.getByRole("button", { name: "Show lyrics later" }).click();
		await page.getByRole("button", { name: "And a third to follow" }).click();
		await expect.poll(() => log.position()).toBe(38_700);
		await expect(activeLine(page)).toHaveText("And a third to follow");
	});

	test("a nudge belongs to its song; other songs keep the default", async ({ page }) => {
		// Clocked, the next song starts at 0:00, so Previous goes back to this one.
		await mockSpotify(page, { lyrics: "word", clocked: true });
		await page.goto("/lyrics");
		const timing = page.getByRole("group", { name: "Lyrics timing" });
		await expect(timing).toContainText("In time");
		for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "Show lyrics sooner" }).click();
		await expect(timing).toContainText("0.3 s sooner");

		const player = playerBar(page);
		await player.getByRole("button", { name: "Next", exact: true }).click();
		await expect(timing).toContainText("In time");
		await player.getByRole("button", { name: "Previous", exact: true }).click();
		await expect(timing).toContainText("0.3 s sooner");

		await page.reload();
		await expect(timing).toContainText("0.3 s sooner");
		await page.goto("/settings");
		await expect(page.getByRole("slider", { name: "Default lyrics timing" })).toBeVisible();
	});

	test("a line reached with the keyboard stays where it is, while a click on one plays it", async ({ page }) => {
		await mockSpotify(page, { lyrics: "line" });
		await page.goto("/lyrics");
		await expect(activeLine(page)).toHaveText("Sing it from the top");
		await page.getByRole("region", { name: "Lyrics" }).focus();
		await page.keyboard.press("Tab");
		await expect(page.getByRole("button", { name: "Back to current line" })).toBeVisible();
		await page.getByRole("button", { name: "And a third to follow" }).click();
		await expect(page.getByRole("button", { name: "Back to current line" })).toBeHidden();
	});

	test("scrolling away stops following until you come back", async ({ page }) => {
		await mockSpotify(page, { lyrics: "line" });
		await page.goto("/lyrics");
		await expect(activeLine(page)).toHaveText("Sing it from the top");
		const region = page.getByRole("region", { name: "Lyrics" });
		await region.hover();
		await page.mouse.wheel(0, 900);
		const back = page.getByRole("button", { name: "Back to current line" });
		await expect(back).toBeVisible();
		await back.click();
		await expect(back).toBeHidden();
		await expect(activeLine(page)).toBeInViewport();
	});

	test("asks LRCLIB once per song, with only the song's details, then uses the cache", async ({ page }) => {
		const log = await mockSpotify(page, { lyrics: "line" });
		await page.goto("/lyrics");
		await expect(activeLine(page)).toHaveText("Sing it from the top");
		expect(log.lyricsRequests).toHaveLength(1);
		const [req] = log.lyricsRequests;
		expect(req.path).toBe("/api/get");
		expect(Object.keys(req.params).sort()).toEqual(["album_name", "artist_name", "duration", "track_name"]);
		expect(req.params).toMatchObject({ track_name: "Track 1", artist_name: "Artist 1", duration: "120" });
		expect(req.client).toMatch(/^Statsify \d+\.\d+\.\d+ \(https:\/\/github\.com\//);
		expect(req.auth).toBeNull();
		expect(req.cookie).toBeNull();

		await page.reload();
		await expect(activeLine(page)).toHaveText("Sing it from the top");
		expect(log.lyricsRequests).toHaveLength(1);
	});

	test("shows the next song's lyrics after a skip", async ({ page }) => {
		const log = await mockSpotify(page, { lyrics: "line" });
		await page.goto("/lyrics");
		await expect(page.getByRole("heading", { level: 1 })).toHaveText("Track 1");
		await playerBar(page).getByRole("button", { name: "Next", exact: true }).click();
		await expect(page.getByRole("heading", { level: 1 })).not.toHaveText("Track 1");
		await expect(activeLine(page)).toHaveText("Sing it from the top");
		expect(new Set(log.lyricsRequests.map((r) => r.params.track_name)).size).toBe(2);
	});

	test("plain lyrics say they aren't synced, and offer no timing", async ({ page }) => {
		const errors = trackErrors(page);
		await mockSpotify(page, { lyrics: "plain" });
		await page.goto("/lyrics");
		await expect(page.getByText("These lyrics aren't synced to the song.")).toBeVisible();
		await expect(page.getByText("And a third to follow")).toBeVisible();
		await expect(page.locator("header").getByText("Not synced")).toBeVisible();
		await expect(page.getByRole("group", { name: "Lyrics timing" })).toHaveCount(0);
		expect(errors).toEqual([]);
	});

	test("instrumental tracks say so", async ({ page }) => {
		await mockSpotify(page, { lyrics: "instrumental" });
		await page.goto("/lyrics");
		await expect(page.getByRole("heading", { name: "Instrumental" })).toBeVisible();
	});

	test("songs without lyrics explain why and link to LRCLIB", async ({ page }) => {
		const log = await mockSpotify(page, { lyrics: "missing" });
		await page.goto("/lyrics");
		await expect(page.getByRole("heading", { name: "No lyrics for this song yet" })).toBeVisible();
		await expect(page.getByRole("button", { name: "Add them on LRCLIB" })).toBeVisible();
		// /get, /get with a cleaned title, then /search.
		expect(log.lyricsRequests.map((r) => r.path)).toEqual(["/api/get", "/api/get", "/api/search"]);
		await noSeriousA11y(page, "lyrics missing");
	});

	test("a failed lookup can be retried", async ({ page }) => {
		await mockSpotify(page, { lyrics: "line", lyricsFailures: 1 });
		await page.goto("/lyrics");
		const alert = page.getByRole("alert").filter({ hasText: "Couldn't load the lyrics" });
		await expect(alert).toBeVisible();
		await expect(alert).toContainText("The lyrics service isn't working right now.");
		await alert.getByRole("button", { name: "Try again" }).click();
		await expect(activeLine(page)).toHaveText("Sing it from the top");
	});

	test("a busy lyrics service is retried automatically", async ({ page }) => {
		const log = await mockSpotify(page, { lyrics: "line", lyricsBusy: 1 });
		await page.goto("/lyrics");
		await expect(page.getByRole("status", { name: "Loading lyrics" })).toBeVisible();
		await expect(activeLine(page)).toHaveText("Sing it from the top");
		expect(log.lyricsRequests.length).toBe(2);
	});

	test("lyrics can be turned off, and nothing is looked up while they are", async ({ page }) => {
		const log = await mockSpotify(page, { lyrics: "line", settings: { lyrics: false } });
		await page.goto("/lyrics");
		await expect(page.getByRole("heading", { name: "Lyrics are turned off" })).toBeVisible();
		await expect(page.getByText(/sends the song's title, artist, album and length/)).toBeVisible();
		expect(log.lyricsRequests).toHaveLength(0);
		await page.getByRole("button", { name: "Turn on lyrics" }).click();
		await expect(activeLine(page)).toHaveText("Sing it from the top");

		await page.goto("/settings");
		const toggle = page.getByRole("switch", { name: "Show lyrics" });
		await expect(toggle).toBeChecked();
		await toggle.click();
		await expect(toggle).not.toBeChecked();
	});

	test("nothing playing", async ({ page }) => {
		await mockSpotify(page, { empty: true });
		await page.goto("/lyrics");
		await expect(page.getByRole("heading", { name: "Nothing is playing" })).toBeVisible();
		// Only the heading says it.
		await expect(page.locator("#main header").getByText("Lyrics", { exact: true })).toHaveCount(1);
	});

	test("on a small phone a lyrics note taller than the space scrolls, its button in reach", async ({ page }) => {
		await page.setViewportSize({ width: 320, height: 568 });
		await mockSpotify(page, { lyrics: "line", settings: { lyrics: false } });
		await page.goto("/lyrics");
		const turnOn = page.getByRole("button", { name: "Turn on lyrics" });
		await expect(page.getByRole("heading", { name: "Lyrics are turned off" })).toBeVisible();
		await page.getByRole("heading", { name: "Lyrics are turned off" }).hover();
		await page.mouse.wheel(0, 600);
		await expect(turnOn).toBeInViewport({ ratio: 1 });
		await turnOn.click();
		await expect(activeLine(page)).toHaveText("Sing it from the top");
	});

	test("the header is as tall while the song and its lyrics are on their way, so nothing under it moves [all sizes]", async ({ page }) => {
		await mockSpotify(page, { lyrics: "line" });
		const playerAnswers = await holdAnswers(page, "https://api.spotify.com/v1/me/player?**");
		const lyricsAnswer = await holdAnswers(page, "https://lrclib.net/**");
		await page.goto("/lyrics");
		const header = page.locator("#main header");
		const height = async () => (await box(header)).height;
		await expect(header.getByRole("heading", { level: 1, name: "Lyrics" })).toBeVisible();
		const loading = await height();
		playerAnswers();
		await expect(header.getByRole("heading", { level: 1, name: "Track 1" })).toBeVisible();
		const song = await height();
		lyricsAnswer();
		await expect(header.getByRole("group", { name: "Lyrics timing" })).toBeVisible();
		expect([loading, song]).toEqual([await height(), await height()]);
	});

	test("a short window (a phone on its side, 200 % zoom) keeps the header to one slim row", async ({ page }) => {
		await page.setViewportSize({ width: 683, height: 384 });
		await mockSpotify(page, { lyrics: "word" });
		await page.goto("/lyrics");
		await expect(activeLine(page)).toHaveText("one two three");
		const header = page.locator("#main header");
		await expect(header.getByRole("group", { name: "Lyrics timing" })).toBeVisible();
		await expect(header.getByRole("button", { name: "Full-screen lyrics" })).toBeVisible();
		expect((await box(header)).height).toBeLessThanOrEqual(72);
		// Room for several lines of lyrics.
		const shown = await page.getByRole("region", { name: "Lyrics" }).evaluate((el) => {
			const r = el.getBoundingClientRect();
			const main = document.getElementById("main")!;
			const m = main.getBoundingClientRect();
			return { height: Math.min(r.bottom, m.bottom) - Math.max(r.top, m.top), overflow: main.scrollHeight - main.clientHeight };
		});
		expect(shown.height).toBeGreaterThanOrEqual(150);
		expect(shown.overflow).toBeLessThanOrEqual(1);

		// Wider, the kind of lyrics shows too. The song's name gives way, not the badge.
		await page.setViewportSize({ width: 844, height: 390 });
		const badge = header.getByText("Word-synced", { exact: true });
		await expect(badge).toBeVisible();
		// On one line.
		expect(await badge.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);
		expect((await box(header)).height).toBeLessThanOrEqual(72);
	});

	test("at 400 % zoom the page scrolls: the song has its name, and a line reached with the keyboard is whole in view", async ({ page }) => {
		await page.setViewportSize({ width: 320, height: 256 });
		await mockSpotify(page, { lyrics: "line" });
		await page.goto("/lyrics");
		await expect(activeLine(page)).toHaveText("Sing it from the top");
		expect((await box(page.getByRole("heading", { level: 1, name: "Track 1" }))).width).toBeGreaterThanOrEqual(160);
		const line = page.getByRole("button", { name: "And a third to follow" });
		await line.focus();
		await expect(line).toBeInViewport({ ratio: 0.99 });
	});

	test("on a phone a lyrics note sits in the middle of the space, as Nothing is playing does", async ({ page }) => {
		await page.setViewportSize({ width: 390, height: 844 });
		await mockSpotify(page, { lyrics: "instrumental" });
		await page.goto("/lyrics");
		const heading = page.getByRole("heading", { name: "Instrumental" });
		await expect(heading).toBeVisible();
		const [note, area] = await Promise.all([
			heading.boundingBox(),
			page.evaluate(() => {
				const header = document.querySelector("#main header")!.getBoundingClientRect();
				const main = document.getElementById("main")!.getBoundingClientRect();
				return { top: header.bottom, bottom: main.bottom };
			}),
		]);
		const middle = (area.top + area.bottom) / 2;
		expect(Math.abs(note!.y + note!.height / 2 - middle)).toBeLessThan(80);
	});

	test("the Lyrics page's small text keeps its contrast over the blurred cover", async ({ page }) => {
		await seedDemo(page, { motion: "reduced" });
		await page.goto("/lyrics");
		await expect(activeLine(page)).toBeVisible();
		await expect.poll(() => page.getByTestId("lyrics-backdrop").evaluate((img) => (img as HTMLImageElement).complete)).toBe(true);
		await page.waitForTimeout(300);
		const header = page.locator("#main header");
		expect(await contrastBehind(page, header.getByText("Lyrics", { exact: true }))).toBeGreaterThanOrEqual(4.5);
		expect(await contrastBehind(page, header.locator("p").last())).toBeGreaterThanOrEqual(4.5);
	});

	test("hostile lyrics are shown as plain text", async ({ page }) => {
		const errors = trackErrors(page);
		await mockSpotify(page, { lyrics: "hostile" });
		await page.goto("/lyrics");
		await expect(page.locator(".lyric-line").first()).toBeVisible();
		await expect(page.getByText(`<img src=x onerror="window.__xss=1">`)).toBeVisible();
		expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
		expect(await page.locator(".lyrics img, .lyrics script").count()).toBe(0);
		expect(errors).toEqual([]);
	});

	test("the player bar button and the L key open and close lyrics", async ({ page }) => {
		await mockSpotify(page, { lyrics: "line" });
		await visit(page);
		const button = playerBar(page).getByRole("button", { name: "Lyrics" }).last();
		await button.click();
		await expect(page).toHaveURL(/\/lyrics$/);
		await expect(button).toHaveAttribute("aria-pressed", "true");
		await button.click();
		await expect(page).toHaveURL(/\/$/);
		await page.locator("body").press("l");
		await expect(page).toHaveURL(/\/lyrics$/);
		await page.locator("body").press("l");
		await expect(page).toHaveURL(/\/$/);
	});

	test("a double-click on the lyrics button opens lyrics, and closes them back to the page they were opened from", async ({ page }) => {
		await mockSpotify(page, { lyrics: "line" });
		await page.goto("/library");
		await openPage(page, "Insights");
		await expect(page).toHaveURL(/\/insights$/);
		// A slow connection: the page before stays on show while the first click's page downloads.
		await delayAnswers(page, /\/assets\/Lyrics-/, 400);
		const button = playerBar(page).getByRole("button", { name: "Lyrics" }).last();
		await button.dblclick();
		await expect(button).toHaveAttribute("aria-pressed", "true");
		await page.keyboard.press("l");
		await expect(page).toHaveURL(/\/insights$/);
		await page.keyboard.press("l");
		await expect(button).toHaveAttribute("aria-pressed", "true");
		await button.dblclick();
		await expect(button).toHaveAttribute("aria-pressed", "false");
		await expect(page).toHaveURL(/\/insights$/);
	});

	test("the page's background reaches the player bar and the right edge, and the page itself doesn't scroll [all sizes]", async ({ page }) => {
		await mockSpotify(page, { lyrics: "missing" });
		await page.goto("/lyrics");
		await expect(page.getByRole("heading", { name: "No lyrics for this song yet" })).toBeVisible();
		await expectFillsMain(page);
	});

	test("synced lyrics scroll inside the page, under its header, in a page that fills the space [all sizes]", async ({ page }) => {
		await mockSpotify(page, { lyrics: "line" });
		await page.goto("/lyrics");
		await expect(activeLine(page)).toHaveText("Sing it from the top");
		await expectFillsMain(page);
		await expect(activeLine(page)).toBeInViewport();
		await expect(page.getByRole("heading", { level: 1 })).toBeInViewport();
		const scroller = page.locator(".lyrics-scroller");
		expect(await scroller.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
	});

	test("Now Playing shows the current lines and links to full lyrics [all sizes]", async ({ page }) => {
		const errors = trackErrors(page);
		await mockSpotify(page, { lyrics: "line" });
		await page.goto("/now-playing");
		const card = page.getByRole("region", { name: "Lyrics" });
		await expect(card.locator('.lyric-line[data-status="active"]')).toHaveText("Sing it from the top");
		await card.scrollIntoViewIfNeeded();
		await expect(card.locator('.lyric-line[data-status="active"]')).toBeInViewport({ ratio: 0.9 });
		await noSeriousA11y(page, "now playing with lyrics");
		await card.getByRole("link", { name: "Full lyrics" }).click();
		await expect(page).toHaveURL(/\/lyrics$/);
		await expect(activeLine(page)).toHaveText("Sing it from the top");
		await noSeriousA11y(page, "lyrics");
		expect(await sidewaysScroll(page)).toBeLessThanOrEqual(1);
		expect(errors).toEqual([]);
	});
});
