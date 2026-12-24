import { expect, test, type Page } from "@playwright/test";
import { fakeDesktop } from "./fake-desktop";
import { mockSpotify, type MockLog } from "./mock-spotify";
import { trackErrors } from "./helpers";

/**
 * Playlists, Liked Songs and the playlist list kept on this device (IndexedDB): opening at once
 * after a restart, checking with Spotify whether they changed, and what happens when that goes
 * wrong.
 */

/** The lists kept on this device, as "account:list" (without creating the database). */
async function keptLists(page: Page): Promise<string[]> {
	return page.evaluate(async () => {
		if (!(await indexedDB.databases()).some((d) => d.name === "ss.library")) return [];
		return new Promise<string[]>((resolve) => {
			const open = indexedDB.open("ss.library");
			open.onerror = () => resolve([]);
			open.onsuccess = () => {
				const d = open.result;
				if (!d.objectStoreNames.contains("index")) {
					d.close();
					resolve([]);
					return;
				}
				const keys = d.transaction("index").objectStore("index").getAllKeys();
				keys.onsuccess = () => {
					d.close();
					resolve(keys.result.map((k) => (k as string[]).join(":")));
				};
			};
		});
	});
}

/** The song count kept for a list ("playlist:playlist1", "liked"), or null when none is kept. */
async function keptTotal(page: Page, list: string): Promise<number | null> {
	return page.evaluate(async (key) => {
		if (!(await indexedDB.databases()).some((d) => d.name === "ss.library")) return null;
		return new Promise<number | null>((resolve) => {
			const open = indexedDB.open("ss.library");
			open.onerror = () => resolve(null);
			open.onsuccess = () => {
				const d = open.result;
				const get = d.transaction("index").objectStore("index").get(["me", key]);
				get.onsuccess = () => {
					d.close();
					resolve((get.result as { total?: number } | undefined)?.total ?? null);
				};
			};
		});
	}, list);
}

/** Requests to this API path wait until released, as on a slow connection. */
async function hold(page: Page, pathname: string): Promise<() => void> {
	let release!: () => void;
	const released = new Promise<void>((r) => (release = r));
	await page.route(
		(url) => url.hostname === "api.spotify.com" && url.pathname === `/v1${pathname}`,
		async (route) => {
			await released;
			await route.fallback();
		},
	);
	return release;
}

const songRequests = (log: MockLog, id: string, from: number) =>
	log.requests.slice(from).filter((r) => r.path.startsWith(`/playlists/${id}/items`)).length;

async function openAndKeep(page: Page, path: string, list: string) {
	await page.goto(path);
	await expect(page.getByRole("row").first()).toBeVisible();
	await expect.poll(() => keptLists(page)).toContain(`me:${list}`);
}

