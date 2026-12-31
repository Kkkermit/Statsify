import { expect, test, type Locator, type Page } from "@playwright/test";
import { fakeDesktop } from "./fake-desktop";
import {
	box,
	fullScreenPlayer,
	holdAnswers,
	noSeriousA11y,
	openFullScreenPlayer,
	overviewHeading,
	playerBar,
	seedDemo,
	settleAnimations,
	toastSaying,
	trackErrors,
	visit,
	wakePlayerControls,
} from "./helpers";
import { mockSpotify } from "./mock-spotify";
import { contrastBehind } from "./pixels";

/** The full-screen player, its views and code, and the album colours behind the app. */

const waves = (page: Page) => page.getByRole("dialog").locator("[data-renderer]");
const isFullscreen = (page: Page) => page.evaluate(() => Boolean(document.fullscreenElement));

/** The logo greens toned for a dark theme: what the waves show when there are no cover colours. */
const STAND_IN = "#266a0e,#2b6512,#11572a,#1a5b39";

/** Note every palette any waves are drawn in, from the first frame on. Call before page.goto(). */
async function recordPalettes(page: Page) {
	await page.addInitScript(() => {
		const seen: string[] = [];
		(window as unknown as { __palettes: string[] }).__palettes = seen;
		new MutationObserver((records) => {
			for (const r of records) {
				const nodes = r.type === "attributes" ? [r.target] : Array.from(r.addedNodes);
				for (const node of nodes) {
					if (!(node instanceof Element)) continue;
					const found = node.matches("[data-palette]") ? [node] : Array.from(node.querySelectorAll("[data-palette]"));
					for (const el of found) seen.push(el.getAttribute("data-palette") ?? "");
				}
			}
		}).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-palette"] });
	});
}
const palettesSeen = (page: Page) => page.evaluate(() => (window as unknown as { __palettes: string[] }).__palettes);

/** Note what the Lyrics and Both views show, from their first render on. Call before page.goto(). */
async function recordLyricsViews(page: Page) {
	await page.addInitScript(() => {
		const seen: string[] = [];
		(window as unknown as { __lyricsViews: string[] }).__lyricsViews = seen;
		new MutationObserver(() => {
			const player = document.querySelector('[role="dialog"][data-view="lyrics"], [role="dialog"][data-view="both"]');
			if (!player) return;
			const words = player.querySelector('[role="region"][aria-label="Lyrics"]');
			const loading = player.querySelector('[role="status"][aria-label="Loading lyrics"]');
			const shown = words ? "lyrics" : loading ? "loading" : "neither";
			if (shown !== seen.at(-1)) seen.push(shown);
		}).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-view"] });
	});
}
/** What they showed since this was last asked. */
const lyricsViewsSeen = (page: Page) => page.evaluate(() => (window as unknown as { __lyricsViews: string[] }).__lyricsViews.splice(0));

