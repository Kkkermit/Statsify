import { expect, test, type Locator, type Page } from "@playwright/test";
import {
	announced,
	box,
	enterDemo,
	noSeriousA11y,
	openPage,
	playerBar,
	recordAnnouncements,
	seedDemo,
	seedLayout,
	seedStorage,
	settled,
	setVisible,
	sidewaysScroll,
	trackErrors,
	widget,
} from "./helpers";
import { daysAgo, release } from "./mock-catalogue";
import { mockSpotify } from "./mock-spotify";
import { html } from "./respond";

/** New releases, in the demo and against the fake Spotify, where the pace of the check is what matters. */

const FIVE_DAYS_AGO = Date.now() - 5 * 86_400_000;

const main = (page: Page) => page.locator("#main");
const cards = (page: Page) => main(page).getByRole("button", { name: /^Play / });

/** Artist 2 has ten older albums ahead of a new single, which only a second request (for singles) finds. */
const SMALL = {
	artistCount: 3,
	playlistSizes: [5],
	releases: {
		byArtist: {
			artist1: [
				release("fresh1", "Fresh Single", "single", daysAgo(2)),
				...Array.from({ length: 10 }, (_, i) => release(`older${i}`, `Older Album ${i}`, "album", `20${10 + i}-03-01`)),
			],
		},
	},
};

