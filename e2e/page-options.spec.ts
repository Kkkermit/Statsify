import { expect, test, type Page, type Route } from "@playwright/test";
import { CLIENT_ID, mockSpotify } from "./mock-spotify";
import { noSeriousA11y, seedDemo, settled, trackErrors } from "./helpers";

/**
 * Page options and the start page: the page Statsify opens on (a page, playlist, album, artist or
 * folder; kept per account, and forgotten when its item has gone), View options on song lists
 * (density, columns) and card pages (grid or list, small or large), and the sections of Insights
 * kept in the order chosen.
 */

const OVERVIEW = /good (morning|afternoon|evening)|up late/i;
const overview = (page: Page) => page.getByRole("heading", { level: 1, name: OVERVIEW });
const toast = (page: Page, text: string | RegExp) => page.locator("[data-toast]").filter({ hasText: text });
const storedStart = (page: Page) =>
	page.evaluate(
		() => (JSON.parse(localStorage.getItem("ss.layout") ?? "{}") as { state?: { start?: unknown } }).state?.start,
	);

/** Seed what's in storage once per test, as a page load later finds it (after mockSpotify's own seeding). */
async function seed(page: Page, { start, account }: { start?: unknown; account?: string }) {
	await page.addInitScript(
		({ start, account }) => {
			if (sessionStorage.getItem("start-seeded")) return;
			sessionStorage.setItem("start-seeded", "1");
			if (start) localStorage.setItem("ss.layout", JSON.stringify({ state: { start }, version: 1 }));
			const auth = localStorage.getItem("ss.auth");
			if (auth && account) localStorage.setItem("ss.auth", JSON.stringify({ ...JSON.parse(auth), account }));
		},
		{ start, account },
	);
}

/** Choose "Open Statsify here" from the header's ⋯ menu of the item on screen. */
async function openHere(page: Page, name: string) {
	await page.getByRole("button", { name: `More options for ${name}`, exact: true }).click();
	await page.getByRole("menuitem", { name: "Open Statsify here" }).click();
	await expect(toast(page, `Statsify will open on ${name}`)).toBeVisible();
}

const viewOptions = (page: Page) => page.getByRole("button", { name: "View options", exact: true });
async function choose(page: Page, item: string) {
	await viewOptions(page).click();
	await page
		.getByRole("menu", { name: "View options" })
		.getByRole("menuitemradio", { name: item, exact: true })
		.click();
}

