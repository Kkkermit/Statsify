import { expect, test, type Page } from "@playwright/test";
import { fakeDesktop } from "./fake-desktop";
import { box, seedDemo, trackErrors } from "./helpers";
import { mockSpotify } from "./mock-spotify";

/**
 * Races and slow networks: saves and imports that outlive their page, two tabs sharing storage, the
 * device going offline, and focus while a page is still arriving.
 */

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Open a playlist from the library, then come back, so its page code is already loaded. */
async function warmUpPlaylistPage(page: Page, name: string) {
	await page.getByRole("navigation").getByRole("link", { name: "Library" }).first().click();
	await page.getByRole("main").getByRole("link", { name, exact: true }).click();
	await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
	await page.goBack();
}

test("a slow save to Spotify isn't offered again after leaving the page and coming back", async ({ page }) => {
	const log = await mockSpotify(page, { scope: "user-top-read playlist-modify-private" });
	let slow = false;
	await page.route("https://api.spotify.com/v1/me/playlists", async (route) => {
		if (slow && route.request().method() === "POST") await pause(3_000);
		return route.fallback();
	});
	await page.goto("/streams?range=24h");
	const group = page.getByRole("group", { name: "Top songs as a playlist" });
	await expect(group).toBeVisible({ timeout: 20_000 });
	slow = true;
	await group.getByRole("button", { name: /^Save to Spotify/ }).dblclick();
	await page.getByRole("navigation").getByRole("link", { name: "Overview" }).first().click();
	await expect(page.getByRole("heading", { level: 1, name: /good (morning|afternoon|evening)|up late/i })).toBeVisible();
	await page.goBack();
	await expect(group.getByRole("button", { name: /^Saving…/ })).toBeDisabled();
	await expect(group.getByRole("button", { name: /^Save to Spotify/ })).toBeEnabled({ timeout: 10_000 });
	expect(log.created).toHaveLength(1);
	expect(log.created[0].uris.length).toBeGreaterThan(0);
});

/** An Extended streaming history file of `n` plays, one an hour from New Year's Day 2024. */
const exported = (n: number) => ({
	name: "Streaming_History_Audio_2024.json",
	mimeType: "application/json",
	buffer: Buffer.from(
		JSON.stringify(
			Array.from({ length: n }, (_, i) => ({
				ts: new Date(Date.UTC(2024, 0, 1) + i * 3_600_000).toISOString(),
				ms_played: 200_000,
				master_metadata_track_name: `Song ${i % 7}`,
				master_metadata_album_artist_name: "Band",
				master_metadata_album_album_name: "LP",
				platform: "Windows 10",
				conn_country: "GB",
			})),
		),
	),
});
const go = (page: Page, name: string) => page.getByRole("navigation", { name: /main/i }).getByRole("link", { name, exact: true }).click();

test("an import goes on while other pages are open, and is where it was on coming back", async ({ page }) => {
	const errors = trackErrors(page);
	await mockSpotify(page, { empty: true });
	let arrive = () => undefined as void;
	const held = new Promise<void>((resolve) => (arrive = resolve));
	await page.route("**/import.worker-*.js", async (route) => {
		await held;
		return route.continue();
	});
	await page.goto("/import");
	await page.locator('input[type="file"]').setInputFiles(exported(30));
	const reading = page.getByRole("status").filter({ hasText: "Reading your history…" });
	await expect(reading).toBeVisible();
	await go(page, "Overview");
	await expect(page.getByRole("heading", { level: 1, name: /Test/ })).toBeVisible();
	await go(page, "Import history");
	// Still reading, with its way out, rather than asking for the files again.
	await expect(reading.getByRole("button", { name: "Cancel import" })).toBeVisible();
	await expect(page.getByRole("button", { name: "Choose files" })).toHaveCount(0);
	await go(page, "Overview");
	arrive();
	await expect(page.getByText("Imported 30 plays", { exact: true })).toBeVisible();
	await go(page, "Import history");
	await expect(page.getByRole("heading", { name: "Import complete" })).toBeVisible();
	// Seen once: the next visit starts afresh.
	await go(page, "Overview");
	await go(page, "Import history");
	await expect(page.getByRole("heading", { name: "Your saved history" })).toBeVisible();
	await expect(page.getByRole("heading", { name: "Import complete" })).toHaveCount(0);
	expect(errors).toEqual([]);
});

