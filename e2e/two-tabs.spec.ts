import { expect, test, type BrowserContext } from "@playwright/test";
import {
	changeSavedHistory,
	fromCardMenu,
	fullScreenPlayer,
	historyFile,
	newFolder,
	overviewHeading,
	seedDemo,
	signOut,
	storedJson,
	visit,
} from "./helpers";
import { mockSpotify } from "./mock-spotify";
import { json, webApiError } from "./respond";

const twoTabs = async (context: BrowserContext) => [await context.newPage(), await context.newPage()] as const;

/** Runs in the page. */
const signInAsSomeoneElse = () =>
	localStorage.setItem(
		"ss.auth",
		JSON.stringify({
			accessToken: "other",
			refreshToken: "other-r",
			expiresAt: Date.now() + 3_600_000,
			scope: "",
			login: "someone-else",
		}),
	);

test("an import in one shows in the other, and so does deleting it", async ({ context }) => {
	const [a, b] = await twoTabs(context);
	for (const tab of [a, b]) await mockSpotify(tab, { empty: true });
	await b.goto("/streams?range=all");
	await expect(b.getByRole("heading", { name: "No listening history yet" })).toBeVisible();
	await a.goto("/import");
	await a.locator('input[type="file"]').setInputFiles(historyFile(30));
	await expect(a.getByRole("heading", { name: "Import complete" })).toBeVisible();
	await expect(b.getByRole("region", { name: "Every play" })).toContainText("30 plays");
	await a.getByRole("button", { name: "Delete history" }).click();
	await a.getByRole("dialog").getByRole("button", { name: "Delete", exact: true }).click();
	await expect(b.getByRole("heading", { name: "No listening history yet" })).toBeVisible();
});

test("a history one tab couldn't read shows once the other has replaced it, rather than ask to be deleted", async ({
	context,
}) => {
	const [a, b] = await twoTabs(context);
	for (const tab of [a, b]) await mockSpotify(tab, { empty: true });
	await a.goto("/import");
	await a.locator('input[type="file"]').setInputFiles(historyFile(5));
	await expect(a.getByRole("heading", { name: "Import complete" })).toBeVisible();
	await changeSavedHistory(a, { version: 9 });
	for (const tab of [a, b]) {
		await tab.goto("/import");
		await expect(tab.getByRole("alert").filter({ hasText: "couldn't be opened" })).toBeVisible();
	}
	await a.getByRole("button", { name: "Delete history" }).click();
	await a.getByRole("dialog").getByRole("button", { name: "Delete", exact: true }).click();
	await expect(b.getByText("damaged")).toHaveCount(0);
	await a.locator('input[type="file"]').setInputFiles(historyFile(7));
	await expect(b.getByRole("heading", { name: "Your saved history" })).toBeVisible();
	await expect(b.getByText("damaged")).toHaveCount(0);
});

test("a folder made in one survives a pin made in the other", async ({ context }) => {
	const [a, b] = await twoTabs(context);
	for (const tab of [a, b]) {
		await seedDemo(tab);
		await visit(tab, "/library");
	}
	await a.getByRole("main").getByRole("button", { name: "New folder" }).click();
	await a.getByRole("dialog", { name: "New folder" }).getByRole("textbox").fill("Made in tab A");
	await a.keyboard.press("Enter");
	await expect(a.getByRole("main").getByRole("link", { name: /Made in tab A/ })).toBeVisible();
	await expect(b.getByRole("main").getByRole("link", { name: /Made in tab A/ })).toBeVisible();

	await fromCardMenu(b, "Focus Flow", "Pin to sidebar");
	await expect(a.getByRole("list", { name: "Pinned" }).getByRole("link", { name: "Focus Flow" })).toBeVisible();
	for (const tab of [a, b]) {
		await tab.reload();
		await expect(tab.getByRole("main").getByRole("link", { name: /Made in tab A/ })).toBeVisible();
		await expect(tab.getByRole("list", { name: "Pinned" }).getByRole("link", { name: "Focus Flow" })).toBeVisible();
	}
});

