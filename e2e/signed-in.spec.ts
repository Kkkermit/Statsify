import { expect, test } from "@playwright/test";
import { noSeriousA11y, overviewHeading, seedStorage, sidewaysScroll, trackErrors } from "./helpers";
import { mockSpotify } from "./mock-spotify";
import { webApiError } from "./respond";

test.describe("signed in", () => {
	test("overview, charts, library and playlist use real API shapes", async ({ page }) => {
		const errors = trackErrors(page);
		const log = await mockSpotify(page);
		await page.goto("/");
		await expect(overviewHeading(page)).toBeVisible();
		await expect(page.getByRole("table", { name: "Top tracks this month" }).getByRole("row").first()).toContainText("Track 1");
		expect(log.requests.every((r) => r.auth === "Bearer access-0")).toBe(true);

		await page.goto("/library");
		await page.getByRole("link", { name: "Playlist 3" }).click();
		await expect(page.getByText("140 songs").first()).toBeVisible();
		await expect(page.getByRole("row").first()).toBeVisible();
		await page.goto("/top/genres");
		await expect(page.getByRole("region", { name: "Genres" })).toBeVisible();
		expect(errors).toEqual([]);
	});

	test("artist pages list albums and singles within Spotify's page-size limit", async ({ page }) => {
		const errors = trackErrors(page);
		const log = await mockSpotify(page);
		await page.goto("/artist/artist0");
		const albums = page.getByRole("region", { name: /Albums and singles/i });
		await expect(albums.getByRole("link").first()).toBeVisible();
		await expect(page.getByText(/invalid limit/i)).toHaveCount(0);
		const asked = log.requests.filter((r) => r.path.startsWith("/artists/artist0/albums"));
		expect(asked.length).toBeGreaterThan(0);
		expect(asked.every((r) => Number(new URL(r.path, "http://x").searchParams.get("limit")) <= 10)).toBe(true);
		expect(errors).toEqual([]);
	});

	test("one song is counted as 1 song", async ({ page }) => {
		await mockSpotify(page, { playlistSizes: [1, 2], likedCount: 1 });
		await page.goto("/library?tab=liked");
		await expect(page.getByRole("status").filter({ hasText: /^1 song$/ })).toBeVisible();
		await expect(page.getByRole("searchbox", { name: "Filter liked songs" })).toHaveAttribute("placeholder", "Search 1 liked song");
		await page.goto("/library");
		await expect(page.getByText("1 song · Test User", { exact: true })).toBeVisible();
		await page.getByRole("searchbox", { name: "Filter playlists" }).fill("Playlist 1");
		await expect(page.getByRole("status").filter({ hasText: /^1 playlist shown$/ })).toBeAttached();
		await page.getByRole("link", { name: "Playlist 1", exact: true }).click();
		await expect(page.getByRole("status").filter({ hasText: /^1 song$/ })).toBeVisible();
		await expect(page.getByText("1 song", { exact: true }).first()).toBeVisible();
		await page.getByRole("button", { name: "Playlist stats" }).click();
		await expect(page.getByRole("region", { name: "Most featured artists" })).toContainText("1 song");
		await expect(page.getByText("Stats cover the one song")).toBeVisible();
	});

	test("falls back to the legacy playlist tracks endpoint", async ({ page }) => {
		const log = await mockSpotify(page, { legacyPlaylistEndpoint: true });
		await page.goto("/playlist/playlist1");
		await expect(page.getByRole("row").first()).toBeVisible();
		await expect(page.getByRole("status").filter({ hasText: /^60 songs$/ })).toBeVisible();
		expect(log.requests.some((r) => r.path.includes("/playlists/playlist1/tracks"))).toBe(true);
	});

	test("a brand-new account sees helpful empty states everywhere [all sizes]", async ({ page }) => {
		const errors = trackErrors(page);
		await mockSpotify(page, { empty: true });
		const checks: [string, RegExp][] = [
			["/", /nothing playing|not enough listening|no plays yet/i],
			["/top/tracks", /not enough listening/i],
			["/top/artists", /no top artists/i],
			["/top/albums", /no top albums/i],
			["/top/genres", /no genre data|not enough/i],
			["/recent", /nothing played yet/i],
			["/library", /no playlists yet/i],
			["/library?tab=liked", /no liked songs/i],
			["/library?tab=albums", /no saved albums/i],
			["/library?tab=artists", /not following any artists/i],
			["/insights", /not enough listening|nothing/i],
			["/search?q=zzz", /no results/i],
			["/now-playing", /nothing is playing/i],
		];
		for (const [path, text] of checks) {
			await page.goto(path);
			await expect(page.getByText(text).first(), path).toBeVisible();
			expect(await sidewaysScroll(page), path).toBeLessThanOrEqual(1);
		}
		await noSeriousA11y(page, "empty now playing");
		expect(errors).toEqual([]);
	});

	test("an album longer than one page lists every track, and a one-track single says so", async ({ page, context }) => {
		const log = await mockSpotify(page, { albumSize: 80 });
		await page.goto("/album/album0");
		await expect(page.getByText(/^80 songs, /)).toBeVisible();
		expect(log.requests.filter((r) => r.path.startsWith("/albums/album0/tracks"))).toHaveLength(1);
		const single = await context.newPage();
		await mockSpotify(single, { albumSize: 1 });
		await single.goto("/album/album0");
		await expect(single.getByText(/^1 song, /)).toBeVisible();
	});

	test("erasing local data erases it before signing out, and says so when it can't", async ({ page }) => {
		let meDown = true;
		await mockSpotify(page);
		// The history is kept per account: until Spotify says who is signed in, none is loaded.
		await page.route("https://api.spotify.com/v1/me", (route) =>
			meDown ? webApiError(route, 503, "Service unavailable") : route.fallback(),
		);
		await page.goto("/settings");
		await page.getByRole("button", { name: "Sign out and erase data" }).click();
		const dialog = page.getByRole("dialog", { name: "Sign out and erase local data?" });
		await dialog.getByRole("button", { name: "Erase and sign out" }).click();
		await expect(dialog.getByRole("alert")).toContainText("Couldn't erase it, so you're still signed in.");
		expect(await page.evaluate(() => localStorage.getItem("ss.auth"))).not.toBeNull();
		await dialog.getByRole("button", { name: "Cancel" }).click();

		meDown = false;
		await page.reload();
		await page.getByRole("navigation").getByRole("link", { name: "Import history" }).first().click();
		await expect(page.getByText("Your saved history")).toBeVisible();
		await page.getByRole("navigation").getByRole("link", { name: "Settings" }).first().click();
		await page.evaluate(() => localStorage.setItem("ss.art", "{}"));
		await page.getByRole("button", { name: "Sign out and erase data" }).click();
		await dialog.getByRole("button", { name: "Erase and sign out" }).click();
		await expect(page.getByText("You're signed out, and this account's listening history was removed from this device.")).toBeVisible();
		const left = await page.evaluate(
			() =>
				new Promise<number>((resolve) => {
					const req = indexedDB.open("spotify-stats");
					req.onsuccess = () => {
						const count = req.result.transaction("datasets").objectStore("datasets").count();
						count.onsuccess = () => resolve(count.result);
					};
				}),
		);
		expect(left).toBe(0);
		// The covers' cache names songs from the history.
		expect(await page.evaluate(() => localStorage.getItem("ss.art"))).toBeNull();
	});

	test("signing out and erasing leaves just what the dialog says stays", async ({ page }) => {
		const shelf = { pins: [{ kind: "folder", id: "f1" }], folders: [{ id: "f1", name: "Road trip", playlists: [] }], labels: {} };
		await seedStorage(page, {
			"ss.playlist-shelf": { state: { byAccount: { "user:me": shelf } }, version: 1 },
			"ss.lyrics-offsets": { state: { byTrack: { track1: { ms: 400, at: Date.now() } } }, version: 1 },
			"ss.resume": { state: { songs: { "spotify:track:track1": { ms: 60_000, at: Date.now() } }, last: null }, version: 0 },
		});
		await mockSpotify(page);
		await page.goto("/import");
		await expect(page.getByText("Your saved history")).toBeVisible();
		await page.getByRole("navigation").getByRole("link", { name: "Settings" }).first().click();
		const stored = (key: string) => page.evaluate((k) => localStorage.getItem(k) ?? "", key);
		const clientId = JSON.parse(await stored("ss.settings")).state.clientId;
		expect(clientId).toBeTruthy();
		await page.getByRole("button", { name: "Sign out and erase data" }).click();
		const dialog = page.getByRole("dialog", { name: "Sign out and erase local data?" });
		await expect(dialog).toContainText(
			"Your settings, Client ID, folders, pins and lyrics timing stay here, and so does the history of any other account",
		);
		await dialog.getByRole("button", { name: "Erase and sign out" }).click();
		await expect(page.getByText("You're signed out, and this account's listening history was removed from this device.")).toBeVisible();
		expect(JSON.parse(await stored("ss.settings")).state.clientId).toBe(clientId);
		expect(await stored("ss.playlist-shelf")).toContain("Road trip");
		expect(await stored("ss.lyrics-offsets")).toContain('"ms":400');
		expect(await stored("ss.resume")).not.toContain("track1");
		expect(await stored("ss.auth")).toBe("");
	});

	test("playlists you can't access explain Spotify's restriction", async ({ page }) => {
		await mockSpotify(page, { fail: { "/playlists/playlist2/items": 403 } });
		await page.goto("/playlist/playlist2");
		await expect(page.getByText(/spotify didn't allow this/i)).toBeVisible();
	});

	test("unknown ids show not-found states", async ({ page }) => {
		const errors = trackErrors(page);
		await mockSpotify(page);
		for (const path of ["/playlist/does-not-exist", "/artist/nope", "/album/nope"]) {
			await page.goto(path);
			await expect(page.getByRole("heading", { name: "Not found" }), path).toBeVisible();
		}
		expect(errors).toEqual([]);
	});
});

test.describe("hostile data", () => {
	test("names, descriptions and links can't inject script or break layout", async ({ page }) => {
		const errors = trackErrors(page);
		await mockSpotify(page, { hostile: true });
		const opened: string[] = [];
		await page.exposeFunction("__recordOpen", (u: string) => opened.push(u));
		await page.addInitScript(() => {
			const orig = window.open.bind(window);
			window.open = (url?: string | URL, ...rest: unknown[]) => {
				(window as unknown as { __recordOpen: (u: string) => void }).__recordOpen(String(url));
				return url && /^(https|spotify):/i.test(String(url)) ? orig(url as string, ...(rest as [string?, string?])) : null;
			};
		});
		for (const path of ["/", "/top/tracks", "/top/artists", "/library", "/playlist/playlist0", "/artist/artist0", "/search?q=track"]) {
			await page.goto(path);
			await page.waitForLoadState("networkidle");
			expect(await sidewaysScroll(page), path).toBeLessThanOrEqual(1);
		}
		await page.goto("/top/tracks");
		await page.getByRole("button", { name: /more options for/i }).first().click();
		await page.getByRole("menuitem", { name: "Open in Spotify" }).click();
		await page.waitForTimeout(300);
		expect(opened.filter((u) => !/^(https|spotify):/i.test(u))).toEqual([]);
		expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
		expect(errors).toEqual([]);
	});

	test("on a 320 px phone, names that are one long word wrap instead of running off the screen", async ({ browser }) => {
		const context = await browser.newContext({ viewport: { width: 320, height: 700 }, isMobile: true, hasTouch: true });
		const page = await context.newPage();
		const errors = trackErrors(page);
		await mockSpotify(page, { hostile: true });
		for (const path of ["/playlist/playlist0", "/artist/artist0", "/album/album0", "/now-playing"]) {
			await page.goto(path);
			await expect(page.getByRole("heading", { level: 1, name: /onerror/ })).toBeVisible();
			await page.waitForLoadState("networkidle");
			expect(await sidewaysScroll(page), path).toBeLessThanOrEqual(1);
		}
		await page.getByRole("button", { name: "Add to playlist" }).click();
		const dialog = page.getByRole("dialog", { name: "Add to playlist" });
		await dialog.getByRole("button", { name: "New playlist" }).click();
		await dialog.getByRole("textbox", { name: "Name of the new playlist" }).fill("W".repeat(100));
		await dialog.getByRole("button", { name: "Create" }).click();
		const toast = page.getByText(`Added to “${"W".repeat(100)}”`);
		await expect(toast).toBeVisible();
		expect(await toast.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
		await page.goto("/search");
		await page.getByRole("searchbox", { name: "Search" }).fill("x".repeat(120));
		await expect(page.getByText(/^No results for/)).toBeVisible();
		expect(await sidewaysScroll(page), "search").toBeLessThanOrEqual(1);
		expect(errors).toEqual([]);
		await context.close();
	});
});

test.describe("stress", () => {
	test("a 10,000-track playlist loads, scrolls, searches and sorts", async ({ page }) => {
		test.setTimeout(120_000);
		const errors = trackErrors(page);
		await mockSpotify(page, { playlistSizes: [10_000, 20] });
		await page.goto("/playlist/playlist0");
		await expect(page.getByRole("status").filter({ hasText: /^10,000 songs$/ })).toBeVisible({ timeout: 60_000 });
		expect(await page.getByRole("row").count()).toBeLessThan(80);
		const main = page.locator("#main");
		for (let i = 0; i < 6; i++) await main.evaluate((el) => el.scrollBy(0, 4000));
		await expect(page.getByRole("row").first()).toBeVisible();
		const t0 = Date.now();
		await page.getByRole("searchbox", { name: "Search this playlist" }).fill("Track 99");
		await expect(page.getByText(/songs match “Track 99”/)).toBeVisible();
		expect(Date.now() - t0).toBeLessThan(3000);
		await page.getByLabel("Sort by").selectOption("duration");
		await page.getByRole("button", { name: "Playlist stats" }).click();
		await expect(page.getByRole("region", { name: "Most featured artists" })).toBeVisible();
		const heap = await page.evaluate(() => ((performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0) / 1_048_576);
		expect(heap).toBeLessThan(200);
		expect(errors).toEqual([]);
	});

	test("rapid navigation never shows an error", async ({ page }) => {
		const errors = trackErrors(page);
		await mockSpotify(page, { latency: 150 });
		await page.goto("/");
		const links = ["Top charts", "Recently played", "Insights", "Library", "Search", "Now playing", "Import history", "Settings", "Overview"];
		for (let round = 0; round < 3; round++) {
			for (const name of links) await page.getByRole("link", { name, exact: true }).first().click({ noWaitAfter: true });
		}
		await page.waitForTimeout(2000);
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		await expect(page.getByRole("alert")).toHaveCount(0);
		expect(errors).toEqual([]);
	});
});
