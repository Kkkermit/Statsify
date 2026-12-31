import { expect, test, type Page } from "@playwright/test";
import { fakeDesktop } from "./fake-desktop";
import type { PlayRow } from "./fake-history";
import { keptLists, playerBar, trackErrors, visit } from "./helpers";
import { mockSpotify, type MockLog } from "./mock-spotify";
import { apiPath, webApiError } from "./respond";

/** How many requests go to Spotify and when: rate limits waited out, pictures near the screen, answers kept. */

const main = (page: Page) => page.locator("#main");
const topArtist = (page: Page) => main(page).getByRole("link", { name: "Artist 1", exact: true });
const notice = (page: Page) => page.getByText("Spotify asked Statsify to slow down");
const asked = (log: MockLog, path: RegExp, from = 0) => log.requests.slice(from).filter((r) => path.test(r.path));
const SONG = /^\/tracks\/\w+$/;

/** `songs` songs, each on an album of its own and played less than the one before. */
function playsOf(songs: number): PlayRow[] {
	const start = Date.now() - 60 * 86_400_000;
	return Array.from({ length: songs * 2 }, (_, n) => {
		const i = n % songs;
		const name = `Track ${1001 + i}`;
		return [
			start + n * 600_000,
			240_000 - i * 1_000,
			name,
			`Artist ${i + 1}`,
			`Album of ${i}`,
			`spotify:track:track${1000 + i}`,
			0,
			null,
			null,
			null,
			null,
		];
	});
}

test.describe("a rate limit", () => {
	test("on everything at once is waited out together: one request finds out it's over, then the page fills by itself", async ({
		page,
	}) => {
		const errors = trackErrors(page);
		const log = await mockSpotify(page, { rateLimit: { "/": 6 }, retryAfter: 4 });
		await visit(page);
		await expect(notice(page)).toBeVisible();
		await expect(topArtist(page).first()).toBeVisible({ timeout: 20_000 });
		await expect(main(page).getByRole("alert")).toHaveCount(0);
		// Nothing went out while Spotify had asked for a pause, and then one request on its own.
		const at = log.requests.map((r) => r.at);
		const gaps = at.slice(1).map((t, i) => t - at[i]);
		const resumed = gaps.findIndex((gap) => gap > 3_500) + 1;
		expect(resumed).toBeGreaterThan(0);
		expect(resumed).toBeLessThanOrEqual(8);
		expect(errors).toEqual([]);
	});

	test("Spotify won't say the length of (the browser hides the header) isn't met with request after request", async ({
		page,
	}) => {
		const log = await mockSpotify(page);
		let refused = 0;
		await page.route(apiPath("/me/top/artists"), (route) => {
			refused++;
			return webApiError(route, 429, "API rate limit exceeded");
		});
		await visit(page, "/top/artists");
		await page.waitForTimeout(6_000);
		// After 1, 2 and 4 seconds.
		expect(refused).toBeLessThanOrEqual(4);
		expect(asked(log, /^\/me\/player\?/).length).toBeLessThanOrEqual(4);
	});

	test("of an hour outlives a reload, and Try again asks nothing of Spotify meanwhile", async ({ page }) => {
		const log = await mockSpotify(page, { rateLimit: { "/": 1000 }, retryAfter: 3600 });
		await visit(page, "/top/artists");
		const alert = main(page).getByRole("alert").filter({ hasText: "Spotify asked us to slow down" });
		await expect(alert).toBeVisible();
		await page.waitForTimeout(500);
		const before = log.requests.length;
		expect(before).toBeLessThanOrEqual(6);
		await page.reload();
		await expect(alert).toContainText("about 60 minutes");
		await alert.getByRole("button", { name: "Try again" }).click();
		await page.waitForTimeout(1_000);
		expect(log.requests.length).toBe(before);
	});
});