test("an import can be cancelled until it is being saved, and one that fails says so on any page", async ({ page }) => {
	const desktop = await fakeDesktop(page, { faults: { history_load: { delayMs: 6_000, times: 1 } } });
	await mockSpotify(page, { empty: true });
	await page.goto("/import");
	const files = page.locator('input[type="file"]');
	// Before the history has even opened: cancelled at once, not when its turn comes.
	await files.setInputFiles(exported(30));
	await page.getByRole("button", { name: "Cancel import" }).click();
	await expect(page.getByText("Import cancelled", { exact: true })).toBeVisible({ timeout: 2_000 });
	await expect(page.getByRole("button", { name: "Choose files" })).toBeVisible();
	await expect(page.getByText("New plays saved")).toBeVisible();
	expect(desktop.history.plays("me")).toBeNull();

	await desktop.setFault("history_apply", { delayMs: 2_000, error: "database or disk is full", times: 1 });
	await files.setInputFiles(exported(30));
	await expect(page.getByText("Saving your history…")).toBeVisible();
	await expect(page.getByRole("button", { name: "Cancel import" })).toBeHidden();
	await go(page, "Overview");
	await expect(page.getByText("Couldn't import your history")).toBeVisible();
	await expect(page.getByText("database or disk is full")).toBeVisible();
	await go(page, "Import history");
	await expect(page.getByRole("alert").filter({ hasText: "database or disk is full" })).toBeVisible();

	await files.setInputFiles(exported(30));
	await expect(page.getByRole("heading", { name: "Import complete" })).toBeVisible();
	expect(desktop.history.plays("me")).toHaveLength(30);
	// Deleted again: nothing says the import is complete any more.
	await page.getByRole("button", { name: "Delete history" }).click();
	await page.getByRole("dialog").getByRole("button", { name: "Delete", exact: true }).click();
	await expect(page.getByText("History deleted")).toBeVisible();
	await expect(page.getByRole("heading", { name: "Import complete" })).toHaveCount(0);
});

test("two tabs: an import in one shows in the other, and so does deleting it", async ({ context }) => {
	const a = await context.newPage();
	const b = await context.newPage();
	for (const tab of [a, b]) await mockSpotify(tab, { empty: true });
	await b.goto("/streams?range=all");
	await expect(b.getByRole("heading", { name: "No listening history yet" })).toBeVisible();
	await a.goto("/import");
	await a.locator('input[type="file"]').setInputFiles(exported(30));
	await expect(a.getByRole("heading", { name: "Import complete" })).toBeVisible();
	await expect(b.getByRole("region", { name: "Every play" })).toContainText("30 plays");
	await a.getByRole("button", { name: "Delete history" }).click();
	await a.getByRole("dialog").getByRole("button", { name: "Delete", exact: true }).click();
	await expect(b.getByRole("heading", { name: "No listening history yet" })).toBeVisible();
});

test("two tabs: a folder made in one survives a pin made in the other", async ({ context }) => {
	const a = await context.newPage();
	const b = await context.newPage();
	for (const tab of [a, b]) {
		await seedDemo(tab);
		await tab.goto("/library");
		await expect(tab.getByRole("heading", { level: 1 })).toBeVisible();
	}
	await a.getByRole("main").getByRole("button", { name: "New folder" }).click();
	await a.getByRole("dialog", { name: "New folder" }).getByRole("textbox").fill("Made in tab A");
	await a.keyboard.press("Enter");
	await expect(a.getByRole("main").getByRole("link", { name: /Made in tab A/ })).toBeVisible();
	// The other tab shows it without a reload...
	await expect(b.getByRole("main").getByRole("link", { name: /Made in tab A/ })).toBeVisible();

	// ...and pinning a playlist there keeps it.
	const card = b.locator(".card-interactive").filter({ has: b.getByRole("link", { name: "Focus Flow", exact: true }) });
	await card.hover();
	await card.getByRole("button", { name: "More for Focus Flow" }).click();
	await b.getByRole("menuitem", { name: "Pin to sidebar" }).click();
	await expect(a.getByRole("list", { name: "Pinned" }).getByRole("link", { name: "Focus Flow" })).toBeVisible();
	for (const tab of [a, b]) {
		await tab.reload();
		await expect(tab.getByRole("main").getByRole("link", { name: /Made in tab A/ })).toBeVisible();
		await expect(tab.getByRole("list", { name: "Pinned" }).getByRole("link", { name: "Focus Flow" })).toBeVisible();
	}
});

test("two tabs: changing the theme in one doesn't get undone by the other", async ({ context }) => {
	const a = await context.newPage();
	const b = await context.newPage();
	for (const tab of [a, b]) {
		await seedDemo(tab);
		await tab.goto("/settings");
		await expect(tab.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
	}
	await a.getByRole("radio", { name: /^Light/ }).click();
	await expect(a.locator("html")).toHaveAttribute("data-theme", "light");
	await expect(b.locator("html")).toHaveAttribute("data-theme", "light");
	await b.getByRole("switch", { name: "Show lyrics" }).click();
	await a.reload();
	await expect(a.locator("html")).toHaveAttribute("data-theme", "light");
});

test("two tabs: signing out in one signs out the other, whose token refresh can't sign the browser back in", async ({ context }) => {
	const a = await context.newPage();
	const b = await context.newPage();
	const logs = [await mockSpotify(a), await mockSpotify(b)];
	await a.goto("/settings");
	await b.goto("/");
	await expect(b.getByRole("heading", { level: 1, name: /good (morning|afternoon|evening)|up late/i })).toBeVisible();
	await a.getByRole("main").getByRole("button", { name: "Sign out", exact: true }).click();
	await expect(a.getByRole("button", { name: "Connect Spotify" })).toBeVisible();
	// The other tab leaves the account too, and says why.
	await expect(b.getByRole("button", { name: "Connect Spotify" })).toBeVisible();
	await expect(b.getByRole("alert")).toContainText("Your session ended in another Statsify tab.");
	// Nothing in it asks Spotify for anything any more, a new token least of all.
	const requests = logs[1].requests.length;
	await pause(1_500);
	expect(logs[1].requests.length).toBe(requests);
	expect(logs[1].tokenRequests).toHaveLength(0);
	expect(await b.evaluate(() => localStorage.getItem("ss.auth"))).toBeNull();
	await a.reload();
	await expect(a.getByRole("button", { name: "Connect Spotify" })).toBeVisible();
});

test("two tabs: a token refreshed in one is used by the other, which stays signed in", async ({ context }) => {
	const a = await context.newPage();
	const b = await context.newPage();
	const [logA, logB] = [await mockSpotify(a), await mockSpotify(b)];
	for (const tab of [a, b]) {
		await tab.goto("/");
		await expect(tab.getByRole("heading", { level: 1, name: /good (morning|afternoon|evening)|up late/i })).toBeVisible();
	}
	// Tab A's next request finds its token expired, so it refreshes.
	let expire = true;
	await a.route("https://api.spotify.com/v1/me/top/**", (route) => {
		if (!expire) return route.fallback();
		expire = false;
		return route.fulfill({ status: 401, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ error: { status: 401, message: "The access token expired" } }) });
	});
	await a.getByRole("navigation").getByRole("link", { name: "Top charts" }).first().click();
	await expect(a.getByRole("heading", { level: 1, name: "Top tracks" })).toBeVisible();
	await expect.poll(() => logA.tokenRequests.length).toBe(1);
	// Tab B carries on with the new token, without a refresh of its own.
	await b.getByRole("navigation").getByRole("link", { name: "Top charts" }).first().click();
	await expect(b.getByRole("heading", { level: 1, name: "Top tracks" })).toBeVisible();
	await expect.poll(() => logB.requests.at(-1)?.auth).toBe("Bearer access-2");
	expect(logB.tokenRequests).toHaveLength(0);
});