test.describe("kept playlists", () => {
	test("open at once after a restart and, unchanged, download none of their songs", async ({ page }) => {
		const errors = trackErrors(page);
		const log = await mockSpotify(page);
		await openAndKeep(page, "/playlist/playlist1", "playlist:playlist1");

		const from = log.requests.length;
		const release = await hold(page, "/playlists/playlist1");
		await page.reload();
		// The songs and the header, while Spotify hasn't said anything yet.
		await expect(page.getByRole("heading", { level: 1, name: "Playlist 2" })).toBeVisible();
		await expect(page.getByRole("status").filter({ hasText: /^60 tracks$/ })).toBeVisible();
		await expect(page.getByRole("row").first()).toContainText("Track");
		release();
		await expect.poll(() => log.requests.slice(from).some((r) => r.path === "/playlists/playlist1")).toBe(true);
		await page.waitForTimeout(500);
		expect(songRequests(log, "playlist1", from)).toBe(0);
		expect(errors).toEqual([]);
	});

	test("a sign-out this app didn't see (another version's) leaves none once it starts again", async ({ page }) => {
		await mockSpotify(page);
		await openAndKeep(page, "/playlist/playlist1", "playlist:playlist1");
		await page.evaluate(() => localStorage.removeItem("ss.auth"));
		await page.goto("/");
		await expect(page.getByRole("button", { name: "Connect Spotify" })).toBeVisible();
		await expect.poll(() => keptLists(page)).toEqual([]);
	});

	test("Clear cache forgets them, so they download again", async ({ page }) => {
		const log = await mockSpotify(page);
		await openAndKeep(page, "/playlist/playlist1", "playlist:playlist1");
		await page.goto("/settings");
		await page.getByRole("button", { name: "Clear cache" }).click();
		await expect.poll(() => keptLists(page)).toEqual([]);
		const from = log.requests.length;
		await page.goto("/playlist/playlist1");
		await expect(page.getByRole("row").first()).toBeVisible();
		expect(songRequests(log, "playlist1", from)).toBeGreaterThan(0);
	});

	test("changed in Spotify meanwhile: the copy shows, then the new songs replace it whole", async ({ page }) => {
		const errors = trackErrors(page);
		const log = await mockSpotify(page, { oddItems: true });
		await openAndKeep(page, "/playlist/playlist1", "playlist:playlist1");
		const table = page.getByRole("table", { name: "Tracks in Playlist 2" });
		const firstBefore = (await table.getByRole("row").first().textContent()) ?? "";
		// 60 items, of which 6 unavailable: 54 rows, local files among them, unplayable.
		await expect(page.getByRole("status").filter({ hasText: /^54 tracks$/ })).toBeVisible();
		await expect(table.getByRole("button", { name: "Play Local song 9" })).toBeDisabled();
		// The header has Spotify's count, and says why the list is shorter.
		await expect(page.getByRole("main").getByText(/60 tracks·6 unavailable·/)).toBeVisible();

		// Songs removed and the rest reversed, in Spotify's app.
		log.editPlaylist("playlist1", (ids) => {
			ids.splice(0, 10);
			ids.reverse();
		});
		const release = await hold(page, "/playlists/playlist1/items");
		await page.reload();
		await expect(table.getByRole("row").first()).toHaveText(firstBefore);
		await expect(page.getByRole("status").filter({ hasText: /^54 tracks$/ })).toBeVisible();
		release();
		await expect(page.getByRole("status").filter({ hasText: /^45 tracks$/ })).toBeVisible();
		await expect(table.getByRole("row").first()).not.toHaveText(firstBefore);
		// Kept again as it is now: a restart shows the new order straight away.
		const firstAfter = (await table.getByRole("row").first().textContent()) ?? "";
		// Spotify's count, which includes the items that aren't songs.
		await expect.poll(() => keptTotal(page, "playlist:playlist1")).toBe(50);
		const holdAgain = await hold(page, "/playlists/playlist1");
		await page.reload();
		await expect(table.getByRole("row").first()).toHaveText(firstAfter);
		await expect(table.getByRole("button", { name: /^Play Local song/ }).first()).toBeDisabled();
		holdAgain();
		expect(errors).toEqual([]);
	});

	test("a playlist deleted in Spotify says so, and its copy goes", async ({ page }) => {
		const log = await mockSpotify(page);
		await openAndKeep(page, "/playlist/playlist1", "playlist:playlist1");
		log.deletePlaylist("playlist1");
		await page.reload();
		await expect(page.getByRole("heading", { level: 1, name: "Not found" })).toBeVisible();
		await expect(page.getByRole("row")).toHaveCount(0);
		await expect.poll(() => keptLists(page)).not.toContain("me:playlist:playlist1");
	});

	test("offline, a kept playlist shows with a note that it may be out of date; one never opened can't", async ({
		page,
	}) => {
		await mockSpotify(page);
		await openAndKeep(page, "/playlist/playlist1", "playlist:playlist1");
		await page.route("https://api.spotify.com/**", (route) => route.abort("internetdisconnected"));
		await page.reload();
		await expect(page.getByRole("heading", { level: 1, name: "Playlist 2" })).toBeVisible();
		await expect(page.getByRole("row").first()).toBeVisible();
		const note = page.getByRole("status").filter({ hasText: "Showing the copy saved on this device" });
		await expect(note).toContainText("You're offline", { timeout: 20_000 });
		// Try again at the note's far edge, not straight after its words.
		const noteBox = await note.boundingBox();
		const retryBox = await note.getByRole("button", { name: "Try again" }).boundingBox();
		expect(noteBox!.x + noteBox!.width - (retryBox!.x + retryBox!.width)).toBeLessThan(24);

		// Back online: Try again checks it, and the note goes.
		await page.unroute("https://api.spotify.com/**");
		await note.getByRole("button", { name: "Try again" }).click();
		await expect(note).toHaveCount(0);

		await page.route("https://api.spotify.com/**", (route) => route.abort("internetdisconnected"));
		await page.goto("/playlist/playlist2");
		await expect(page.getByRole("heading", { level: 1, name: "You're offline" })).toBeVisible({ timeout: 20_000 });
	});

	test("Play and Shuffle wait for the whole list, not the songs that have arrived", async ({ page }) => {
		const errors = trackErrors(page);
		const log = await mockSpotify(page, { playlistSizes: [300], likedCount: 300 });
		let release!: () => void;
		const released = new Promise<void>((r) => (release = r));
		await page.route(
			(url) => /^\/v1\/(me\/tracks|playlists\/playlist0\/items)$/.test(url.pathname) && url.searchParams.has("offset"),
			async (route) => {
				await released;
				await route.fallback();
			},
		);
		await page.goto("/library?tab=liked");
		const main = page.locator("#main");
		await expect(main.getByRole("table", { name: "Liked songs" }).getByRole("row").first()).toBeVisible();
		await expect(main.getByRole("button", { name: "Play", exact: true })).toBeDisabled();
		await expect(main.getByRole("button", { name: "Shuffle", exact: true })).toBeDisabled();
		// What the search covers so far isn't all of them.
		await expect(page.getByRole("searchbox", { name: "Filter liked songs" })).toHaveAttribute(
			"placeholder",
			"Search liked songs",
		);

		// A playlist in its own order plays itself; sorted, Play would play the songs on screen.
		await page.goto("/playlist/playlist0");
		await expect(main.getByRole("table", { name: "Tracks in Playlist 1" }).getByRole("row").first()).toBeVisible();
		await expect(main.getByRole("button", { name: "Play", exact: true })).toBeEnabled();
		await page.getByLabel("Sort by").selectOption("title");
		await expect(main.getByRole("button", { name: "Play", exact: true })).toBeDisabled();
		await expect(main.getByRole("button", { name: "Shuffle", exact: true })).toBeEnabled();
		release();
		await expect(page.getByRole("status").filter({ hasText: /^300 tracks$/ })).toBeVisible();
		await main.getByRole("button", { name: "Play", exact: true }).click();
		await expect.poll(() => log.playBodies.at(-1)?.uris?.length).toBe(100);

		await page.goto("/library?tab=liked");
		await expect(page.getByRole("status").filter({ hasText: /^300 songs$/ })).toBeVisible();
		await expect(page.getByRole("searchbox", { name: "Filter liked songs" })).toHaveAttribute(
			"placeholder",
			"Search 300 liked songs",
		);
		const before = log.playBodies.length;
		await main.getByRole("button", { name: "Shuffle", exact: true }).click();
		await expect.poll(() => log.playBodies.length).toBeGreaterThan(before);
		expect(log.playBodies.at(-1)?.uris).toHaveLength(100);
		expect(errors).toEqual([]);
	});

	test("a long playlist shows its first songs while the rest arrive, through a rate limit, in order", async ({
		page,
	}) => {
		test.setTimeout(60_000);
		const errors = trackErrors(page);
		const log = await mockSpotify(page, {
			playlistSizes: [2_000],
			latency: [150, 400],
			rateLimitAt: { "/playlists/playlist0/items": [5, 6] },
		});
		await page.goto("/playlist/playlist0");
		const table = page.getByRole("table", { name: "Tracks in Playlist 1" });
		await expect(table.getByRole("row").first()).toContainText("Track 1");
		await expect(page.getByRole("status").filter({ hasText: /^Loading tracks · [\d,]+ of 2,000$/ })).toBeVisible();
		await expect(page.getByRole("status").filter({ hasText: /^2,000 tracks$/ })).toBeVisible({ timeout: 30_000 });
		// Each page once, a few at a time, plus the two Spotify refused.
		expect(songRequests(log, "playlist0", 0)).toBe(42);
		await page.locator("#main").evaluate((el) => el.scrollTo(0, el.scrollHeight));
		await expect(table.getByRole("row").last().getByRole("cell").first()).toHaveText("2000");
		expect(await page.getByRole("row").count()).toBeLessThan(80);
		expect(errors).toEqual([]);
	});

	test("a song in focus while a long playlist arrives keeps it as the rest come in", async ({ page }) => {
		const errors = trackErrors(page);
		await mockSpotify(page, { playlistSizes: [2_000, 140] });
		// A long list seen before, as most sessions will have: its code is loaded.
		await page.goto("/playlist/playlist1");
		await expect(page.getByRole("status").filter({ hasText: /^140 tracks$/ })).toBeVisible();
		let release!: () => void;
		const released = new Promise<void>((r) => (release = r));
		await page.route(
			(url) => url.pathname === "/v1/playlists/playlist0/items" && url.searchParams.has("offset"),
			async (route) => {
				await released;
				await route.fallback();
			},
		);
		await page.getByRole("link", { name: "Library" }).first().click();
		await page.getByRole("link", { name: "Playlist 1", exact: true }).click();
		const play = page
			.getByRole("table", { name: "Tracks in Playlist 1" })
			.getByRole("button", { name: "Play Track 27", exact: true });
		await expect(play).toBeVisible();
		// Arriving puts focus on the page's heading (120 ms on); from there, to the song.
		await expect(page.getByRole("heading", { level: 1, name: "Playlist 1" })).toBeFocused();
		await play.focus();
		release();
		await expect(page.getByRole("status").filter({ hasText: /^2,000 tracks$/ })).toBeVisible({ timeout: 30_000 });
		await expect(play).toBeFocused();
		expect(errors).toEqual([]);
	});

	test("another account never sees what the first one kept, and signing out forgets it all", async ({ page }) => {
		const log = await mockSpotify(page);
		await openAndKeep(page, "/playlist/playlist1", "playlist:playlist1");
		await page.goto("/library");
		await expect.poll(() => keptLists(page)).toContain("me:playlists");

		// Someone else signs in on this device; their Spotify can't see the first one's playlist.
		log.switchAccount("someone-else");
		await page.evaluate(() =>
			localStorage.setItem(
				"ss.auth",
				JSON.stringify({
					accessToken: "access-9",
					refreshToken: "refresh-9",
					expiresAt: Date.now() + 3_600_000,
					scope: "",
					login: "second",
				}),
			),
		);
		await page.route(
			(url) => url.pathname.startsWith("/v1/playlists/playlist1"),
			(route) =>
				route.fulfill({
					status: 404,
					contentType: "application/json",
					body: JSON.stringify({ error: { status: 404, message: "Not found" } }),
				}),
		);
		const releaseMe = await hold(page, "/me");
		const releaseDetails = await hold(page, "/playlists/playlist1");
		await page.goto("/playlist/playlist1");
		await expect(page.getByRole("status").filter({ hasText: "Loading tracks" })).toBeVisible();
		await page.waitForTimeout(500);
		await expect(page.getByRole("row")).toHaveCount(0);
		releaseMe();
		releaseDetails();
		await expect(page.getByRole("heading", { level: 1, name: "Not found" })).toBeVisible();
		await expect(page.getByRole("row")).toHaveCount(0);
		await expect.poll(() => keptLists(page)).not.toContain("me:playlist:playlist1");

		await page.goto("/library");
		await expect.poll(() => keptLists(page)).toEqual(["someone-else:playlists"]);
		await page.goto("/settings");
		// The Settings page's button: the sidebar has one too, there before the page arrives.
		await page.getByRole("main").getByRole("button", { name: "Sign out", exact: true }).click();
		await expect.poll(() => keptLists(page)).toEqual([]);
	});

	test("signing out in another tab while a long playlist downloads keeps nothing of it", async ({ page, context }) => {
		const errors = trackErrors(page);
		await mockSpotify(page, { playlistSizes: [2_000], latency: [150, 400] });
		await page.goto("/playlist/playlist0");
		await expect(page.getByRole("status").filter({ hasText: /^Loading tracks · / })).toBeVisible();
		const other = await context.newPage();
		await other.addInitScript(() => sessionStorage.setItem("mock-seeded", "1"));
		await mockSpotify(other);
		await other.goto("/settings");
		await other.getByRole("main").getByRole("button", { name: "Sign out", exact: true }).click();
		await expect(page.getByText("Your session ended in another Statsify tab.")).toBeVisible();
		await page.waitForTimeout(3_000);
		expect(await keptLists(page)).toEqual([]);
		expect(errors).toEqual([]);
	});

	test("past the 10,000 songs Statsify loads, Liked Songs says it shows the newest", async ({ page }) => {
		test.setTimeout(60_000);
		await mockSpotify(page, { likedCount: 10_010 });
		await page.goto("/library?tab=liked");
		await expect(page.getByRole("status").filter({ hasText: /^Your newest 10,000 of 10,010 songs$/ })).toBeVisible({
			timeout: 40_000,
		});
	});

	test("two tabs share what's kept: the second opens a playlist the first downloaded without its songs", async ({
		page,
		context,
	}) => {
		const log = await mockSpotify(page);
		await openAndKeep(page, "/playlist/playlist2", "playlist:playlist2");
		const second = await context.newPage();
		// The same sign-in as the first tab, not a fresh one.
		await second.addInitScript(() => sessionStorage.setItem("mock-seeded", "1"));
		const secondLog = await mockSpotify(second);
		await second.goto("/playlist/playlist2");
		await expect(second.getByRole("status").filter({ hasText: /^140 tracks$/ })).toBeVisible();
		await expect.poll(() => secondLog.requests.some((r) => r.path === "/playlists/playlist2")).toBe(true);
		expect(songRequests(secondLog, "playlist2", 0)).toBe(0);
		expect(songRequests(log, "playlist2", 0)).toBe(3);
	});

	test("a damaged or full store never stops a playlist loading", async ({ page }) => {
		const errors = trackErrors(page);
		await mockSpotify(page);
		await openAndKeep(page, "/playlist/playlist1", "playlist:playlist1");
		// Damage both records of the kept copy.
		await page.evaluate(
			() =>
				new Promise<void>((resolve) => {
					const open = indexedDB.open("ss.library");
					open.onsuccess = () => {
						const d = open.result;
						const tx = d.transaction(["lists", "index"], "readwrite");
						tx.objectStore("lists").put({ v: 1, rows: '{"a":[["x"]],"b":[],"t":[[0,"t",5]]}', playlist: { id: 3 } }, [
							"me",
							"playlist:playlist1",
						]);
						tx.objectStore("index").put({ version: 7, savedAt: "soon" }, ["me", "playlist:playlist1"]);
						tx.objectStore("lists").put("garbage", ["me", "liked"]);
						tx.oncomplete = () => {
							d.close();
							resolve();
						};
					};
				}),
		);
		await page.reload();
		await expect(page.getByRole("status").filter({ hasText: /^60 tracks$/ })).toBeVisible();
		await expect.poll(() => keptLists(page)).toContain("me:playlist:playlist1");

		// Storage full: every write fails, and nothing shows it.
		await page.addInitScript(() => {
			IDBObjectStore.prototype.put = () => {
				throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
			};
		});
		await page.goto("/playlist/playlist2");
		await expect(page.getByRole("status").filter({ hasText: /^140 tracks$/ })).toBeVisible();
		await page.goto("/library?tab=liked");
		await expect(page.getByRole("status").filter({ hasText: /^120 songs$/ })).toBeVisible();
		expect(errors).toEqual([]);
	});

	test("a song added or liked here is in the kept copies at once, and Liked Songs needs no download", async ({
		page,
	}) => {
		const log = await mockSpotify(page, {
			scope: "playlist-modify-private playlist-modify-public user-library-modify user-library-read",
		});
		await openAndKeep(page, "/playlist/playlist3", "playlist:playlist3");
		await page.goto("/library?tab=liked");
		await expect(page.getByRole("status").filter({ hasText: /^120 songs$/ })).toBeVisible();
		await expect.poll(() => keptLists(page)).toContain("me:liked");

		// From a song's menu on another page: into playlist 4, and Liked Songs.
		await page.goto("/playlist/playlist0");
		const menu = page
			.getByRole("table", { name: "Tracks in Playlist 1" })
			.getByRole("row")
			.nth(12)
			.getByRole("button", { name: /^More options for/ });
		const title = ((await menu.getAttribute("aria-label")) ?? "").replace("More options for ", "");
		await menu.click();
		await page.getByRole("menuitem", { name: "Add to playlist…" }).click();
		const dialog = page.getByRole("dialog", { name: "Add to playlist" });
		await dialog
			.getByRole("list", { name: "Your playlists" })
			.getByRole("button", { name: /^Playlist 4/ })
			.click();
		await expect(dialog).toBeHidden();
		await expect.poll(() => log.added.length).toBe(1);
		await menu.click();
		await page.getByRole("menuitem", { name: "Save to Liked Songs" }).click();
		await expect.poll(() => log.library.length).toBe(1);
		await expect.poll(() => keptTotal(page, "liked")).toBe(121);
		await expect.poll(() => keptTotal(page, "playlist:playlist3")).toBe(9);

		const from = log.requests.length;
		const releaseSongs = await hold(page, "/playlists/playlist3/items");
		await page.goto("/playlist/playlist3");
		await expect(page.getByRole("status").filter({ hasText: /^9 tracks$/ })).toBeVisible();
		await expect(page.getByRole("table").getByRole("row").last()).toContainText(title);
		releaseSongs();

		await page.goto("/library?tab=liked");
		await expect(page.getByRole("status").filter({ hasText: /^121 songs$/ })).toBeVisible();
		await expect(page.getByRole("table", { name: "Liked songs" }).getByRole("row").first()).toContainText(title);
		await page.waitForTimeout(500);
		expect(log.requests.slice(from).filter((r) => r.path.startsWith("/me/tracks"))).toHaveLength(1);
	});

	test("a song unliked while Liked Songs downloads the first time is gone once it has", async ({ page }) => {
		const errors = trackErrors(page);
		const log = await mockSpotify(page, { scope: "user-library-modify user-library-read", likedCount: 300 });
		// The songs after the first 50 are asked for, or answered, only after the change.
		let release!: () => void;
		const released = new Promise<void>((r) => (release = r));
		await page.route(
			(url) => url.pathname === "/v1/me/tracks" && url.searchParams.has("offset"),
			async (route) => {
				await released;
				await route.fallback();
			},
		);
		await page.goto("/library?tab=liked");
		const table = page.getByRole("table", { name: "Liked songs" });
		const menu = table
			.getByRole("row")
			.nth(1)
			.getByRole("button", { name: /^More options for/ });
		const title = ((await menu.getAttribute("aria-label")) ?? "").replace("More options for ", "");
		await menu.click();
		await page.getByRole("menuitem", { name: "Remove from Liked Songs" }).click();
		await expect.poll(() => log.library.length).toBe(1);
		release();
		await expect(page.getByRole("status").filter({ hasText: /^299 songs$/ })).toBeVisible();
		await expect(table.getByRole("button", { name: `Play ${title}`, exact: true })).toHaveCount(0);
		await expect.poll(() => keptTotal(page, "liked")).toBe(299);
		expect(errors).toEqual([]);
	});

	test("desktop: signing in again for a permission, then cancelling, keeps what this account kept", async ({
		page,
	}) => {
		await fakeDesktop(page);
		await mockSpotify(page, { scope: "user-library-read user-top-read playlist-modify-private" });
		await openAndKeep(page, "/playlist/playlist1", "playlist:playlist1");
		await page.goto("/now-playing");
		const heart = page.locator("#main").getByRole("button", { name: "Like", exact: true });
		await expect(heart).not.toHaveAttribute("aria-busy", "true");
		await heart.click();
		await page
			.getByRole("dialog", { name: "Allow Statsify to like songs" })
			.getByRole("button", { name: "Sign in again" })
			.click();
		const waiting = page.getByRole("status").filter({ hasText: "Finish signing in" });
		await waiting.getByRole("button", { name: "Cancel" }).click();
		// Still signed in as the same account, with the same sign-in: its playlist opens from what was kept.
		await expect(waiting).toBeHidden();
		await expect(page.getByRole("link", { name: "Library" }).first()).toBeVisible();
		await page.waitForTimeout(500);
		expect(await keptLists(page)).toContain("me:playlist:playlist1");
	});

	test("desktop: a saved copy that answers late keeps what its sign-in kept", async ({ page }) => {
		const desktop = await fakeDesktop(page);
		await mockSpotify(page);
		await openAndKeep(page, "/playlist/playlist1", "playlist:playlist1");
		await expect.poll(() => Boolean(desktop.savedState.get("ss.auth"))).toBe(true);
		// Windows ended the app and the WebView lost its storage. At the next start the shell's copy
		// answers late (a slow disk at boot): the app is on screen signed out until it does.
		await desktop.setFault("state_load", { delayMs: 8_000, times: 1 });
		await page.route("**/__statsify-closed", (route) =>
			route.fulfill({ contentType: "text/html", body: "<!doctype html><title>closed</title>" }),
		);
		await page.goto("/__statsify-closed");
		await page.evaluate(() => localStorage.clear());
		await page.goto("/");
		await expect(page.getByRole("button", { name: "Connect Spotify" })).toBeVisible();
		// Then the copy puts the sign-in back: the same account, with what it kept.
		await expect(page.getByRole("link", { name: "Library" }).first()).toBeVisible({ timeout: 15_000 });
		await page.waitForTimeout(500);
		expect(await keptLists(page)).toContain("me:playlist:playlist1");
	});

	test("the playlist grid opens at once after a restart", async ({ page }) => {
		await mockSpotify(page, { playlistSizes: Array.from({ length: 120 }, (_, i) => 5 + (i % 30)) });
		await page.goto("/library");
		await expect(page.getByRole("link", { name: "Playlist 120" })).toBeVisible();
		await expect.poll(() => keptLists(page)).toContain("me:playlists");
		const release = await hold(page, "/me/playlists");
		await page.reload();
		await expect(page.getByRole("link", { name: "Playlist 120" })).toBeVisible();
		release();
	});
});