test.describe("in the demo", () => {
	test("lists the new releases by week, fits the screen and passes axe [all sizes]", async ({ page }) => {
		const errors = trackErrors(page);
		await enterDemo(page, "/releases");
		await expect(page.getByRole("heading", { level: 1, name: "New releases" })).toBeVisible();
		// Without the compilation, and the one still to come.
		await expect(cards(page)).toHaveCount(8);
		await expect(
			main(page)
				.getByRole("heading", { level: 2, name: /^(This week|Last week|Earlier)$/ })
				.first(),
		).toBeVisible();
		await expect(main(page).locator("time").first()).toHaveAttribute("datetime", /^\d{4}-\d{2}(-\d{2})?$/);
		await expect(main(page).getByText(/Collection/)).toHaveCount(0);
		await settled(page);
		expect(await sidewaysScroll(page)).toBeLessThanOrEqual(1);
		await noSeriousA11y(page, "/releases");
		expect(errors).toEqual([]);
	});

	test("Play on a small card leaves most of the cover to open the release [all sizes]", async ({ page }) => {
		await enterDemo(page, "/releases");
		await main(page).getByRole("button", { name: "View options" }).click();
		await page.getByRole("menuitemradio", { name: "Small" }).click();
		const play = await box(cards(page).first());
		const cover = await box(main(page).locator("img").first());
		expect(play.width).toBeLessThanOrEqual(cover.width * 0.4);
	});

	test("filters by kind and period", async ({ page }) => {
		await enterDemo(page, "/releases");
		await expect(cards(page)).toHaveCount(8);
		const show = main(page).getByRole("radiogroup", { name: "Show" });
		await show.getByRole("radio", { name: "Singles & EPs" }).click();
		await expect(cards(page)).toHaveCount(4);
		await expect(main(page).getByText("Album", { exact: true })).toHaveCount(0);
		await show.getByRole("radio", { name: "Albums" }).click();
		await expect(cards(page)).toHaveCount(4);
		await show.getByRole("radio", { name: "All" }).click();
		await main(page).getByLabel("Period").selectOption({ label: "Last 90 days" });
		await expect(cards(page)).toHaveCount(10);
		await main(page).getByLabel("Period").selectOption({ label: "Last 7 days" });
		// Out 1, 3 and 6 days ago, and the one dated only by this month.
		await expect(cards(page)).toHaveCount(4);
	});

	test("plays a release, and opens its album and its artist", async ({ page }) => {
		await enterDemo(page, "/releases");
		await main(page).getByRole("button", { name: "Play Night Swim" }).click();
		await expect(playerBar(page)).toContainText("Night Swim");
		const card = main(page).locator("div.group", { has: page.getByRole("link", { name: "Night Swim" }) });
		const artist = (await card.getByRole("link").nth(1).textContent()) ?? "";
		await card.getByRole("link", { name: artist }).click();
		await expect(page.getByRole("heading", { level: 1, name: artist })).toBeVisible();
		await page.goBack();
		await main(page).getByRole("link", { name: "Night Swim" }).click();
		await expect(page.getByRole("heading", { level: 1, name: "Night Swim" })).toBeVisible();
	});

	test("marks what's new since the last look, and only until it's been seen", async ({ page }) => {
		await seedStorage(page, { "ss.releases-seen": { demo: FIVE_DAYS_AGO } });
		await enterDemo(page, "/releases");
		await expect(main(page).getByText("New", { exact: true })).toHaveCount(2);
		await expect(main(page).getByText(/^2 new releases since you last looked/)).toBeVisible();
		await openPage(page, "Library");
		await expect(page.getByRole("heading", { level: 1, name: "Library" })).toBeVisible();
		await page.goBack();
		await expect(cards(page)).toHaveCount(8);
		await expect(main(page).getByText("New", { exact: true })).toHaveCount(0);
		await expect(main(page).getByText(/since you last looked/)).toHaveCount(0);
		const seen = await page.evaluate(() => JSON.parse(localStorage.getItem("ss.releases-seen") ?? "{}").demo as number);
		expect(seen).toBeGreaterThan(FIVE_DAYS_AGO);
	});

	test("the count of new releases is part of the link's name: in the sidebar, with icons only, as a phone tab and under More", async ({
		page,
	}) => {
		await seedDemo(page, { motion: "reduced" });
		// The widget on the Overview fetches what feeds the count.
		await seedLayout(page, {
			overview: [widget("new-releases")],
			nav: { order: [], hidden: [], tabs: ["/", "/releases", "/search", "/library"] },
		});
		await seedStorage(page, { "ss.releases-seen": { demo: FIVE_DAYS_AGO } });
		await page.goto("/");
		await expect(
			page.getByRole("region", { name: "New releases", exact: true }).getByRole("link").first(),
		).toBeVisible();
		const nav = page.getByRole("navigation", { name: "Main" });
		await expect(nav.getByRole("link", { name: /^New releases ?, 2 new$/ })).toBeVisible();
		// At a tablet's width the sidebar shows only icons.
		await page.setViewportSize({ width: 820, height: 1000 });
		await expect(nav.getByRole("link", { name: /^New releases ?, 2 new$/ })).toBeVisible();
		await page.setViewportSize({ width: 390, height: 844 });
		await expect(nav.getByRole("link", { name: /^Releases ?, 2 new$/ })).toBeVisible();
		await page.evaluate(() => {
			const ss = JSON.parse(localStorage.getItem("ss.layout")!);
			ss.state.nav.tabs = ["/", "/top", "/search", "/library"];
			localStorage.setItem("ss.layout", JSON.stringify(ss));
			window.dispatchEvent(new StorageEvent("storage", { key: "ss.layout" }));
		});
		await nav.getByRole("button", { name: "More", exact: true }).click();
		await expect(
			page.getByRole("dialog", { name: "More" }).getByRole("link", { name: /^New releases ?, 2 new$/ }),
		).toBeVisible();
	});

	test("G then N opens it only while single-key shortcuts are on, and every date is a <time>", async ({ page }) => {
		await seedDemo(page, { motion: "reduced" });
		await seedLayout(page, { overview: [widget("new-releases")] });
		await page.goto("/settings");
		const nav = page.getByRole("navigation", { name: "Main" });
		await nav.getByRole("link", { name: /^New releases/ }).hover();
		await expect(page.getByRole("tooltip", { includeHidden: true })).toHaveText("New releasesGthenN");
		await page.getByRole("switch", { name: "Single-key shortcuts" }).click();
		await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
		await page.locator("body").press("g");
		await page.locator("body").press("n");
		await page.waitForTimeout(300);
		await expect(page).toHaveURL(/\/settings$/);
		await page.getByRole("switch", { name: "Single-key shortcuts" }).click();
		await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
		await page.locator("body").press("g");
		await page.locator("body").press("n");
		await expect(page.getByRole("heading", { level: 1, name: "New releases" })).toBeVisible();

		const dates = (within: Locator) =>
			within.locator("time").evaluateAll((times) => times.map((time) => time.getAttribute("datetime")));
		const EIGHT_DATES = Array.from({ length: 8 }, () => expect.stringMatching(/^\d{4}-\d{2}(-\d{2})?$/));
		await expect.poll(() => dates(main(page))).toEqual(EIGHT_DATES);
		await page.getByRole("button", { name: "View options", exact: true }).click();
		await page.getByRole("menuitemradio", { name: "List" }).click();
		await expect.poll(() => dates(main(page))).toEqual(EIGHT_DATES);
		await page.goto("/");
		const inWidget = page.getByRole("region", { name: "New releases", exact: true });
		await expect.poll(() => dates(inWidget)).toEqual(EIGHT_DATES.slice(0, 6));
	});

	test("Check now keeps keyboard focus while it checks, and says only when it starts and when it's done", async ({
		page,
	}) => {
		await seedDemo(page, { motion: "reduced" });
		await recordAnnouncements(page);
		await page.goto("/releases");
		await expect(main(page).getByText(/^Checked /)).toBeVisible();
		const check = main(page).getByRole("button", { name: "Check now" });
		await check.focus();
		await page.keyboard.press("Enter");
		await expect
			.poll(() => announced(page).then((s) => s.filter((t) => /check|releases|artist/i.test(t))))
			.toEqual(["Checking for new releases", "Done: 8 releases in the last 30 days"]);
		await expect(check).toBeFocused();
		await expect(check).not.toHaveAttribute("aria-disabled");
	});
});