test("two tabs refreshing at the same moment both stay signed in, though Spotify refuses the second first", async ({ context }) => {
	const tabs = [await context.newPage(), await context.newPage()];
	let expired = false;
	let asked = 0;
	const refused: string[] = [];
	for (const tab of tabs) {
		await mockSpotify(tab);
		await tab.route("https://api.spotify.com/v1/**", (route) =>
			expired && route.request().headers().authorization === "Bearer access-0"
				? route.fulfill({ status: 401, headers: { "access-control-allow-origin": "*" }, json: { error: { status: 401, message: "The access token expired" } } })
				: route.fallback(),
		);
		// Spotify takes a refresh token once, and its answers can cross: the tab that comes second hears
		// that the token is spent while the first one's new tokens are still on their way.
		await tab.route("https://accounts.spotify.com/api/token", async (route) => {
			const headers = { "access-control-allow-origin": "*" };
			if (++asked > 1) {
				refused.push(new URLSearchParams(route.request().postData() ?? "").get("refresh_token") ?? "");
				return route.fulfill({ status: 400, headers, json: { error: "invalid_grant", error_description: "Refresh token revoked" } });
			}
			await expect.poll(() => refused.length, { timeout: 15_000 }).toBe(1);
			await pause(500);
			return route.fulfill({ status: 200, headers, json: { access_token: "access-new", refresh_token: "refresh-new", expires_in: 3600, scope: "" } });
		});
		await tab.goto("/top/tracks");
		await expect(tab.getByRole("heading", { level: 1, name: "Your top tracks" })).toBeVisible();
	}
	expired = true;
	await Promise.all(tabs.map((tab) => tab.getByRole("link", { name: "Library", exact: true }).first().click()));
	for (const tab of tabs) await expect(tab.getByRole("main").getByText("Playlist 1", { exact: true })).toBeVisible({ timeout: 20_000 });
	expect(refused).toEqual(["refresh-0"]);
	await expect.poll(() => tabs[0].evaluate(() => JSON.parse(localStorage.getItem("ss.auth") ?? "{}").refreshToken)).toBe("refresh-new");
});

test("a preview and the full-screen player left open don't carry over into the next session", async ({ context }) => {
	const page = await context.newPage();
	await mockSpotify(page);
	await page.goto("/playlist/playlist0");
	await page.getByRole("button", { name: /^More options for Track/ }).first().click();
	await page.getByRole("menuitem", { name: "Play 30-second preview" }).click();
	const preview = page.getByRole("complementary", { name: /^Preview: Track/ });
	await expect(preview).toBeVisible();
	await page.keyboard.press("f");
	await expect(page.getByRole("dialog", { name: /^Full-screen/ })).toBeVisible();
	// The session ends under them: signed out in another tab.
	const other = await context.newPage();
	await other.goto("/setup");
	await other.evaluate(() => localStorage.removeItem("ss.auth"));
	const demo = page.getByRole("button", { name: "Explore the demo" });
	await expect(demo).toBeVisible();
	await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);
	await demo.click();
	await expect(page.getByRole("heading", { level: 1, name: /Demo$/ })).toBeVisible();
	await expect(page.getByRole("dialog")).toHaveCount(0);
	await expect(preview).toHaveCount(0);
});

test("desktop: the tray stops naming the last account's song once it's signed out", async ({ page }) => {
	const desktop = await fakeDesktop(page);
	await mockSpotify(page);
	await page.goto("/");
	const tooltip = async () => ((await desktop.calls()).filter((c) => c.cmd === "set_tray_tooltip").at(-1)?.args as { text: string } | undefined)?.text;
	await expect.poll(tooltip).toBe("Track 1 · Artist 1");
	await page.getByRole("button", { name: "Sign out" }).first().click();
	await expect(page.getByRole("button", { name: "Connect Spotify" })).toBeVisible();
	await expect.poll(tooltip).toBe("Statsify");
});