test.describe("the start page", () => {
	test("a page chosen in Settings opens on a reload; the logo and deep links still open what they say", async ({
		page,
	}) => {
		const errors = trackErrors(page);
		await seedDemo(page);
		await page.goto("/settings#layout");
		await page.getByRole("combobox", { name: "Open on" }).selectOption({ label: "Library" });
		await page.goto("/");
		await expect(page).toHaveURL(/\/library$/);
		await expect(page.getByRole("heading", { level: 1, name: "Library" })).toBeVisible();
		await page.getByRole("link", { name: "Statsify home" }).click();
		await expect(overview(page)).toBeVisible();
		await page.goto("/streams");
		await expect(page.getByRole("heading", { level: 1, name: "Streams" })).toBeVisible();
		// Back to the start page from the Overview's address.
		await page.goto("/");
		await expect(page).toHaveURL(/\/library$/);
		expect(errors).toEqual([]);
	});

	test("when the start page can't load, Go to overview opens the Overview, not the start page again", async ({
		page,
	}) => {
		await seedDemo(page);
		await seed(page, { start: { kind: "page", path: "/library" } });
		await page.route(/\/assets\/Library-[\w-]+\.js$/, (route) => route.abort());
		await page.goto("/");
		await expect(page).toHaveURL(/\/library$/);
		await expect(page.getByRole("heading", { level: 1, name: "This page couldn't load" })).toBeVisible();
		await page.getByRole("link", { name: "Go to overview" }).click();
		await expect(overview(page)).toBeVisible();
		await expect(page).toHaveURL(/:\d+\/$/);
	});

	test("a playlist, an album and an artist from their ⋯ menus, and a folder from its pin", async ({ page }) => {
		const errors = trackErrors(page);
		await seedDemo(page);
		await page.goto("/library");
		await page.getByRole("link", { name: "Focus Flow", exact: true }).click();
		await expect(page.getByRole("heading", { level: 1, name: "Focus Flow" })).toBeVisible();
		await openHere(page, "Focus Flow");
		const playlist = page.url();
		await viewOptions(page).click();
		await expect(page.getByRole("menu", { name: "View options" })).toBeVisible();
		await noSeriousA11y(page, "a playlist with View options open");
		await page.keyboard.press("Escape");
		// An album and an artist from the playlist's first song.
		const first = page.getByRole("row").first();
		const albumLink = first.getByRole("cell").nth(2).getByRole("link");
		const album = (await albumLink.textContent()) ?? "";
		const artistLink = first.getByRole("cell").nth(1).getByRole("link").first();
		const artist = (await artistLink.textContent()) ?? "";

		await page.goto("/");
		await expect(page).toHaveURL(playlist);
		await expect(page.getByRole("heading", { level: 1, name: "Focus Flow" })).toBeVisible();

		await page.getByRole("row").first().getByRole("cell").nth(2).getByRole("link").click();
		await expect(page.getByRole("heading", { level: 1, name: album })).toBeVisible();
		await openHere(page, album);
		const albumUrl = page.url();
		await page.goto("/");
		await expect(page).toHaveURL(albumUrl);

		await page.goto(playlist);
		await page.getByRole("row").first().getByRole("cell").nth(1).getByRole("link", { name: artist }).click();
		await expect(page.getByRole("heading", { level: 1, name: artist })).toBeVisible();
		await openHere(page, artist);
		const artistUrl = page.url();
		await page.getByRole("button", { name: "Customise", exact: true }).click();
		await expect(page.getByRole("button", { name: "Options for Albums and singles" })).toBeVisible();
		await noSeriousA11y(page, "an artist in customise mode");
		await page.getByRole("region", { name: "Customising artist pages" }).getByRole("button", { name: "Done" }).click();
		await page.goto("/");
		await expect(page).toHaveURL(artistUrl);
		// Chosen again, it says what it undoes.
		await page.getByRole("button", { name: `More options for ${artist}`, exact: true }).click();
		await page.getByRole("menuitem", { name: "Stop opening Statsify here" }).click();
		await expect(toast(page, "Statsify will open on Overview")).toBeVisible();
		await page.goto("/");
		await expect(overview(page)).toBeVisible();

		// A folder, pinned, from its pin's menu.
		await page.goto("/library");
		await page.getByRole("button", { name: "New folder" }).click();
		await page
			.getByRole("dialog", { name: "New folder" })
			.getByRole("textbox", { name: "Folder name" })
			.fill("Night drive");
		await page.getByRole("dialog", { name: "New folder" }).getByRole("button", { name: "Create" }).click();
		await page
			.getByRole("link", { name: /Night drive/ })
			.first()
			.click();
		await page.getByRole("button", { name: "Pin to sidebar" }).click();
		const pinned = page.getByRole("list", { name: "Pinned" });
		await pinned.getByRole("button", { name: "Options for Night drive" }).click();
		await page.getByRole("menuitem", { name: "Open Statsify here" }).click();
		await page.goto("/");
		await expect(page).toHaveURL(/\/library\?folder=[a-z0-9]+$/);
		await expect(page.getByRole("heading", { level: 2, name: "Night drive" })).toBeVisible();
		// The folder deleted, Statsify opens on the Overview and forgets it.
		await page.getByRole("button", { name: "Delete", exact: true }).click();
		await page.getByRole("button", { name: "Delete folder" }).click();
		await page.goto("/");
		await expect(overview(page)).toBeVisible();
		await expect.poll(() => storedStart(page)).toEqual({ kind: "page", path: "/" });
		expect(errors).toEqual([]);
	});

	test("an item Spotify says is gone opens the Overview from then on, and says so", async ({ page }) => {
		const log = await mockSpotify(page);
		await seed(page, {
			start: { kind: "playlist", id: "playlist1", name: "Road trip", account: "user:me" },
			account: "me",
		});
		await page.goto("/");
		await expect(page).toHaveURL(/\/playlist\/playlist1$/);
		await expect(page.getByRole("heading", { level: 1, name: "Playlist 2" })).toBeVisible();

		// Offline, or Spotify failing: it may well be back, so Statsify keeps opening there.
		for (const fail of [
			(route: Route) => route.abort("internetdisconnected"),
			(route: Route) =>
				route.fulfill({
					status: 503,
					contentType: "application/json",
					headers: { "access-control-allow-origin": "*" },
					body: "{}",
				}),
		]) {
			await page.route("https://api.spotify.com/v1/playlists/**", fail);
			await page.goto("/");
			await expect(page).toHaveURL(/\/playlist\/playlist1$/);
			// The kept copy with a way to try again, or the error with one.
			await expect(page.getByRole("button", { name: "Try again" }).first()).toBeVisible({ timeout: 20_000 });
			expect(await storedStart(page)).toMatchObject({ kind: "playlist", id: "playlist1" });
			await expect(toast(page, "isn't available any more")).toHaveCount(0);
			await page.unroute("https://api.spotify.com/v1/playlists/**");
		}

		log.deletePlaylist("playlist1");
		await page.goto("/");
		await expect(toast(page, "Road trip isn't available any more")).toContainText("Statsify will open on Overview");
		await expect.poll(() => storedStart(page)).toEqual({ kind: "page", path: "/" });
		await toast(page, "Road trip").getByRole("button", { name: "Choose another" }).click();
		await expect(page).toHaveURL(/\/settings#layout$/);
		await expect(page.getByRole("combobox", { name: "Open on" })).toHaveValue("/");
		await page.goto("/");
		await expect(overview(page)).toBeVisible();
	});

	test("another account's start page opens the Overview, and stays for that account", async ({ page }) => {
		await mockSpotify(page);
		const start = { kind: "album", id: "album3", name: "Album 4", account: "user:someone-else" };
		await seed(page, { start, account: "me" });
		await page.goto("/");
		await expect(overview(page)).toBeVisible();
		await expect(page).toHaveURL(/\/$/);
		expect(await storedStart(page)).toEqual(start);
	});

	test("Settings says where Statsify opens for the account signed in, not another account's playlist by name", async ({ page }) => {
		await mockSpotify(page);
		const start = { kind: "playlist", id: "theirs", name: "Someone Else's Secret", account: "user:someone-else" };
		await seed(page, { start, account: "me" });
		await page.goto("/settings");
		const openOn = page.getByRole("combobox", { name: "Open on" });
		await expect(openOn).toHaveValue("/");
		await expect(openOn.getByRole("option", { name: /Someone Else/ })).toHaveCount(0);
		// Only shown differently: it's still theirs when they sign in again.
		expect(await storedStart(page)).toEqual(start);
	});

	test("signing in on the web lands on the start page", async ({ page, baseURL }) => {
		await page.route("https://accounts.spotify.com/api/token", (route) =>
			route.fulfill({
				status: 200,
				contentType: "application/json",
				headers: { "access-control-allow-origin": "*" },
				body: JSON.stringify({ access_token: "A1", refresh_token: "R1", expires_in: 3600 }),
			}),
		);
		await page.route("https://api.spotify.com/v1/**", (route) =>
			route.fulfill({
				status: 200,
				contentType: "application/json",
				headers: { "access-control-allow-origin": "*" },
				body: JSON.stringify({ id: "me", display_name: "New User", items: [] }),
			}),
		);
		await page.addInitScript((clientId) => {
			if (sessionStorage.getItem("seeded")) return;
			sessionStorage.setItem("seeded", "1");
			localStorage.setItem("ss.settings", JSON.stringify({ state: { clientId }, version: 1 }));
			localStorage.setItem(
				"ss.layout",
				JSON.stringify({ state: { start: { kind: "page", path: "/top/tracks" } }, version: 1 }),
			);
			localStorage.setItem(
				"ss.auth.pending",
				JSON.stringify({
					verifier: "v".repeat(64),
					state: "good-state",
					redirectUri: `${location.origin}/callback`,
					createdAt: Date.now(),
				}),
			);
		}, CLIENT_ID);
		await page.goto("/callback?code=the-code&state=good-state");
		await expect(page).toHaveURL(`${baseURL}/top/tracks`);
		await expect(page.getByRole("heading", { level: 1, name: "Your top tracks" })).toBeVisible();
	});
});

test.describe("view options", () => {
	test("a compact 10,000-song playlist keeps about 20 rows in the page, 48 px apart", async ({ page }) => {
		const errors = trackErrors(page);
		await mockSpotify(page, { playlistSizes: [10_000] });
		await page.goto("/playlist/playlist0");
		await expect(page.getByRole("status").filter({ hasText: /^10,000 tracks$/ })).toBeVisible({ timeout: 60_000 });
		await viewOptions(page).click();
		const menu = page.getByRole("menu", { name: "View options" });
		await expect(menu.getByRole("menuitemradio", { name: "Comfortable" })).toHaveAttribute("aria-checked", "true");
		await menu.getByRole("menuitemradio", { name: "Compact" }).click();
		const rows = page.getByRole("row");
		await expect.poll(async () => (await rows.nth(1).boundingBox())!.y - (await rows.nth(0).boundingBox())!.y).toBe(48);
		expect(await rows.count()).toBeLessThan(40);
		// Far down the list, the rows there are the ones in the page, and still 48 px apart.
		await page.locator("#main").evaluate((el) => el.scrollBy(0, 48 * 5_000));
		await expect(page.locator('[role="row"][aria-rowindex="5005"]')).toBeVisible();
		expect(await rows.count()).toBeLessThan(40);
		const at = (i: number) => page.locator(`[role="row"][aria-rowindex="${i}"]`).boundingBox();
		expect((await at(5006))!.y - (await at(5005))!.y).toBe(48);

		// Columns: Date added off leaves the song, album and length.
		await viewOptions(page).click();
		const added = menu.getByRole("menuitemcheckbox", { name: "Date added" });
		await expect(added).toHaveAttribute("aria-checked", "true");
		await added.click();
		await expect(rows.first().getByRole("cell")).toHaveCount(4);
		expect(errors).toEqual([]);
	});

	test("card pages as a grid or a list, small or large, kept after a reload [all sizes]", async ({ page }) => {
		const errors = trackErrors(page);
		await seedDemo(page);
		await page.goto("/library");
		const card = page.getByRole("link", { name: "Focus Flow", exact: true });
		await expect(card).toBeVisible();
		const gridWidth = (await card.boundingBox())!.width;

		await choose(page, "List");
		await expect(card).toBeVisible();
		await expect(page.getByRole("button", { name: "Play Focus Flow" })).toBeAttached();
		await expect(page.getByRole("button", { name: "More for Focus Flow" })).toBeAttached();
		const listBox = (await card.boundingBox())!;
		// A row: the name has the width of the page beside a small cover, not a card's.
		expect(listBox.width).toBeGreaterThan(gridWidth);
		await choose(page, "Small");
		await settled(page);
		await noSeriousA11y(page, "Library as a small list");
		const overflow = await page.evaluate(() => {
			const main = document.getElementById("main")!;
			return Math.max(document.documentElement.scrollWidth - window.innerWidth, main.scrollWidth - main.clientWidth);
		});
		expect(overflow).toBeLessThanOrEqual(0);

		await page.reload();
		await viewOptions(page).click();
		const menu = page.getByRole("menu", { name: "View options" });
		await expect(menu.getByRole("menuitemradio", { name: "List" })).toHaveAttribute("aria-checked", "true");
		await expect(menu.getByRole("menuitemradio", { name: "Small" })).toHaveAttribute("aria-checked", "true");
		await menu.getByRole("menuitemradio", { name: "Grid" }).click();
		// Small cards are smaller than large ones (the grid it opened with), on a phone too.
		await expect.poll(async () => (await card.boundingBox())!.width).toBeLessThan(gridWidth - 10);
		expect(errors).toEqual([]);
	});
});

test("Insights' sections, moved and hidden, stay that way after a reload", async ({ page }) => {
	const errors = trackErrors(page);
	await seedDemo(page);
	await page.goto("/insights");
	const headings = () =>
		page
			.getByRole("main")
			.locator("h2")
			.evaluateAll((hs) => hs.map((h) => h.textContent ?? ""));
	await expect(page.getByRole("heading", { level: 2, name: "Records" })).toBeVisible();
	const before = await headings();
	expect(before.indexOf("Records")).toBeGreaterThan(before.indexOf("Your top lists"));

	await page.getByRole("button", { name: "Customise", exact: true }).click();
	const bar = page.getByRole("region", { name: "Customising Insights" });
	await expect(bar).toBeVisible();
	await page.getByRole("button", { name: "Options for Records" }).click();
	await page.getByRole("menuitem", { name: "Move to top" }).click();
	await page.getByRole("button", { name: "Options for Discovery" }).click();
	await page.getByRole("menuitem", { name: "Hide" }).click();
	await expect(page.getByRole("button", { name: "Show Discovery" })).toBeVisible();
	await noSeriousA11y(page, "Insights in customise mode");
	await bar.getByRole("button", { name: "Done" }).click();

	await page.reload();
	await expect(page.getByRole("heading", { level: 2, name: "Records" })).toBeVisible();
	const after = await headings();
	expect(after.indexOf("Records")).toBeLessThan(after.indexOf("Your top lists"));
	expect(after).not.toContain("Discovery");
	expect(errors).toEqual([]);
});