test.describe("full-screen player", () => {
	test("opens over the app in full screen, in the song's colours, and closes with Esc [all sizes]", async ({ page, isMobile }) => {
		const errors = trackErrors(page);
		await seedDemo(page);
		await visit(page, "/now-playing");
		const open = page.locator("#main").getByRole("button", { name: "Full-screen player" });
		await open.click();
		const dialog = page.getByRole("dialog", { name: "Full-screen player" });
		await expect(dialog).toBeVisible();
		await expect(dialog.getByRole("heading", { level: 2 })).toHaveText(await page.locator("#main h1").textContent() ?? "");
		if (!isMobile) await expect.poll(() => isFullscreen(page)).toBe(true);
		await expect(waves(page)).toHaveAttribute("data-renderer", /webgl|css/);
		await expect(waves(page)).toHaveAttribute("data-motion", "flow");
		await expect.poll(async () => (await waves(page).getAttribute("data-palette")) ?? "").not.toMatch(/^#1[0-9a-f]{5},/);

		await page.keyboard.press("Escape");
		await expect(dialog).toBeHidden();
		await expect.poll(() => isFullscreen(page)).toBe(false);
		await expect(open).toBeFocused();
		expect(errors).toEqual([]);
	});

	test("L and C switch between lyrics and cover; F opens and closes", async ({ page }) => {
		await seedDemo(page);
		await visit(page);
		await openFullScreenPlayer(page);
		await page.keyboard.press("l");
		const lyrics = page.getByRole("dialog", { name: "Full-screen lyrics" });
		await expect(lyrics).toBeVisible();
		// The demo opens on a word-synced song.
		await expect(lyrics.getByText("Word-synced")).toBeVisible();
		await expect(lyrics.locator('.lyric-line[data-status="active"], .lyric-gap[data-status="active"]')).toHaveCount(1);
		// L opens the Lyrics page elsewhere.
		await expect(page).toHaveURL(/\/$/);
		await page.keyboard.press("c");
		await expect(page.getByRole("dialog", { name: "Full-screen player" })).toBeVisible();
		await page.keyboard.press("f");
		await expect(page.getByRole("dialog")).toBeHidden();
	});

	test("the keys go on working after a click on the seek bar, there and in the app", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/now-playing");
		const clickSeekBar = async (scope: Locator) => {
			const bar = await box(scope.getByRole("slider", { name: "Seek" }));
			await page.mouse.click(bar.x + bar.width * 0.2, bar.y + bar.height / 2);
		};
		const bar = playerBar(page);
		// Focus stays on the bar: an <input>, but not one to type in.
		await clickSeekBar(bar);
		await page.keyboard.press("Space");
		await expect(bar.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
		await page.keyboard.press("f");
		const player = fullScreenPlayer(page);
		await expect(player).toHaveAttribute("data-view", "cover");
		await clickSeekBar(player);
		await page.keyboard.press("Space");
		await expect(player.getByRole("button", { name: "Play", exact: true })).toBeVisible();
		await page.keyboard.press("l");
		await expect(player).toHaveAttribute("data-view", "lyrics");
		expect(new URL(page.url()).pathname).toBe("/now-playing");
		await clickSeekBar(player);
		await page.keyboard.press("f");
		await expect(player).toHaveCount(0);
	});

	test("keeps keyboard focus inside", async ({ page }) => {
		await seedDemo(page);
		await visit(page);
		await playerBar(page).getByRole("button", { name: "Full-screen player" }).click();
		const dialog = page.getByRole("dialog", { name: "Full-screen player" });
		await expect(dialog).toBeVisible();
		for (let i = 0; i < 25; i++) {
			await page.keyboard.press("Tab");
			expect(await page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]')))).toBe(true);
		}
	});

	test("controls fade out after a few seconds and come back on movement", async ({ page }) => {
		await seedDemo(page);
		await visit(page);
		await page.locator("body").press("f");
		const dialog = page.getByRole("dialog", { name: "Full-screen player" });
		await page.mouse.move(400, 300);
		await expect(dialog).toHaveAttribute("data-idle", "true", { timeout: 6_000 });
		await expect(dialog.locator("[data-controls]").first()).toHaveCSS("opacity", "0");
		await page.mouse.move(500, 320);
		await expect(dialog).toHaveAttribute("data-idle", "false");
		await page.keyboard.press("Escape");
	});

	test("the lyrics page opens straight into full-screen lyrics", async ({ page }) => {
		await recordLyricsViews(page);
		await seedDemo(page);
		await page.goto("/lyrics");
		await expect(page.locator("#main").getByText("Word-synced")).toBeVisible();
		await page.locator("#main").getByRole("button", { name: "Full-screen lyrics" }).click();
		await expect(page.getByRole("dialog", { name: "Full-screen lyrics" })).toBeVisible();
		expect(await lyricsViewsSeen(page)).toEqual(["lyrics"]);
	});

	test("stays still with reduced motion", async ({ page }) => {
		await seedDemo(page, { motion: "reduced" });
		await visit(page);
		await page.locator("body").press("f");
		await expect(waves(page)).toHaveAttribute("data-motion", "still");
	});

	test("doesn't say nothing is playing before the player has answered", async ({ page }) => {
		await mockSpotify(page, { latency: 2_500, settings: { motion: "full" } });
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1 })).toBeAttached();
		await page.locator("body").press("f");
		const dialog = page.getByRole("dialog", { name: "Full-screen player" });
		await expect(dialog.getByRole("status").filter({ hasText: "Checking your player" })).toBeVisible();
		await expect(dialog.getByRole("heading", { name: "Nothing is playing" })).toHaveCount(0);
		await expect(dialog.getByRole("heading", { level: 2, name: "Track 1" })).toBeVisible({ timeout: 15_000 });
	});

	test("says the player couldn't be checked, as the Lyrics page does, rather than that nothing is playing", async ({ page }) => {
		const fail: Record<string, number> = { "/me/player": 403 };
		await mockSpotify(page, { fail, settings: { motion: "full" } });
		await page.goto("/lyrics");
		await expect(page.locator("#main").getByRole("alert")).toContainText("Spotify didn't allow this");
		await expect(page.getByText("Nothing is playing")).toHaveCount(0);
		await page.locator("body").press("f");
		const dialog = page.getByRole("dialog", { name: "Full-screen player" });
		await expect(dialog.getByRole("heading", { name: "Couldn't check your player" })).toBeVisible();
		await noSeriousA11y(page, "full-screen player, not checked");
		delete fail["/me/player"];
		await dialog.getByRole("button", { name: "Try again" }).click();
		await expect(dialog.getByRole("heading", { level: 2, name: "Track 1" })).toBeVisible();
	});

	test("says so when nothing is playing", async ({ page }) => {
		await mockSpotify(page, { empty: true, settings: { motion: "full" } });
		await visit(page);
		await page.locator("body").press("f");
		await expect(page.getByRole("dialog").getByRole("heading", { name: "Nothing is playing" })).toBeVisible();
	});

	test("says why a press did nothing, and stays while the controls fade [all sizes]", async ({ page }) => {
		// The full-screen player covers the player bar, whose banner says it elsewhere.
		await mockSpotify(page, { devices: [] });
		await page.goto("/now-playing");
		await page.locator("#main").getByRole("button", { name: "Full-screen player" }).click();
		const player = page.getByRole("dialog", { name: "Full-screen player" });
		await player.getByRole("button", { name: "Play", exact: true }).click();
		const problem = player.getByRole("alert");
		await expect(problem).toContainText("No active Spotify device.");
		await expect(player).toHaveAttribute("data-idle", "true");
		await expect(problem).toBeInViewport({ ratio: 1 });
		await problem.getByRole("button", { name: "Choose a device" }).click();
		const devices = page.getByRole("dialog", { name: "Connect to a device" });
		await expect(devices).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(devices).toBeHidden();
		await expect(player).toBeVisible();
		await problem.getByRole("button", { name: "Dismiss" }).click();
		await expect(problem).toBeHidden();
	});

	test("shows the cover's colours from the start, never the stand-in greens gliding into them", async ({ page }) => {
		await recordPalettes(page);
		await seedDemo(page);
		await visit(page);
		// The second time, the cover's colours are known.
		for (let i = 0; i < 2; i++) {
			await page.locator("body").press("f");
			await expect.poll(async () => (await waves(page).getAttribute("data-palette")) ?? "").not.toBe("");
			await page.keyboard.press("Escape");
			await expect(page.getByRole("dialog")).toHaveCount(0);
		}
		const seen = await palettesSeen(page);
		expect(seen.length).toBeGreaterThan(0);
		expect(new Set(seen).size, `palettes shown: ${seen.join(" | ")}`).toBe(1);
		expect(seen[0]).not.toBe(STAND_IN);
	});

	test("closes when the browser leaves full screen by itself, as it does on Esc without telling the page", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/");
		const player = fullScreenPlayer(page);
		const open = async () => {
			await page.keyboard.press("f");
			await expect(player).toBeVisible();
			await expect.poll(() => isFullscreen(page)).toBe(true);
		};
		await expect(playerBar(page).getByRole("link", { name: "Open now playing" })).toBeVisible();
		await open();
		// Chrome leaves full screen on Esc without a keydown for the page; one sent by the test would arrive.
		await page.evaluate(() => document.exitFullscreen());
		await expect(player).toHaveCount(0);
		// Leaving full screen for the window's frame keeps the player.
		await open();
		await wakePlayerControls(page);
		await page.getByRole("button", { name: "Show the window frame" }).click();
		await expect.poll(() => isFullscreen(page)).toBe(false);
		await page.waitForTimeout(400);
		await expect(player).toBeVisible();
	});

	test("when its code can't be downloaded, the app and its player stay, and Try again opens it", async ({ page }) => {
		await seedDemo(page);
		const code = /\/assets\/Immersive-[\w-]+\.js$/;
		await page.route(code, (route) => route.abort());
		await page.goto("/");
		const player = playerBar(page);
		await expect(player.getByRole("link", { name: "Open now playing" })).toBeVisible();
		await page.keyboard.press("f");
		const toast = toastSaying(page, "Couldn't open the full-screen player");
		await expect(toast).toBeVisible();
		await expect(player).toBeVisible();
		await expect(overviewHeading(page)).toBeVisible();
		await expect.poll(() => isFullscreen(page)).toBe(false);
		await page.unroute(code);
		await toast.getByRole("button", { name: "Try again" }).click();
		await expect(fullScreenPlayer(page)).toBeVisible();
	});

	test("follows a track change while open", async ({ page }) => {
		await seedDemo(page);
		await visit(page);
		await page.locator("body").press("f");
		const art = page.getByRole("dialog").locator("img").first();
		await expect.poll(async () => (await waves(page).getAttribute("data-palette")) ?? "").not.toBe("");
		const palette = await waves(page).getAttribute("data-palette");
		const cover = await art.getAttribute("src");
		// Skip until the artwork changes (songs from the same album share it).
		for (let i = 0; i < 6 && (await art.getAttribute("src")) === cover; i++) {
			await page.getByRole("dialog").getByRole("button", { name: "Next", exact: true }).click();
			await page.waitForTimeout(1_000);
		}
		expect(await art.getAttribute("src")).not.toBe(cover);
		await expect.poll(() => waves(page).getAttribute("data-palette")).not.toBe(palette);
	});

	test("Both shows the cover and the lyrics side by side, with the app hidden behind [all sizes]", async ({ page }) => {
		const errors = trackErrors(page);
		await seedDemo(page, { transparency: true, transparencyLevel: 80 });
		await visit(page);
		await openFullScreenPlayer(page);
		await page.keyboard.press("b");
		const dialog = page.getByRole("dialog", { name: "Full-screen player and lyrics" });
		await expect(dialog).toBeVisible();
		await expect(dialog.getByRole("radio", { name: "Both" })).toHaveAttribute("aria-checked", "true");
		await expect(dialog.getByRole("region", { name: "Now playing" }).getByRole("img")).toBeVisible();
		await expect(dialog.getByRole("region", { name: "Lyrics" }).locator('.lyric-line[data-status="active"], .lyric-gap[data-status="active"]')).toHaveCount(1);
		const shell = page.locator("[data-shell]");
		await expect(shell).toHaveAttribute("inert", "");
		await expect(page.locator("#main")).toBeHidden();
		await expect(page.getByRole("navigation", { name: "Main" })).toBeHidden();

		// F opens the view chosen last.
		await page.keyboard.press("Escape");
		await expect(dialog).toBeHidden();
		await expect(page.locator("#main")).toBeVisible();
		await expect(shell).not.toHaveAttribute("inert");
		await page.locator("body").press("f");
		await expect(page.getByRole("dialog", { name: "Full-screen player and lyrics" })).toBeVisible();
		expect(errors).toEqual([]);
	});

	test("Both keeps the whole cover on a laptop screen", async ({ page }) => {
		await seedDemo(page);
		await visit(page);
		await openFullScreenPlayer(page);
		await page.keyboard.press("b");
		const section = page.getByRole("dialog", { name: "Full-screen player and lyrics" }).getByRole("region", { name: "Now playing" });
		const cover = section.getByRole("img");
		await expect(cover).toBeVisible();
		await expect
			.poll(async () => {
				const [s, c] = await Promise.all([section.boundingBox(), cover.boundingBox()]);
				return Boolean(s && c && c.y >= s.y - 1 && c.y + c.height <= s.y + s.height + 1);
			})
			.toBe(true);
	});

	for (const [width, height] of [[568, 320], [740, 360], [844, 390]])
		test(`on a phone on its side (${width} x ${height}) every view keeps its words and the main controls in sight`, async ({ page }) => {
			await page.setViewportSize({ width, height });
			await seedDemo(page, { motion: "reduced" });
			await visit(page, "/now-playing");
			await page.getByRole("button", { name: "Full-screen player" }).first().click();
			const player = page.locator(".immersive");
			for (const view of ["Cover", "Lyrics", "Both"]) {
				await player.getByRole("radio", { name: view }).click();
				await expect(player.locator("img").first()).toBeInViewport({ ratio: 0.99 });
				await expect(player.getByRole("heading", { name: "Cherry Cola" })).toBeInViewport({ ratio: 0.99 });
				await expect(player.getByRole("button", { name: "Play", exact: true })).toBeInViewport({ ratio: 0.99 });
				await expect(player.getByRole("slider", { name: "Seek" })).toBeInViewport({ ratio: 0.99 });
				if (view !== "Cover") await expect.poll(async () => (await player.locator(".lyrics").boundingBox())?.height ?? 0, view).toBeGreaterThan(90);
			}
		});

	test("on a 320 x 568 phone the cover leaves room for the main controls", async ({ page }) => {
		await page.setViewportSize({ width: 320, height: 568 });
		await seedDemo(page, { motion: "reduced" });
		await visit(page, "/now-playing");
		await page.getByRole("button", { name: "Full-screen player" }).first().click();
		await expect(fullScreenPlayer(page).getByRole("button", { name: "Play", exact: true })).toBeInViewport({ ratio: 0.99 });
	});

	test("starts below the title bar while the window has its frame", async ({ page }) => {
		await fakeDesktop(page);
		await seedDemo(page);
		await visit(page);
		await openFullScreenPlayer(page);
		const dialog = page.getByRole("dialog", { name: "Full-screen player" });
		// Opening it made the window full screen.
		await expect(page.getByRole("button", { name: "Maximise" })).toHaveCount(0);
		expect((await dialog.boundingBox())?.y).toBe(0);
		await dialog.getByRole("button", { name: "Show the window frame" }).click();
		await expect(page.getByRole("button", { name: "Maximise" })).toBeVisible();
		await expect.poll(async () => (await dialog.boundingBox())?.y).toBe(36);
	});

	test("Light: the status line under the cover in the Both view keeps its contrast in the cover's shadow", async ({ page }) => {
		await seedDemo(page, { theme: "light", motion: "reduced" });
		await visit(page, "/now-playing");
		await openFullScreenPlayer(page);
		await page.keyboard.press("b");
		const dialog = page.getByRole("dialog", { name: "Full-screen player and lyrics" });
		await expect(waves(page)).toBeVisible();
		await settleAnimations(page);
		await page.waitForTimeout(400);
		const status = dialog.getByText(/^(Paused|Now playing)$/);
		expect(await contrastBehind(page, status)).toBeGreaterThanOrEqual(4.5);
	});
});