test("two tabs: a sign-in as someone else in one closes the other's song details", async ({ context }) => {
	const a = await context.newPage();
	const b = await context.newPage();
	await mockSpotify(a);
	await mockSpotify(b);
	await b.goto("/streams?range=24h");
	await b.getByRole("region", { name: /your songs/i }).getByRole("button").filter({ hasText: /\w/ }).first().click();
	const details = b.getByRole("dialog");
	await expect(details.getByText("First listened", { exact: true })).toBeVisible();
	// Another account signs in in tab A: tab B's open details were about a song of the first one.
	await a.goto("/setup");
	await a.evaluate(() =>
		localStorage.setItem("ss.auth", JSON.stringify({ accessToken: "other", refreshToken: "other-r", expiresAt: Date.now() + 3_600_000, scope: "", login: "someone-else" })),
	);
	await expect(details).toBeHidden();
	await expect(b.getByRole("heading", { level: 1, name: "Streams" })).toBeVisible();
});

test("two tabs: a playlist being saved from one account's stats isn't made in the account that signs in meanwhile", async ({ context }) => {
	const a = await context.newPage();
	const b = await context.newPage();
	await mockSpotify(a);
	const log = await mockSpotify(b, { scope: "user-top-read playlist-modify-private" });
	let slow = false;
	await b.route("https://api.spotify.com/v1/me", async (route) => {
		if (slow) await pause(1_500);
		return route.fallback();
	});
	await b.goto("/streams?range=24h");
	const group = b.getByRole("group", { name: "Top songs as a playlist" });
	await expect(group).toBeVisible({ timeout: 20_000 });
	slow = true;
	await group.getByRole("button", { name: /^Save to Spotify/ }).click();
	await a.goto("/setup");
	await a.evaluate(() =>
		localStorage.setItem("ss.auth", JSON.stringify({ accessToken: "other", refreshToken: "other-r", expiresAt: Date.now() + 3_600_000, scope: "", login: "someone-else" })),
	);
	await pause(2_500);
	expect(log.created).toEqual([]);
});

test("a menu open as another page opens keeps its focus, so Esc still closes it", async ({ page }) => {
	await seedDemo(page);
	await page.goto("/library");
	await page.getByRole("link", { name: "Focus Flow", exact: true }).click();
	await expect(page.getByRole("heading", { level: 1, name: "Focus Flow" })).toBeFocused();
	const account = page.getByRole("button", { name: "Account", exact: true });
	await account.click();
	const menu = page.getByRole("menu", { name: "Account" });
	await expect(menu).toBeVisible();
	await page.goBack();
	await expect(page.getByRole("heading", { level: 1, name: "Library" })).toBeVisible();
	// Longer than the page takes to move focus to its heading.
	await page.waitForTimeout(400);
	expect(await menu.evaluate((m) => m.contains(document.activeElement))).toBe(true);
	await page.keyboard.press("Escape");
	await expect(menu).toHaveCount(0);
	await expect(account).toBeFocused();
});

test("Back closes a dialog over the page, rather than changing the page unseen behind it", async ({ page }) => {
	await seedDemo(page);
	await page.goto("/library");
	const heading = (name: string) => page.getByRole("heading", { level: 1, name });
	const player = page.getByRole("region", { name: "Player" });
	const dialogs = page.getByRole("dialog");
	const overStreams = async (open: () => Promise<void>) => {
		await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Streams", exact: true }).click();
		await expect(heading("Streams")).toBeFocused();
		await open();
		await expect(dialogs).toBeVisible();
		await page.goBack();
		await expect(heading("Library")).toBeFocused();
		await expect(dialogs).toHaveCount(0);
	};
	await expect(heading("Library")).toBeVisible();
	await overStreams(() => page.getByRole("main").getByRole("button", { name: /Show details$/ }).first().click());
	await overStreams(() => player.getByRole("button", { name: /Change device/ }).click());
});

test("a double-click on what closes a toast or a preview presses nothing behind it", async ({ page }) => {
	// On a phone's screen a toast covers the top bar's Account button, and a preview the songs.
	await page.setViewportSize({ width: 390, height: 844 });
	await seedDemo(page);
	await page.goto("/settings");
	await page.getByRole("button", { name: "Clear cache" }).click();
	await page.getByRole("button", { name: "Dismiss notification" }).dblclick();
	await expect(page.locator("[data-toast]")).toHaveCount(0);
	await expect(page.getByRole("menu")).toHaveCount(0);
	// The keyboard goes on from the page.
	await expect(page.getByRole("main")).toBeFocused();

	await page.goto("/library?tab=liked");
	const player = page.getByRole("region", { name: "Player" });
	await expect(player).toContainText("Cherry Cola");
	// Once every song is in: a menu opened while they still arrive closes.
	await expect(page.getByRole("status").filter({ hasText: /^\d+ songs$/ })).toBeVisible({ timeout: 20_000 });
	await page.getByRole("button", { name: /^More options for/ }).nth(3).click();
	await page.getByRole("menuitem", { name: "Play 30-second preview" }).click();
	const close = page.getByRole("button", { name: "Close preview" });
	await close.dblclick();
	await expect(close).toHaveCount(0);
	await expect(page.getByRole("menu")).toHaveCount(0);
	await expect(player).toContainText("Cherry Cola");
	await expect(page.getByRole("main")).toBeFocused();
	// On More, the second press lands on the sheet's scrim, or on the sheet sliding up under the finger.
	await page.getByRole("button", { name: "More", exact: true }).dblclick();
	await expect(page.getByRole("dialog", { name: "More" })).toBeVisible();
});