test.describe("pictures of the history's songs", () => {
	test("are looked up only near the screen, and more as the list scrolls", async ({ page }) => {
		await fakeDesktop(page, { history: { me: playsOf(50) } });
		const log = await mockSpotify(page);
		await visit(page, "/streams?range=6m");
		const list = page.getByRole("region", { name: "Your songs" });
		const rows = list.getByRole("listitem");
		await expect(rows.first()).toBeAttached();
		await page.waitForTimeout(1_000);
		// The list starts below the screen.
		expect(asked(log, SONG)).toHaveLength(0);
		await list.getByRole("button", { name: /^Show more/ }).dispatchEvent("click");
		await expect(rows.nth(20)).toBeAttached();
		await rows.first().scrollIntoViewIfNeeded();
		await expect(rows.first().locator("img")).toBeVisible();
		await page.waitForTimeout(2_000);
		const first = asked(log, SONG).length;
		expect(first).toBeLessThan((await rows.count()) / 2);
		await rows.last().scrollIntoViewIfNeeded();
		await expect(rows.last().locator("img")).toBeVisible();
		expect(asked(log, SONG).length).toBeGreaterThan(first);
	});

	test("aren't looked up when Spotify's answers already hold them", async ({ page }) => {
		// Artists 11 to 22 (the fake's ids before those are too short for a link), all in the top 50 of the year.
		const known = Array.from({ length: 5 }, (_, day) =>
			playsOf(12).map(([at, ms, name, , album], i): PlayRow => {
				const played = at + day * 86_400_000;
				return [played, ms, name, `Artist ${11 + (i % 12)}`, album, null, 0, null, null, null, null];
			}),
		).flat();
		await fakeDesktop(page, { history: { me: known } });
		const log = await mockSpotify(page);
		await visit(page, "/top/artists?range=all_time");
		const artist = page.getByRole("region", { name: "Your artists" }).getByRole("listitem").first();
		await artist.scrollIntoViewIfNeeded();
		await expect(artist.locator("img")).toBeVisible();
		await page.waitForTimeout(2_000);
		expect(asked(log, SONG)).toEqual([]);
		expect(asked(log, /^\/artists\//)).toEqual([]);
	});
});

test.describe("answers kept on this device", () => {
	test("open top artists at the next start without asking, and stay when Spotify refuses, saying they may be out of date", async ({
		page,
	}) => {
		const errors = trackErrors(page);
		const log = await mockSpotify(page);
		await visit(page, "/top/artists");
		await expect(topArtist(page)).toBeVisible();
		await expect.poll(() => keptLists(page)).toContain("me:top-artists:short_term");
		const from = log.requests.length;
		await page.reload();
		await expect(topArtist(page)).toBeVisible();
		await expect(playerBar(page)).toBeVisible();
		expect(asked(log, /^\/me\/top/, from)).toEqual([]);

		// Kept some hours ago, it's asked for again, and what is here stays when that fails.
		await page.evaluate(
			() =>
				new Promise<void>((resolve) => {
					const open = indexedDB.open("ss.library");
					open.onsuccess = () => {
						const store = open.result.transaction("index", "readwrite").objectStore("index");
						const key = ["me", "top-artists:short_term"];
						const get = store.get(key);
						get.onsuccess = () => {
							store.put({ ...get.result, savedAt: Date.now() - 5 * 3_600_000 }, key).onsuccess = () => {
								open.result.close();
								resolve();
							};
						};
					};
				}),
		);
		const topArtists = apiPath("/me/top/artists");
		await page.route(topArtists, (route) => webApiError(route, 403, "Forbidden"));
		await page.reload();
		await expect(topArtist(page)).toBeVisible();
		await expect(main(page).getByRole("status").filter({ hasText: "may be out of date" })).toBeVisible();
		await page.unroute(topArtists);
		await main(page).getByRole("button", { name: "Try again" }).click();
		await expect(main(page).getByText("may be out of date")).toHaveCount(0);
		await expect(topArtist(page)).toBeVisible();
		expect(errors.filter((e) => !e.includes("403"))).toEqual([]);
	});
});