test.describe("the code of the lyrics views, fetched apart from the player's", () => {
	const code = /\/assets\/LyricsPanel-[\w-]+\.js$/;
	const lyrics = (page: Page) => page.getByRole("dialog").getByText("Word-synced");
	const failed = (page: Page) => toastSaying(page, "Couldn't open the lyrics");

	/** The demo, with the view chosen last time. */
	async function openDemo(page: Page, view: string) {
		await seedDemo(page);
		await page.addInitScript((v) => localStorage.setItem("ss.fullscreenView", v), view);
		await page.goto("/");
		await expect(playerBar(page).getByRole("link", { name: "Open now playing" })).toBeVisible();
	}

	for (const { view, name } of [
		{ view: "lyrics", name: "Full-screen lyrics" },
		{ view: "both", name: "Full-screen player and lyrics" },
	]) {
		const dialog = (page: Page) => page.getByRole("dialog", { name, exact: true });

		test(`${view}: on a slow connection it opens with the lyrics loading, never the cover or an empty space first`, async ({ page }) => {
			const arrive = await holdAnswers(page, code);
			await recordLyricsViews(page);
			await openDemo(page, view);
			await page.keyboard.press("f");
			await expect(dialog(page).getByRole("status", { name: "Loading lyrics" })).toBeVisible();
			await wakePlayerControls(page);
			await dialog(page).getByRole("button", { name: "Play", exact: true }).click();
			await expect(dialog(page).getByRole("button", { name: "Pause", exact: true })).toBeVisible();
			arrive();
			await expect(lyrics(page)).toBeVisible();
			expect(await lyricsViewsSeen(page)).toEqual(["loading", "lyrics"]);
			await page.keyboard.press("Escape");
			await expect(dialog(page)).toHaveCount(0);
			await page.keyboard.press("f");
			await expect(lyrics(page)).toBeVisible();
			expect(await lyricsViewsSeen(page)).toEqual(["lyrics"]);
		});

		test(`${view}: when it can't be downloaded, the cover shows and says so, and Try again brings the lyrics`, async ({ page }) => {
			const errors = trackErrors(page);
			await page.route(code, (route) => route.abort());
			await openDemo(page, view);
			await page.keyboard.press("f");
			await expect(failed(page)).toBeVisible();
			const cover = page.getByRole("dialog", { name: "Full-screen player", exact: true });
			await expect(cover.getByRole("img", { name: /cover$/ })).toBeVisible();
			await wakePlayerControls(page);
			await cover.getByRole("button", { name: "Play", exact: true }).click();
			await expect(cover.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
			await page.unroute(code);
			await failed(page).getByRole("button", { name: "Try again" }).click();
			await expect(dialog(page)).toBeVisible();
			await expect(lyrics(page)).toBeVisible();
			expect(errors).toEqual([]);
		});
	}

	test("switching to them when they can't be downloaded keeps the cover, and Try again opens them even once the player is closed", async ({ page }) => {
		await page.route(code, (route) => route.abort());
		await openDemo(page, "cover");
		await page.keyboard.press("f");
		const cover = page.getByRole("dialog", { name: "Full-screen player", exact: true });
		await expect(cover).toBeVisible();
		await page.keyboard.press("l");
		await expect(failed(page)).toBeVisible();
		await expect(cover.getByRole("img", { name: /cover$/ })).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(cover).toHaveCount(0);
		await page.unroute(code);
		await failed(page).getByRole("button", { name: "Try again" }).click();
		await expect(page.getByRole("dialog", { name: "Full-screen lyrics" })).toBeVisible();
		await expect(lyrics(page)).toBeVisible();
	});
});

test.describe("full-screen lyrics for a song without lyrics", () => {
	const dialog = (page: Page) => page.getByRole("dialog");
	const note = (page: Page) => dialog(page).getByRole("status");
	// Both labels its whole column "Lyrics" too.
	const lyricsShown = (page: Page) => dialog(page).getByRole("region", { name: "Lyrics" }).last();

	/** Skip with the player's Next until `name` plays (the demo's queue is always the same). */
	async function skipTo(page: Page, name: string) {
		const title = dialog(page).getByRole("heading", { level: 2 });
		for (let i = 0; i < 20 && (await title.textContent()) !== name; i++) {
			const before = (await title.textContent()) ?? "";
			await dialog(page).getByRole("button", { name: "Next", exact: true }).click();
			await expect(title).not.toHaveText(before);
		}
		await expect(title).toHaveText(name);
	}

	test("Lyrics and Both show the cover with a note instead, and the lyrics again for the next song that has them", async ({ page }) => {
		const errors = trackErrors(page);
		await seedDemo(page);
		await visit(page);
		await openFullScreenPlayer(page);
		await page.keyboard.press("l");
		await expect(page.getByRole("dialog", { name: "Full-screen lyrics" }).getByText("Word-synced")).toBeVisible();

		await skipTo(page, "Chasing Forever");
		await expect(note(page)).toHaveText("Lyrics aren't available for this song.");
		await expect(dialog(page).getByRole("img", { name: /cover$/ })).toBeVisible();
		await expect(dialog(page).getByRole("button", { name: /^(Play|Pause)$/ })).toBeVisible();
		await expect(lyricsShown(page)).toHaveCount(0);
		await expect(page.getByRole("status", { name: "Loading lyrics" })).toHaveCount(0);
		const switcher = dialog(page).getByRole("radiogroup", { name: "Full-screen view" });
		await expect(switcher.getByRole("radio", { name: "Lyrics" })).toHaveAttribute("aria-checked", "true");
		await noSeriousA11y(page, "no lyrics, Lyrics view", '[role="dialog"]');
		await wakePlayerControls(page);
		await switcher.getByRole("radio", { name: "Both" }).click();
		await expect(page.getByRole("dialog", { name: "Full-screen player and lyrics" })).toBeVisible();
		await expect(note(page)).toHaveText("Lyrics aren't available for this song.");
		await expect(lyricsShown(page)).toHaveCount(0);
		await page.keyboard.press("c");
		await expect(page.getByRole("dialog", { name: "Full-screen player" })).toBeVisible();
		await expect(note(page)).toHaveCount(0);
		await page.keyboard.press("l");
		await expect(note(page)).toBeVisible();

		await skipTo(page, "Burning Lights");
		await expect(lyricsShown(page)).toBeVisible();
		await expect(dialog(page).locator('.lyric-line[data-status="active"], .lyric-gap[data-status="active"]')).toHaveCount(1);
		await expect(note(page)).toHaveCount(0);

		await skipTo(page, "Seventeen");
		await expect(note(page)).toHaveText("Instrumental: no lyrics in this one.");
		await expect(lyricsShown(page)).toHaveCount(0);
		await skipTo(page, "Kerosene");
		await expect(lyricsShown(page)).toBeVisible();
		expect(errors).toEqual([]);
	});

	test("says when lyrics are turned off, and turns them on from there", async ({ page }) => {
		await seedDemo(page, { lyrics: false });
		await visit(page);
		await openFullScreenPlayer(page);
		await page.keyboard.press("b");
		await expect(note(page)).toHaveText("Lyrics are turned off.");
		await expect(dialog(page).getByRole("img", { name: /cover$/ })).toBeVisible();
		await expect(lyricsShown(page)).toHaveCount(0);
		await dialog(page).getByRole("button", { name: "Turn on lyrics" }).click();
		await expect(lyricsShown(page)).toBeVisible();
		await expect(note(page)).toHaveCount(0);
	});

	test("says when the lyrics couldn't be looked up, and tries again", async ({ page }) => {
		await mockSpotify(page, { lyrics: "line", lyricsFailures: 1 });
		await visit(page);
		await openFullScreenPlayer(page);
		await page.keyboard.press("l");
		await expect(note(page)).toContainText("Couldn't load the lyrics.");
		await expect(lyricsShown(page)).toHaveCount(0);
		await dialog(page).getByRole("button", { name: "Try again" }).click();
		await expect(dialog(page).locator('.lyric-line[data-status="active"]')).toHaveText("Sing it from the top");
		await expect(note(page)).toHaveCount(0);
	});

	test("offers to add missing lyrics on LRCLIB when signed in", async ({ page }) => {
		await mockSpotify(page, { lyrics: "missing" });
		await visit(page);
		await openFullScreenPlayer(page);
		await page.keyboard.press("l");
		await expect(note(page)).toHaveText("Lyrics aren't available for this song.");
		await expect(dialog(page).getByRole("button", { name: "Add them on LRCLIB" })).toBeVisible();
		await noSeriousA11y(page, "no lyrics, signed in", '[role="dialog"]');
	});
});

test.describe("when WebGL can't help", () => {
	test("uses CSS colours if WebGL draws nothing (some drivers)", async ({ page }) => {
		await page.addInitScript(() => {
			// A context that "works" but leaves every pixel black.
			WebGLRenderingContext.prototype.readPixels = function (...args: unknown[]) {
				(args[6] as Uint8Array).fill(0);
			} as typeof WebGLRenderingContext.prototype.readPixels;
		});
		await seedDemo(page);
		await visit(page);
		await page.locator("body").press("f");
		await expect(waves(page)).toHaveAttribute("data-renderer", "css");
		await expect(waves(page).locator("div").first()).toBeVisible();
	});

	test("uses CSS colours without WebGL at all", async ({ page }) => {
		await page.addInitScript(() => {
			const original = HTMLCanvasElement.prototype.getContext;
			HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
				return type === "webgl" ? null : (original as (...a: unknown[]) => unknown).call(this, type, ...rest);
			} as typeof HTMLCanvasElement.prototype.getContext;
		});
		await seedDemo(page);
		await visit(page);
		await page.locator("body").press("f");
		await expect(waves(page)).toHaveAttribute("data-renderer", "css");
	});
});