test("the keys that scroll work before anything has focus, in the app and on the pages outside it", async ({ page }) => {
	const scrolled = () => page.evaluate(() => Math.max(...[...document.querySelectorAll("main, :has(> main)")].map((el) => el.scrollTop)));
	await page.goto("/");
	await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
	await page.keyboard.press("PageDown");
	await expect.poll(scrolled).toBeGreaterThan(200);
	// Set-up opens on its heading, which screen readers read out, and scrolls from there.
	await page.getByRole("button", { name: "Connect Spotify" }).click();
	await expect(page.getByRole("heading", { name: "Connect to Spotify" })).toBeFocused();
	await page.getByRole("link", { name: "Back" }).click();
	await expect(page.getByRole("heading", { level: 1 })).toBeFocused();

	await seedDemo(page);
	await page.goto("/");
	await expect(page.getByRole("heading", { level: 1 })).toContainText("Demo");
	await expect(page.locator("body")).toBeFocused();
	await page.keyboard.press("PageDown");
	await expect.poll(scrolled).toBeGreaterThan(200);
});

test("a slow double-click on a song's title opens its stats and leaves them open", async ({ page }) => {
	// Wide enough for the titles to be beside the dialog, not under it.
	await page.setViewportSize({ width: 1920, height: 1080 });
	await seedDemo(page);
	await page.goto("/top/tracks");
	const title = page.getByRole("button", { name: "Paper Planes", exact: true }).first();
	await title.click({ trial: true });
	const at = await box(title);
	const press = async (clickCount: number) => {
		await page.mouse.move(at.x + 10, at.y + 10);
		await page.mouse.down({ clickCount });
		await page.mouse.up({ clickCount });
	};
	await press(1);
	const stats = page.getByRole("dialog", { name: "Paper Planes" });
	await expect(stats).toBeVisible();
	// The second click lands on the backdrop.
	await press(2);
	await page.waitForTimeout(300);
	await expect(stats).toBeVisible();
	await page.mouse.click(5, 300);
	await expect(stats).toBeHidden();
});

test("a preview left open hides nothing: the last song's menu, nor the phone's More sheet", async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await seedDemo(page);
	await page.goto("/library?tab=liked");
	await expect(page.getByRole("status").filter({ hasText: "420 songs" })).toBeVisible({ timeout: 20_000 });
	await page.getByRole("button", { name: /^More options for/ }).nth(3).click();
	await page.getByRole("menuitem", { name: "Play 30-second preview" }).click();
	const preview = page.getByRole("complementary", { name: /^Preview: / });
	await expect(preview).toBeVisible();

	await page.getByRole("main").focus();
	await page.keyboard.press("End");
	const last = page.getByRole("button", { name: /^More options for/ }).last();
	await expect(page.getByText("420", { exact: true })).toBeVisible();
	await expect.poll(async () => (await box(last)).y + (await box(last)).height).toBeLessThan((await box(preview)).y);
	await last.click();
	await expect(page.getByRole("menu")).toBeVisible();
	await page.keyboard.press("Escape");

	await page.getByRole("button", { name: "More", exact: true }).click();
	const sheet = page.getByRole("dialog", { name: "More" });
	await expect(sheet).toBeVisible();
	// Esc closes the sheet alone.
	await page.keyboard.press("Escape");
	await expect(sheet).toHaveCount(0);
	await expect(preview).toBeVisible();
	await page.getByRole("button", { name: "More", exact: true }).click();
	await sheet.getByRole("link", { name: "Now playing" }).click();
	await expect(page).toHaveURL(/\/now-playing$/);
});

test("closing a toast over the full-screen player leaves the keyboard in the player", async ({ page }) => {
	await mockSpotify(page, { fail: { "/me/player/next": 500 } });
	await page.goto("/now-playing");
	await expect(page.getByRole("region", { name: "Player" })).toContainText("Track 1");
	await page.locator("body").press("f");
	const player = page.getByRole("dialog", { name: "Full-screen player" });
	await expect(player).toBeVisible();
	await page.keyboard.press("Shift+ArrowRight");
	await page.getByRole("button", { name: "Dismiss notification" }).click();
	await expect(player).toBeFocused();
});

