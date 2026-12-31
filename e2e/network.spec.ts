import { expect, test, type Page } from "@playwright/test";
import { openPage, overviewHeading, seedDemo, trackErrors, visit } from "./helpers";
import { mockSpotify } from "./mock-spotify";

/** Spotify refusing, failing or limiting requests, and the device offline. */

/** Open a playlist from the library, then come back, so that its page's code has loaded. */
async function warmUpPlaylistPage(page: Page, name: string) {
	await page.getByRole("navigation").getByRole("link", { name: "Library" }).first().click();
	await page.getByRole("main").getByRole("link", { name, exact: true }).click();
	await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
	await page.goBack();
}

test("rate limiting is retried transparently", async ({ page }) => {
	const log = await mockSpotify(page, { rateLimit: { "/me/top/artists": 2 } });
	await page.goto("/top/artists");
	await expect(page.locator("#main").getByRole("link", { name: "Artist 1", exact: true })).toBeVisible({
		timeout: 15_000,
	});
	expect(log.requests.filter((r) => r.path.startsWith("/me/top/artists")).length).toBeGreaterThanOrEqual(3);
});

test("asked to wait longer than it's worth, a view says for how long instead of asking again", async ({ page }) => {
	const log = await mockSpotify(page, { rateLimit: { "/me/top/artists": 10 }, retryAfter: 600 });
	await page.goto("/top/artists");
	const alert = page.getByRole("alert").filter({ hasText: "Spotify asked us to slow down" });
	await expect(alert).toContainText("about 10 minutes");
	await expect(alert.getByRole("button", { name: "Try again" })).toBeVisible();
	expect(log.requests.filter((r) => r.path.startsWith("/me/top/artists"))).toHaveLength(1);
});

test("failures read in plain words, not Spotify's developer messages", async ({ page }) => {
	const errors = trackErrors(page);
	await mockSpotify(page, { fail: { "/search": 503, "/me/top/tracks": 400 } });
	await page.goto("/search?q=track");
	const outage = page.getByRole("alert").filter({ hasText: "Spotify had a problem" });
	await expect(outage).toContainText("aren't answering properly");
	await expect(outage).not.toContainText("Something broke");
	await page.goto("/top/tracks");
	await expect(page.getByRole("alert").filter({ hasText: "Spotify didn't accept the request" })).toBeVisible();
	await expect(page.getByText("Something broke")).toHaveCount(0);
	expect(errors).toEqual([]);
});

test("a search whose library couldn't be read says so, rather than that nothing in it matches", async ({ page }) => {
	await mockSpotify(page, { fail: { "/me/top/tracks": 403, "/me/player/recently-played": 403 } });
	await page.goto("/search?q=zzzz");
	const library = page.getByRole("region", { name: "In your library" });
	const alert = library.getByRole("alert");
	await expect(alert).toContainText("Spotify didn't allow this");
	await expect(library.getByText("Nothing in your library matches")).toHaveCount(0);
	await alert.getByRole("button", { name: "Try again" }).click();
	await expect(alert).toBeVisible();
	await expect(page.getByRole("region", { name: "On Spotify" }).getByText("No results for “zzzz”")).toBeVisible();
});

test("Try again on an artist's page brings back everything that failed with it", async ({ page }) => {
	const fail: Record<string, number> = { "/artists/artist1": 403, "/me/top/tracks": 403 };
	await mockSpotify(page, { fail });
	await page.goto("/artist/artist1");
	const again = page.getByRole("button", { name: "Try again" });
	await expect(again).toHaveCount(1);
	// By now everything on the page has failed, not only the artist.
	await page.waitForLoadState("networkidle");
	for (const path of Object.keys(fail)) delete fail[path];
	await again.click();
	await expect(page.getByRole("heading", { level: 1, name: "Artist 2" })).toBeVisible();
	await expect(page.getByRole("region", { name: "Your ranking" }).getByText("#2")).toHaveCount(3);
	await expect(page.getByRole("region", { name: "Albums and singles" }).getByRole("link").first()).toBeVisible();
	await expect(again).toHaveCount(0);
});