test("a folder deleted in one closes the other's Rename, rather than turning it into New folder", async ({
	context,
}) => {
	const [a, b] = await twoTabs(context);
	for (const tab of [a, b]) {
		await seedDemo(tab);
		await visit(tab, "/library");
	}
	await newFolder(a, "Road trips");
	for (const tab of [a, b])
		await tab
			.getByRole("main")
			.getByRole("link", { name: /^Road trips/ })
			.click();
	await b.getByRole("button", { name: "Rename" }).click();
	const renaming = b.getByRole("dialog");
	await expect(renaming).toHaveAccessibleName("Rename folder");
	await a.getByRole("button", { name: "Delete" }).click();
	await a.getByRole("button", { name: "Delete folder" }).click();
	await expect(renaming).toHaveCount(0);
	await expect(b.getByRole("region", { name: "Folders" }).getByRole("link")).toHaveCount(0);
});

test("changing the theme in one doesn't get undone by the other", async ({ context }) => {
	const [a, b] = await twoTabs(context);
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

test("signing out in one signs out the other, whose token refresh can't sign the browser back in", async ({
	context,
}) => {
	const [a, b] = await twoTabs(context);
	const logs = [await mockSpotify(a), await mockSpotify(b)];
	await a.goto("/settings");
	await b.goto("/");
	await expect(overviewHeading(b)).toBeVisible();
	await signOut(a);
	await expect(a.getByRole("button", { name: "Connect Spotify" })).toBeVisible();
	await expect(b.getByRole("button", { name: "Connect Spotify" })).toBeVisible();
	await expect(b.getByRole("alert")).toContainText("Your session ended in another Statsify tab.");
	const requests = logs[1].requests.length;
	await b.waitForTimeout(1_500);
	expect(logs[1].requests.length).toBe(requests);
	expect(logs[1].tokenRequests).toHaveLength(0);
	expect(await b.evaluate(() => localStorage.getItem("ss.auth"))).toBeNull();
	await a.reload();
	await expect(a.getByRole("button", { name: "Connect Spotify" })).toBeVisible();
});

test("a token refreshed in one is used by the other, which stays signed in", async ({ context }) => {
	const [a, b] = await twoTabs(context);
	const [logA, logB] = [await mockSpotify(a), await mockSpotify(b)];
	for (const tab of [a, b]) {
		await tab.goto("/");
		await expect(overviewHeading(tab)).toBeVisible();
	}
	let expire = true;
	await a.route("https://api.spotify.com/v1/me/top/**", (route) => {
		if (!expire) return route.fallback();
		expire = false;
		return webApiError(route, 401, "The access token expired");
	});
	await a.getByRole("navigation").getByRole("link", { name: "Top charts" }).first().click();
	await expect(a.getByRole("heading", { level: 1, name: "Top tracks" })).toBeVisible();
	await expect.poll(() => logA.tokenRequests.length).toBe(1);
	await b.getByRole("navigation").getByRole("link", { name: "Top charts" }).first().click();
	await expect(b.getByRole("heading", { level: 1, name: "Top tracks" })).toBeVisible();
	await expect.poll(() => logB.requests.at(-1)?.auth).toBe("Bearer access-2");
	expect(logB.tokenRequests).toHaveLength(0);
});

test("tabs refreshing at the same moment both stay signed in, though Spotify refuses the second first", async ({
	context,
}) => {
	const tabs = await twoTabs(context);
	let expired = false;
	let asked = 0;
	const refused: string[] = [];
	for (const tab of tabs) {
		await mockSpotify(tab);
		await tab.route("https://api.spotify.com/v1/**", (route) =>
			expired && route.request().headers().authorization === "Bearer access-0"
				? webApiError(route, 401, "The access token expired")
				: route.fallback(),
		);
		// Spotify takes a refresh token once, and its answers can cross: the second tab hears that the
		// token is spent before the first has its new ones.
		await tab.route("https://accounts.spotify.com/api/token", async (route) => {
			if (++asked > 1) {
				refused.push(new URLSearchParams(route.request().postData() ?? "").get("refresh_token") ?? "");
				return json(route, { error: "invalid_grant", error_description: "Refresh token revoked" }, 400);
			}
			await expect.poll(() => refused.length, { timeout: 15_000 }).toBe(1);
			await tab.waitForTimeout(500);
			return json(route, { access_token: "access-new", refresh_token: "refresh-new", expires_in: 3600, scope: "" });
		});
		await tab.goto("/top/tracks");
		await expect(tab.getByRole("heading", { level: 1, name: "Your top tracks" })).toBeVisible();
	}
	expired = true;
	await Promise.all(tabs.map((tab) => tab.getByRole("link", { name: "Library", exact: true }).first().click()));
	for (const tab of tabs)
		await expect(tab.getByRole("main").getByText("Playlist 1", { exact: true })).toBeVisible({ timeout: 20_000 });
	expect(refused).toEqual(["refresh-0"]);
	await expect.poll(() => storedJson(tabs[0], "ss.auth").then((auth) => auth.refreshToken)).toBe("refresh-new");
});

test("a sign-in as someone else in one closes the other's song details", async ({ context }) => {
	const [a, b] = await twoTabs(context);
	await mockSpotify(a);
	await mockSpotify(b);
	await b.goto("/streams?range=24h");
	await b
		.getByRole("region", { name: /your songs/i })
		.getByRole("button")
		.filter({ hasText: /\w/ })
		.first()
		.click();
	const details = b.getByRole("dialog");
	await expect(details.getByText("First listened", { exact: true })).toBeVisible();
	await a.goto("/setup");
	await a.evaluate(signInAsSomeoneElse);
	await expect(details).toBeHidden();
	await expect(b.getByRole("heading", { level: 1, name: "Streams" })).toBeVisible();
});

test("a sign-in as someone else in one leaves nothing of the first account's on the other's page", async ({
	context,
}) => {
	const [a, b] = await twoTabs(context);
	await mockSpotify(a);
	const log = await mockSpotify(b);
	await b.goto("/library?tab=liked");
	await expect(b.getByText("120 songs", { exact: true })).toBeVisible();
	await b.route("https://api.spotify.com/v1/me/tracks?*", (route) => json(route, { items: [], total: 0, offset: 0, limit: 50, next: null }));
	log.switchAccount("someone-else");
	await a.goto("/setup");
	await a.evaluate(signInAsSomeoneElse);
	await expect(b.getByRole("heading", { name: "No liked songs" })).toBeVisible();
	await expect(b.getByText("120 songs", { exact: true })).toBeHidden();
});

test("a playlist being saved from one account's stats isn't made in the account that signs in meanwhile", async ({
	context,
}) => {
	const [a, b] = await twoTabs(context);
	await mockSpotify(a);
	const log = await mockSpotify(b, { scope: "user-top-read playlist-modify-private" });
	let slow = false;
	await b.route("https://api.spotify.com/v1/me", async (route) => {
		if (slow) await b.waitForTimeout(1_500);
		return route.fallback();
	});
	await b.goto("/streams?range=24h");
	const group = b.getByRole("group", { name: "Top songs as a playlist" });
	await expect(group).toBeVisible({ timeout: 20_000 });
	slow = true;
	await group.getByRole("button", { name: /^Save to Spotify/ }).click();
	await a.goto("/setup");
	await a.evaluate(signInAsSomeoneElse);
	await b.waitForTimeout(2_500);
	expect(log.created).toEqual([]);
});

test("a preview and the full-screen player left open don't outlast a sign-out in another tab", async ({ context }) => {
	const page = await context.newPage();
	await mockSpotify(page);
	await page.goto("/playlist/playlist0");
	await page
		.getByRole("button", { name: /^More options for Track/ })
		.first()
		.click();
	await page.getByRole("menuitem", { name: "Play 30-second preview" }).click();
	const preview = page.getByRole("complementary", { name: /^Preview: Track/ });
	await expect(preview).toBeVisible();
	await page.keyboard.press("f");
	await expect(fullScreenPlayer(page)).toBeVisible();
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