test("Alt + arrow on a playlist inside a pinned folder doesn't move the folder", async ({ page }) => {
	await seedDemo(page);
	await page.goto("/library");
	await expect(page.getByRole("main").getByRole("link", { name: "Focus Flow", exact: true })).toBeVisible();
	const id = (name: string) => page.getByRole("main").getByRole("link", { name, exact: true }).first().evaluate((a) => a.getAttribute("href")!.split("/")[2]);
	const [late, focus, gym] = [await id("Late Night Drive"), await id("Focus Flow"), await id("Gym Rotation")];
	await page.evaluate(
		({ late, focus, gym }) => {
			localStorage.setItem("ss.sidebar-open-folders", JSON.stringify(["f1"]));
			const shelf = { pins: [{ kind: "folder", id: "f1" }, { kind: "playlist", id: gym }], folders: [{ id: "f1", name: "Evenings", playlists: [late, focus] }], labels: {} };
			localStorage.setItem("ss.playlist-shelf", JSON.stringify({ state: { byAccount: { demo: shelf } }, version: 1 }));
		},
		{ late, focus, gym },
	);
	await page.reload();
	const pins = page.getByRole("list", { name: "Pinned" }).locator(":scope > li");
	await expect(pins).toHaveCount(2);
	await expect(pins.first()).toContainText("Evenings");
	await page.getByRole("list", { name: "Evenings" }).getByRole("link").first().focus();
	await page.keyboard.press("Alt+ArrowDown");
	await page.waitForTimeout(300);
	await expect(pins.first()).toContainText("Evenings");
	// The folder's own row still moves.
	await page.getByRole("list", { name: "Pinned" }).getByRole("link", { name: "Evenings" }).focus();
	await page.keyboard.press("Alt+ArrowDown");
	await expect(pins.last()).toContainText("Evenings");
});

test("the demo's plays that couldn't be fetched say so and come with Try again, rather than loading for ever", async ({ page }) => {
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
	await page.goto("/");
	await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
	await warmUpPlaylistPage(page, "Late Night Drive");
	await page.context().setOffline(true);
	await page.getByRole("main").getByRole("link", { name: "Focus Flow", exact: true }).click();
	await expect(page.getByRole("heading", { level: 1, name: "Focus Flow" })).toBeVisible();
	await expect(page.getByRole("main").getByRole("row").first()).toBeVisible();
	await page.context().setOffline(false);
	expect(errors).toEqual([]);
});

test("a page that couldn't load while offline says so, and loads by itself when the connection is back", async ({ page }) => {
	const errors = trackErrors(page);
	await mockSpotify(page);
	let offline = false;
	await page.route("https://api.spotify.com/**", (route) => (offline ? route.abort("internetdisconnected") : route.fallback()));
	await page.goto("/");
	await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
	await warmUpPlaylistPage(page, "Playlist 1");
	offline = true;
	await page.context().setOffline(true);
	await page.getByRole("main").getByRole("link", { name: "Playlist 2", exact: true }).click();
	// Says so, instead of a skeleton waiting for the network.
	await expect(page.getByRole("alert").filter({ hasText: "You're offline" })).toBeVisible({ timeout: 20_000 });
	offline = false;
	await page.context().setOffline(false);
	await expect(page.getByRole("heading", { level: 1, name: "Playlist 2" })).toBeVisible();
	await expect(page.getByRole("alert").filter({ hasText: "You're offline" })).toHaveCount(0);
	expect(errors).toEqual([]);
});

test("pressing F quickly never leaves the window full screen with the player closed", async ({ page, isMobile }) => {
	test.skip(isMobile, "Keyboard shortcuts are for physical keyboards");
	const errors = trackErrors(page);
	await seedDemo(page);
	await page.goto("/");
	await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
	const windowFullscreen = () => page.evaluate(() => document.fullscreenElement !== null);
	const player = page.getByRole("dialog", { name: /^Full-screen/ });
	// Open and close before the window has finished going full screen.
	await page.locator("body").press("f");
	await page.keyboard.press("f");
	await expect(player).toHaveCount(0);
	await expect.poll(windowFullscreen).toBe(false);
	// Open, then close and open again quickly: open, and full screen.
	await page.keyboard.press("f");
	await expect(player).toBeVisible();
	await expect.poll(windowFullscreen).toBe(true);
	await page.keyboard.press("f");
	await page.keyboard.press("f");
	await expect(player).toBeVisible();
	await page.waitForTimeout(500);
	expect(await windowFullscreen()).toBe(true);
	await page.keyboard.press("Escape");
	await expect(player).toHaveCount(0);
	await expect.poll(windowFullscreen).toBe(false);
	expect(errors).toEqual([]);
});