test("a Wi-Fi sign-in page answering instead of Spotify reads as offline, not as an empty account", async ({
	page,
}) => {
	await mockSpotify(page, { portal: true });
	await page.goto("/top/tracks");
	await expect(page.getByRole("alert").filter({ hasText: "You're offline" })).toBeVisible({ timeout: 20_000 });
	await expect(page.getByText(/not enough listening/i)).toHaveCount(0);
});

test("the demo's plays that couldn't be fetched say so and come with Try again, rather than loading for ever", async ({
	page,
}) => {
	const errors = trackErrors(page);
	const code = /\/assets\/demo-[\w-]+\.js$/;
	await page.route(code, (route) => route.abort());
	await seedDemo(page);
	await page.goto("/streams");
	const problem = page.getByRole("main").getByRole("alert");
	await expect(problem).toContainText("Part of the app couldn't be downloaded.");
	await page.unroute(code);
	await problem.getByRole("button", { name: "Try again" }).click();
	await expect(page.getByRole("button", { name: /Show details$/ }).first()).toBeVisible();
	await expect(problem).toHaveCount(0);
	expect(errors).toEqual([]);
});

test("the demo keeps working when the device goes offline", async ({ page }) => {
	const errors = trackErrors(page);
	await seedDemo(page);
	await visit(page);
	await warmUpPlaylistPage(page, "Late Night Drive");
	await page.context().setOffline(true);
	await page.getByRole("main").getByRole("link", { name: "Focus Flow", exact: true }).click();
	await expect(page.getByRole("heading", { level: 1, name: "Focus Flow" })).toBeVisible();
	await expect(page.getByRole("main").getByRole("row").first()).toBeVisible();
	await page.context().setOffline(false);
	expect(errors).toEqual([]);
});

test("offline, Go to overview stays in the app, not on the browser's own page about the connection", async ({
	page,
}) => {
	await seedDemo(page);
	await visit(page);
	await page.context().setOffline(true);
	await openPage(page, "Import history");
	await expect(page.getByRole("heading", { level: 1, name: "This page couldn't load" })).toBeVisible();
	await page.getByRole("link", { name: "Go to overview" }).click();
	await expect(overviewHeading(page)).toBeVisible();
	await expect(page).toHaveURL(/:\d+\/$/);
});

test("a page that couldn't load while offline says so, and loads by itself when the connection is back", async ({
	page,
}) => {
	const errors = trackErrors(page);
	await mockSpotify(page);
	let offline = false;
	await page.route("https://api.spotify.com/**", (route) =>
		offline ? route.abort("internetdisconnected") : route.fallback(),
	);
	await visit(page);
	await warmUpPlaylistPage(page, "Playlist 1");
	offline = true;
	await page.context().setOffline(true);
	await page.getByRole("main").getByRole("link", { name: "Playlist 2", exact: true }).click();
	await expect(page.getByRole("alert").filter({ hasText: "You're offline" })).toBeVisible({ timeout: 20_000 });
	offline = false;
	await page.context().setOffline(false);
	await expect(page.getByRole("heading", { level: 1, name: "Playlist 2" })).toBeVisible();
	await expect(page.getByRole("alert").filter({ hasText: "You're offline" })).toHaveCount(0);
	expect(errors).toEqual([]);
});

test("a page that couldn't load loads by itself once Spotify can be reached again, though the browser stayed online", async ({
	page,
}) => {
	await page.clock.install();
	let reachable = false;
	await mockSpotify(page);
	await page.route("https://api.spotify.com/**", (route) =>
		reachable ? route.fallback() : route.abort("namenotresolved"),
	);
	await page.goto("/top/artists");
	const offline = page.getByRole("alert").filter({ hasText: "You're offline" });
	await expect(async () => {
		await page.clock.runFor(1_000);
		await expect(offline).toBeVisible({ timeout: 100 });
	}).toPass();
	reachable = true;
	await page.clock.runFor(30_000);
	await expect(page.getByRole("main").getByRole("link", { name: "Artist 1", exact: true })).toBeVisible();
	await expect(offline).toHaveCount(0);
});