test.describe("album colour background", () => {
	const backdrop = (page: Page) => page.getByTestId("album-backdrop");

	test("by default it appears only when the window is full screen", async ({ page }) => {
		await seedDemo(page);
		await visit(page);
		await expect(backdrop(page)).toHaveCount(0);
		await page.getByRole("button", { name: "Full screen", exact: true }).click();
		await expect.poll(() => isFullscreen(page)).toBe(true);
		await expect(backdrop(page)).toBeVisible();
		await expect(page.locator("html")).toHaveAttribute("data-backdrop", "album");
		await page.getByRole("button", { name: "Full screen", exact: true, pressed: true }).click();
		await expect(backdrop(page)).toHaveCount(0);
		await expect(page.locator("html")).toHaveAttribute("data-backdrop", "plain");
	});

	test("set to Always, it starts in the cover's colours, not the stand-in greens", async ({ page }) => {
		await recordPalettes(page);
		await seedDemo(page, { albumBackground: "always" });
		await visit(page);
		await expect.poll(async () => (await backdrop(page).locator("[data-renderer]").getAttribute("data-palette")) ?? "").not.toBe("");
		const seen = await palettesSeen(page);
		expect(new Set(seen).size, `palettes shown: ${seen.join(" | ")}`).toBe(1);
		expect(seen[0]).not.toBe(STAND_IN);
	});

	test("can be on everywhere, or off, from Settings", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/settings");
		const choice = page.getByRole("radiogroup", { name: "Album colour background" });
		await choice.getByRole("radio", { name: "Always" }).click();
		await expect(backdrop(page)).toBeVisible();
		await expect(backdrop(page).locator("[data-renderer]")).toHaveAttribute("data-motion", "flow");
		await page.goto("/streams");
		await expect(backdrop(page)).toBeVisible();
		await page.goto("/settings");
		await page.getByRole("radiogroup", { name: "Album colour background" }).getByRole("radio", { name: "Off" }).click();
		await expect(backdrop(page)).toHaveCount(0);
	});

	test("in transparent mode it tints at the chosen transparency and drifts slowly", async ({ page }) => {
		await seedDemo(page, { transparency: true, transparencyLevel: 70, ambient: true });
		await visit(page);
		await expect(backdrop(page)).toHaveCSS("opacity", "0.3");
		await expect(backdrop(page)).toHaveAttribute("data-tint", "album");
		const tint = backdrop(page).locator("[data-renderer]");
		await expect(tint).toHaveAttribute("data-motion", "drift");
		await expect.poll(async () => (await tint.getAttribute("data-palette")) ?? "").not.toMatch(/^#1[0-9a-f]{5},/);
		await expect(page.locator("body")).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
		// The full-screen player is the same glass, with no colours of its own on top.
		await openFullScreenPlayer(page);
		await expect(page.getByRole("dialog").locator("[data-renderer]")).toHaveCount(0);
		await expect(backdrop(page)).toHaveCSS("opacity", "0.3");
		await expect(backdrop(page)).toHaveAttribute("data-tint", "album");
		await expect(tint).toHaveAttribute("data-motion", "drift");
		await page.keyboard.press("Escape");
		await expect(backdrop(page)).toHaveAttribute("data-tint", "album");
	});

	test("in transparent mode it stays neutral glass with nothing playing", async ({ page }) => {
		await mockSpotify(page, { empty: true, settings: { transparency: true, transparencyLevel: 40, ambient: true } });
		await visit(page);
		await expect(backdrop(page)).toHaveCSS("opacity", "0.6");
		await expect(backdrop(page)).toHaveAttribute("data-tint", "none");
		await expect(backdrop(page).locator("[data-renderer]")).toHaveCount(0);
	});

	test("in transparent mode a cover whose colours can't be read leaves the glass neutral", async ({ page }) => {
		// The fake image host doesn't allow cross-origin reads, as a misbehaving CDN might not.
		await mockSpotify(page, { settings: { transparency: true, transparencyLevel: 40, ambient: true } });
		await visit(page, "/now-playing");
		await expect(page.locator("#main").getByRole("img", { name: /cover/ })).toBeVisible();
		await page.waitForTimeout(500);
		await expect(backdrop(page)).toHaveAttribute("data-tint", "none");
		await expect(backdrop(page).locator("[data-renderer]")).toHaveCount(0);
	});

	test("is never used with High contrast", async ({ page }) => {
		await seedDemo(page, { theme: "contrast", albumBackground: "always" });
		await visit(page);
		await expect(backdrop(page)).toHaveCount(0);
	});
});