test("holding a shortcut key acts once, not on every repeat", async ({ page }) => {
	const errors = trackErrors(page);
	await seedDemo(page);
	await page.goto("/");
	await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
	const bar = page.getByRole("region", { name: "Player" });
	const shuffle = bar.getByRole("button", { name: "Shuffle" });
	await expect(shuffle).toHaveAttribute("aria-pressed", "false");
	// A held key: the first keydown, then repeats (an even number, so acting on each would undo it).
	await page.locator("body").focus();
	for (let i = 0; i < 4; i++) await page.keyboard.down("s");
	await page.keyboard.up("s");
	await expect(shuffle).toHaveAttribute("aria-pressed", "true");
	await page.waitForTimeout(700);
	await expect(shuffle).toHaveAttribute("aria-pressed", "true");

	for (let i = 0; i < 4; i++) await page.keyboard.down(" ");
	await page.keyboard.up(" ");
	await expect(bar.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
	await page.waitForTimeout(700);
	await expect(bar.getByRole("button", { name: "Pause", exact: true })).toBeVisible();

	// F held: the full-screen player opens and stays open (repeats would close and reopen it).
	for (let i = 0; i < 4; i++) await page.keyboard.down("f");
	await page.keyboard.up("f");
	const player = page.getByRole("dialog", { name: /^Full-screen/ });
	await expect(player).toBeVisible();
	await page.waitForTimeout(500);
	await expect(player).toBeVisible();
	// And held again inside it, it closes once.
	for (let i = 0; i < 4; i++) await page.keyboard.down("f");
	await page.keyboard.up("f");
	await page.waitForTimeout(500);
	await expect(player).toHaveCount(0);
	expect(errors).toEqual([]);
});

test("a seek set without a pointer or keys (as a screen reader does) is sent, and the bar keeps moving", async ({ page }) => {
	await seedDemo(page);
	await page.goto("/now-playing");
	const main = page.locator("#main");
	const seek = main.getByRole("slider", { name: "Seek" });
	await expect(seek).toBeVisible();
	// fill() sets the value and fires input and change, with no pointer or key events.
	await seek.fill("100000");
	await main.getByRole("button", { name: "Play", exact: true }).click();
	await expect(main.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
	// Playing on from 1:40, where the seek went, rather than stuck on it.
	await expect.poll(async () => Number(await seek.inputValue()), { timeout: 8_000 }).toBeGreaterThan(101_000);
	expect(Number(await seek.inputValue())).toBeLessThan(110_000);
});

test("after a click on the seek bar the time goes on, and a click elsewhere leaves the song where it is", async ({ page }) => {
	await seedDemo(page);
	await page.goto("/now-playing");
	const player = page.getByRole("region", { name: "Player" });
	const seek = player.getByRole("slider", { name: "Seek" });
	await player.getByRole("button", { name: "Play", exact: true }).click();
	await expect(player.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
	const at = async () => Number(await seek.inputValue());
	const box = (await seek.boundingBox())!;
	// Twice: a click's press and release can come within the same millisecond as the seek they make.
	for (const part of [0.6, 0.3]) {
		await page.mouse.move(box.x + box.width * part, box.y + box.height / 2);
		await page.mouse.down();
		const pressed = await at();
		await page.mouse.up();
		await expect.poll(at, { message: "the time goes on after the click" }).toBeGreaterThanOrEqual(pressed + 2_000);
		// Focus leaving the seek bar doesn't send the song back to where the bar was clicked.
		await page.getByRole("heading", { level: 1 }).click();
		const left = await at();
		expect(left).toBeGreaterThanOrEqual(pressed + 2_000);
		await expect.poll(at).toBeGreaterThan(left);
	}
});

test("a token refresh lost on a dropped connection doesn't freeze the app", async ({ page }) => {
	// A fake clock (time still flows) skips the 20 s the app gives a token request to answer.
	await page.clock.install();
	await mockSpotify(page, { expired: true });
	let refreshes = 0;
	await page.route("https://accounts.spotify.com/api/token", async (route) => {
		// The first refresh never gets an answer; the next one does.
		if (refreshes++ === 0) return;
		await route.fallback();
	});
	await page.goto("/");
	await expect.poll(() => refreshes).toBe(1);
	await page.clock.fastForward(20_000);
	await expect(page.getByRole("table", { name: "Top tracks this month" })).toBeVisible({ timeout: 15_000 });
	expect(refreshes).toBe(2);
});

test("search opened while the next page is still downloading keeps the focus", async ({ page, isMobile }) => {
	test.skip(isMobile, "Keyboard shortcuts are for physical keyboards");
	await seedDemo(page);
	// A slow connection: the Top page's code takes a while to arrive.
	await page.route(/\/assets\/Top-[\w-]+\.js$/, async (route) => {
		await pause(1_500);
		await route.fallback();
	});
	await page.goto("/");
	await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
	await page.locator("body").press("g");
	await page.locator("body").press("t");
	await page.locator("body").press("/");
	await expect(page.locator("#global-search")).toBeFocused();
	await expect(page.getByRole("heading", { level: 1, name: "Your top tracks" })).toBeVisible();
	await page.keyboard.type("dream");
	await expect(page.locator("#global-search")).toBeFocused();
	await expect(page.locator("#global-search")).toHaveValue("dream");
});

test("a click on a page whose code is slow to arrive shows it's coming, over the page before it", async ({ page }) => {
	await seedDemo(page);
	let arrive = () => {};
	const arrived = new Promise<void>((resolve) => (arrive = resolve));
	await page.route(/\/assets\/Settings-[\w-]+\.js$/, async (route) => {
		await arrived;
		await route.fallback();
	});
	await page.goto("/import");
	const before = page.getByRole("heading", { level: 1, name: "Import your listening history" });
	await expect(before).toBeVisible();
	const loading = page.getByRole("status").filter({ hasText: "Loading page" });
	await expect(loading).toHaveCount(0);
	await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Settings" }).click();
	await expect(loading).toBeVisible();
	await expect(before).toBeVisible();
	arrive();
	await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
	await expect(loading).toHaveCount(0);
});

for (const motion of ["full", "reduced"]) {
	test(`a loader waits a moment before it shows, so quick answers don't flash one (${motion} motion)`, async ({ page }) => {
		await mockSpotify(page, { settings: { motion } });
		// The artist never answers: the skeleton of the name stays.
		await page.route("https://api.spotify.com/v1/artists/artist0", () => undefined);
		// How visible it is, frame by frame, from the first one it's in.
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
	// The page's code arrives a moment after the shell has drawn.
	await page.route(/\/assets\/Settings-[\w-]+\.js$/, async (route) => {
		await pause(150);
		await route.fallback();
	});
	await page.clock.install();
	await seedDemo(page);
	await page.goto("/settings");
	await expect(page.getByRole("status").filter({ hasText: "Loading page" })).toBeVisible();
	// From here time stands still: a reveal put off until a timer fires would never come. The page's
	// clock runs on while the test reads it, so the moment to stop at is a few milliseconds ahead,
	// read again if a loaded machine has already passed it.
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
	// Chunks are named after their module plus an 8-character hash: /assets/Recent-a1b2c3d4.js. The
	// whole name counts, so two icons sharing a prefix (mic-signal, mic-vocal) aren't one chunk.
	const fetched: string[] = [];
	page.on("request", (request) => {
		const chunk = /\/assets\/([\w.-]+?)-[\w-]{8}\.js$/.exec(request.url())?.[1];
		if (chunk) fetched.push(chunk);
	});
	await seedDemo(page);
	await page.goto("/");
	await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
	// Idle after start-up: the pages people usually open next.
	await expect.poll(() => fetched, { timeout: 15_000 }).toEqual(expect.arrayContaining(["Top", "Library", "Search", "NowPlaying", "Streams", "Insights"]));
	expect(fetched).not.toContain("Recent");

	const nav = page.getByRole("navigation", { name: "Main" });
	await nav.getByRole("link", { name: "Recently played" }).hover();
	await expect.poll(() => fetched).toContain("Recent");
	await nav.getByRole("link", { name: "Recently played" }).click();
	await expect(page.getByRole("heading", { level: 1, name: /recently played/i })).toBeVisible();
	// Keyboard focus counts as intent too.
	await nav.getByRole("link", { name: "Import history" }).focus();
	await expect.poll(() => fetched).toContain("Import");
	// Back and forth between pages already here asks for nothing again.
	await nav.getByRole("link", { name: "Insights" }).click();
	await expect(page.getByRole("heading", { level: 1, name: "Insights" })).toBeVisible();
	await nav.getByRole("link", { name: "Overview" }).click();
	await nav.getByRole("link", { name: "Insights" }).hover();
	await page.waitForTimeout(300);
	expect(fetched.filter((name, i) => fetched.indexOf(name) !== i)).toEqual([]);
	expect(errors).toEqual([]);
});

test("an album opened from its card shows its name and cover at once, and Spotify is asked once, as the pointer rests on it", async ({ page }) => {
	const log = await mockSpotify(page);
	const asked = () => log.requests.filter((r) => /^\/albums\//.test(r.path)).length;
	await page.goto("/artist/artist0");
	const card = page.getByRole("region", { name: "Albums and singles" }).getByRole("link").first();
	const name = await card.innerText();
	// Passing over it on the way somewhere else asks nothing.
	await card.hover();
	await page.getByRole("heading", { level: 1 }).hover();
	await page.waitForTimeout(300);
	expect(asked()).toBe(0);

	// Its songs take their time.
	let answer = () => {};
	const answered = new Promise<void>((resolve) => (answer = resolve));
	await page.route("https://api.spotify.com/v1/albums/**", async (route) => {
		await answered;
		await route.fallback();
	});
	const rested = page.waitForRequest("https://api.spotify.com/v1/albums/**");
	await card.hover();
	await rested;
	await card.click();
	await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
	const songs = page.getByRole("table", { name: `Tracks on ${name}` });
	await expect(songs).toHaveCount(0);
	answer();
	await expect(songs).toBeVisible();
	expect(asked()).toBe(1);
});

test("the tray's Play/Pause after a while in the tray does what is heard, not what was last shown", async ({ page }) => {
	const errors = trackErrors(page);
	await page.clock.install();
	const desktop = await fakeDesktop(page);
	const log = await mockSpotify(page);
	await page.goto("/");
	const looks = () => log.requests.filter((r) => r.method === "GET" && r.path.startsWith("/me/player?")).length;
	// One look at the player as the app starts.
	await expect.poll(looks).toBe(1);
	const player = page.getByRole("region", { name: "Player" });
	await player.getByRole("button", { name: "Play", exact: true }).click();
	await expect(player.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
	await page.clock.runFor(2_000);
	// And two to see the press took, both on their way before the window hides.
	await expect.poll(looks).toBe(3);
	const before = looks();
	// Into the tray: the window is hidden and polls every 30 s. It looks once on the way.
	await page.evaluate(() => {
		Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
		document.dispatchEvent(new Event("visibilitychange"));
	});
	await expect.poll(looks).toBe(before + 1);
	// Paused on a phone; the tray is used 15 s later.
	await page.evaluate(() => fetch("https://api.spotify.com/v1/me/player/pause", { method: "PUT" }));
	await page.clock.runFor(15_000);
	await expect.poll(async () => (await desktop.calls()).some((c) => c.cmd === "plugin:event|listen" && (c.args as { event: string }).event === "tray-action")).toBe(true);
	await desktop.emit("tray-action", "play-pause");
	await expect.poll(() => log.requests.filter((r) => r.path.startsWith("/me/player/play")).length).toBe(2);
	expect(log.requests.filter((r) => r.path.startsWith("/me/player/pause")).length).toBe(1);
	expect(errors).toEqual([]);
});
