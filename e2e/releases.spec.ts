import { expect, test, type Page } from "@playwright/test";
import { enterDemo, noSeriousA11y, settled, trackErrors } from "./helpers";
import { mockSpotify } from "./mock-spotify";

/**
 * New releases: albums and singles from the user's artists, in the demo and against the fake
 * Spotify, where the scan's pace is what's tested: one request at a time, a second apart, none
 * while hidden, none again within a day, a long wait after a 429.
 */

const main = (page: Page) => page.locator("#main");
const cards = (page: Page) => main(page).getByRole("button", { name: /^Play / });

/** A local calendar date `days` before today, as Spotify writes release dates. */
function daysAgo(days: number): string {
	const d = new Date();
	d.setDate(d.getDate() - days);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** A raw album or single by the fake catalogue's `artist<n>` ("Artist <n + 1>"). */
function release(id: string, name: string, type: "album" | "single", date: string, artist = 1) {
	return {
		id,
		type: "album",
		album_type: type,
		album_group: type,
		name,
		uri: `spotify:album:${id}`,
		release_date: date,
		release_date_precision: "day",
		total_tracks: type === "single" ? 1 : 10,
		images: [],
		artists: [{ id: `artist${artist}`, name: `Artist ${artist + 1}`, uri: `spotify:artist:artist${artist}` }],
	};
}

/**
 * Three artists, one playlist of five songs: a scan of eight requests. Artist 2 has ten older
 * albums ahead of a new single, which only a second request (for singles) finds.
 */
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

/** Hide or show the window, as minimising it or switching tabs does. */
async function setVisible(page: Page, visible: boolean) {
	await page.evaluate((show) => {
		Object.defineProperty(document, "visibilityState", { value: show ? "visible" : "hidden", configurable: true });
		Object.defineProperty(document, "hidden", { value: !show, configurable: true });
		document.dispatchEvent(new Event("visibilitychange"));
	}, visible);
}

test.describe("in the demo", () => {
	test("lists the new releases by week, fits the screen and passes axe [all sizes]", async ({ page }) => {
		const errors = trackErrors(page);
		await enterDemo(page, "/releases");
		await expect(page.getByRole("heading", { level: 1, name: "New releases" })).toBeVisible();
		// The last 30 days: eight, the compilation and the one still to come left out.
		await expect(cards(page)).toHaveCount(8);
		await expect(
			main(page)
				.getByRole("heading", { level: 2, name: /^(This week|Last week|Earlier)$/ })
				.first(),
		).toBeVisible();
		await expect(main(page).locator("time").first()).toHaveAttribute("datetime", /^\d{4}-\d{2}(-\d{2})?$/);
		await expect(main(page).getByText(/Collection/)).toHaveCount(0);
		await settled(page);
		const overflow = await page.evaluate(() => {
			const box = document.getElementById("main");
			return Math.max(
				document.documentElement.scrollWidth - window.innerWidth,
				box ? box.scrollWidth - box.clientWidth : 0,
			);
		});
		expect(overflow).toBeLessThanOrEqual(1);
		await noSeriousA11y(page, "/releases");
		expect(errors).toEqual([]);
	});

	test("Play on a small card leaves most of the cover to open the release [all sizes]", async ({ page }) => {
		await enterDemo(page, "/releases");
		await main(page).getByRole("button", { name: "View options" }).click();
		await page.getByRole("menuitemradio", { name: "Small" }).click();
		const play = (await cards(page).first().boundingBox())!;
		const cover = (await main(page).locator("img").first().boundingBox())!;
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
		await expect(page.getByRole("region", { name: "Player" })).toContainText("Night Swim");
		const card = main(page).locator("div.group", { has: page.getByRole("link", { name: "Night Swim" }) });
		const artist = (await card.getByRole("link").nth(1).textContent()) ?? "";
		await card.getByRole("link", { name: artist }).click();
		await expect(page.getByRole("heading", { level: 1, name: artist })).toBeVisible();
		await page.goBack();
		await main(page).getByRole("link", { name: "Night Swim" }).click();
		await expect(page.getByRole("heading", { level: 1, name: "Night Swim" })).toBeVisible();
	});

	test("marks what's new since the last look, and only until it's been seen", async ({ page }) => {
		const lastLook = Date.now() - 5 * 86_400_000;
		await page.addInitScript((at) => {
			if (sessionStorage.getItem("seen-seeded")) return;
			sessionStorage.setItem("seen-seeded", "1");
			localStorage.setItem("ss.releases-seen", JSON.stringify({ demo: at }));
		}, lastLook);
		await enterDemo(page, "/releases");
		// Out one and three days ago, after the last look.
		await expect(main(page).getByText("New", { exact: true })).toHaveCount(2);
		await expect(main(page).getByText(/^2 new releases since you last looked/)).toBeVisible();
		await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Library" }).click();
		await expect(page.getByRole("heading", { level: 1, name: "Library" })).toBeVisible();
		await page.goBack();
		await expect(cards(page)).toHaveCount(8);
		await expect(main(page).getByText("New", { exact: true })).toHaveCount(0);
		await expect(main(page).getByText(/since you last looked/)).toHaveCount(0);
		const seen = await page.evaluate(() => JSON.parse(localStorage.getItem("ss.releases-seen") ?? "{}").demo as number);
		expect(seen).toBeGreaterThan(lastLook);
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
		// The second for artist 2 asked for singles: a page of albums hid the new one.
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

	test("waits as long as Spotify asks after a 429, and says when it carries on", async ({ page }) => {
		await page.clock.install();
		const log = await mockSpotify(page, {
			...SMALL,
			releases: { ...SMALL.releases, status: 429, retryAfter: 120, times: 1 },
		});
		await page.goto("/releases");
		await expect(main(page).getByText(/Spotify asked Statsify to slow down, so checking carries on at \d/)).toBeVisible(
			{ timeout: 20_000 },
		);
		expect(log.artistAlbums).toHaveLength(1);
		await page.clock.runFor(60_000);
		await page.waitForTimeout(1_500);
		expect(log.artistAlbums).toHaveLength(1);
		await page.clock.runFor(61_000);
		await expect(main(page).getByText("Checked all 3 artists")).toBeVisible({ timeout: 30_000 });
		await expect(main(page).getByText(/slow down/)).toHaveCount(0);
		expect(log.artistAlbums[1].at - log.artistAlbums[0].at).toBeGreaterThan(0);
	});

	test("keeps to the day's allowance, counted from what earlier visits sent, and says when it carries on", async ({
		page,
	}) => {
		const log = await mockSpotify(page, SMALL);
		// What earlier visits sent, as the scan keeps it: 600 requests in the last day, the first 23 hours ago.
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
			route.fulfill({ contentType: "text/html", body: "<!doctype html><title>closed</title>" }),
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
		// Artist 2's requests fail three times: the client's own tries, so its first check fails.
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
		// The other account's artists have nothing new: a scan of its own, from nothing.
		await expect(main(page).getByRole("heading", { name: "Nothing new in the last 30 days" })).toBeVisible({
			timeout: 30_000,
		});
		await expect(main(page).getByRole("link", { name: "Fresh Single" })).toHaveCount(0);
		await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Sign out" }).click();
		await expect
			.poll(() => page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name)))
			.not.toContain("ss.releases");
	});
});