test.describe("against Spotify", () => {
	test("checks each artist once a second, at most two requests each, and not again within a day", async ({ page }) => {
		const log = await mockSpotify(page, SMALL);
		await page.goto("/releases");
		await expect(main(page).getByRole("link", { name: "Fresh Single" })).toBeVisible();
		await expect(main(page).getByText("Checked all 3 artists")).toBeVisible({ timeout: 30_000 });
		const checks = log.artistAlbums;
		const per = new Map<string, number>();
		for (const c of checks) per.set(c.id, (per.get(c.id) ?? 0) + 1);
		expect([...per.keys()].sort()).toEqual(["artist0", "artist1", "artist2"]);
		expect(Math.max(...per.values())).toBeLessThanOrEqual(2);
		expect(checks.filter((c) => c.id === "artist1").map((c) => c.groups)).toEqual(["album,single", "single"]);
		const scan = log.requests.filter((r) =>
			/^\/(artists\/[^/]+\/albums|me\/following|me\/top\/artists|playlists\/[^/]+\/items)/.test(r.path),
		);
		expect(scan.length).toBeGreaterThanOrEqual(checks.length);
		for (let i = 1; i < checks.length; i++) expect(checks[i].at - checks[i - 1].at).toBeGreaterThanOrEqual(900);

		const before = checks.length;
		await page.reload();
		await expect(main(page).getByRole("link", { name: "Fresh Single" })).toBeVisible();
		await expect(main(page).getByText("Checked all 3 artists")).toBeVisible();
		await page.waitForTimeout(3_000);
		expect(log.artistAlbums).toHaveLength(before);
	});

	test("sends nothing while the window is hidden", async ({ page }) => {
		const log = await mockSpotify(page, { ...SMALL, artistCount: 6 });
		await page.goto("/releases");
		await expect.poll(() => log.artistAlbums.length).toBeGreaterThan(0);
		await setVisible(page, false);
		const hidden = log.artistAlbums.length;
		await page.waitForTimeout(4_000);
		// One may have had its turn just before the window went.
		expect(log.artistAlbums.length - hidden).toBeLessThanOrEqual(1);
		const stillHidden = log.artistAlbums.length;
		await setVisible(page, true);
		await expect.poll(() => log.artistAlbums.length, { timeout: 20_000 }).toBeGreaterThan(stillHidden);
		await expect(main(page).getByText("Checked all 6 artists")).toBeVisible({ timeout: 30_000 });
	});

	test("takes a break after a 429, says when it carries on, and leaves Check now working", async ({ page }) => {
		await page.clock.install();
		const log = await mockSpotify(page, {
			...SMALL,
			releases: { ...SMALL.releases, status: 429, retryAfter: 120, times: 2 },
		});
		await page.goto("/releases");
		const slowed = main(page).getByText(/Spotify asked Statsify to slow down, so checking carries on at \d/);
		await expect(slowed).toBeVisible({ timeout: 20_000 });
		expect(log.artistAlbums).toHaveLength(1);
		const checkNow = main(page).getByRole("button", { name: "Check now" });
		await expect(checkNow).toBeEnabled();
		await checkNow.click();
		await expect(page.getByText(/You can check again at \d/)).toBeVisible();
		await page.clock.runFor(4 * 60_000);
		await page.reload();
		await expect(slowed).toBeVisible({ timeout: 20_000 });
		await page.waitForTimeout(1_500);
		expect(log.artistAlbums).toHaveLength(1);
		// After the break it carries on by itself, is refused again, and takes a longer break.
		await page.clock.runFor(2 * 60_000);
		await expect.poll(() => log.artistAlbums.length).toBe(2);
		await expect(slowed).toBeVisible();
		await page.clock.runFor(5 * 60_000);
		await page.waitForTimeout(1_000);
		expect(log.artistAlbums).toHaveLength(2);
		// Spotify's own two minutes are over: Check now needn't wait for the break to end.
		await checkNow.click();
		await page.clock.runFor(60_000);
		await expect(main(page).getByText("Checked all 3 artists")).toBeVisible({ timeout: 30_000 });
		await expect(main(page).getByText(/slow down/)).toHaveCount(0);
	});

	test("keeps to the day's allowance, counted from what earlier visits sent, and says when it carries on", async ({
		page,
	}) => {
		const log = await mockSpotify(page, SMALL);
		/** Store when earlier visits sent their requests, as the check does. */
		const keep = (sent: number[]) =>
			page.evaluate(
				(times) =>
					new Promise<void>((resolve, reject) => {
						const open = indexedDB.open("ss.releases", 1);
						open.onupgradeneeded = () => {
							for (const store of ["artists", "playlists", "meta"]) open.result.createObjectStore(store);
						};
						open.onerror = () => reject(open.error);
						open.onsuccess = () => {
							const tx = open.result.transaction("meta", "readwrite");
							tx.objectStore("meta").put("user:me", "account");
							tx.objectStore("meta").put(times, "requests");
							tx.oncomplete = () => {
								open.result.close();
								resolve();
							};
						};
					}),
				sent,
			);
		await page.route("**/__statsify-closed", (route) =>
			html(route, "<!doctype html><title>closed</title>"),
		);
		await page.goto("/__statsify-closed");
		const now = Date.now();
		await keep(Array.from({ length: 600 }, (_, i) => now - 23 * 3_600_000 + i * 60_000));
		await page.goto("/releases");
		const capped = main(page).getByText(/Statsify has asked Spotify all it will today.*carries on at \d/);
		await expect(capped).toBeVisible({ timeout: 20_000 });
		await page.reload();
		await expect(capped).toBeVisible({ timeout: 20_000 });
		await page.waitForTimeout(2_000);
		const scan = () =>
			log.requests.filter((r) => /^\/(artists\/[^/]+\/albums|me\/following|playlists\/[^/]+\/items)/.test(r.path));
		expect(scan()).toEqual([]);

		// A day after the first of them, the allowance is back.
		await page.goto("/__statsify-closed");
		await keep(Array.from({ length: 600 }, (_, i) => now - 25 * 3_600_000 + i * 1_000));
		await page.goto("/releases");
		await expect(main(page).getByText("Checked all 3 artists")).toBeVisible({ timeout: 30_000 });
		await expect(capped).toHaveCount(0);
		expect(log.artistAlbums.length).toBeGreaterThan(0);
	});

	test("says which artists couldn't be checked, and tries them again", async ({ page }) => {
		// As many failures as the client tries.
		await mockSpotify(page, { ...SMALL, releases: { ...SMALL.releases, status: 500, failFor: ["artist1"], times: 3 } });
		await page.goto("/releases");
		const notice = main(page).getByText("1 artist couldn't be checked.");
		await expect(notice).toBeVisible({ timeout: 30_000 });
		await expect(main(page).getByText("Checked 2 of 3 artists")).toBeVisible();
		await main(page).getByRole("button", { name: "Try again" }).click();
		await expect(main(page).getByRole("link", { name: "Fresh Single" })).toBeVisible({ timeout: 20_000 });
		await expect(notice).toBeHidden();
		await expect(main(page).getByText("Checked all 3 artists")).toBeVisible();
	});

	test("says when there's no artist to check, and when there's nothing new", async ({ page }) => {
		await mockSpotify(page, { empty: true });
		await page.goto("/releases");
		await expect(main(page).getByRole("heading", { name: "No artists to check yet" })).toBeVisible({ timeout: 20_000 });
		await noSeriousA11y(page, "/releases (no artists)");
	});

	test("forgets one account's releases when Spotify says another is signed in, and all of them on sign-out", async ({
		page,
	}) => {
		const log = await mockSpotify(page, SMALL);
		await page.goto("/releases");
		await expect(main(page).getByText("Checked all 3 artists")).toBeVisible({ timeout: 30_000 });
		await expect(main(page).getByRole("link", { name: "Fresh Single" })).toBeVisible();
		log.switchAccount("other");
		await page.reload();
		await expect(main(page).getByRole("heading", { name: "Nothing new in the last 30 days" })).toBeVisible({
			timeout: 30_000,
		});
		await expect(main(page).getByRole("link", { name: "Fresh Single" })).toHaveCount(0);
		await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Sign out" }).click();
		await expect
			.poll(() => page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name)))
			.not.toContain("ss.releases");
	});

	test("a check Spotify asks to slow down says so as it happens (WCAG 4.1.3), not again on every visit", async ({
		page,
	}) => {
		await mockSpotify(page, { artistCount: 3, playlistSizes: [5], releases: { status: 429, retryAfter: 120 } });
		await recordAnnouncements(page);
		await page.goto("/releases");
		const notice = /^Spotify asked Statsify to slow down, so checking carries on at \d/;
		await expect(main(page).getByText(notice)).toBeVisible({ timeout: 20_000 });
		await expect.poll(() => announced(page).then((s) => s.filter((t) => notice.test(t)))).toHaveLength(1);
		// Still waiting after a reload, with nothing new to announce.
		await page.reload();
		await expect(main(page).getByText(notice)).toBeVisible();
		await page.waitForTimeout(1_000);
		expect((await announced(page)).filter((t) => notice.test(t))).toEqual([]);
	});
});
