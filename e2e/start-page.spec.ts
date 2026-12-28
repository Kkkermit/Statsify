import { expect, test, type Page, type Route } from "@playwright/test";
import {
	announced,
	fromCardMenu,
	overviewHeading,
	recordAnnouncements,
	seedDemo,
	seedLayout,
	seedStorage,
	toastSaying,
	trackErrors,
} from "./helpers";
import { mockSpotify } from "./mock-spotify";
import { json } from "./respond";

/** The page Statsify opens on: a page of its own, a playlist, album, artist or folder, for one account. */

const OVERVIEW = { kind: "page", path: "/" };
const ROAD_TRIP = { kind: "playlist", id: "playlist1", name: "Road trip", account: "user:me" };

const storedStart = (page: Page) =>
	page.evaluate(
		() => (JSON.parse(localStorage.getItem("ss.layout") ?? "{}") as { state?: { start?: unknown } }).state?.start,
	);

/** Choose the start page and, signed in, say whose sign-in it is. Written once per test; call after mockSpotify(). */
async function seedStart(page: Page, start: Record<string, unknown>, account?: string) {
	await seedLayout(page, { start });
	await page.addInitScript((account) => {
		const auth = localStorage.getItem("ss.auth");
		if (!auth || !account || sessionStorage.getItem("account-seeded")) return;
		sessionStorage.setItem("account-seeded", "1");
		localStorage.setItem("ss.auth", JSON.stringify({ ...JSON.parse(auth), account }));
	}, account);
}

/** Choose "Open Statsify here" from the header's ⋯ menu of the item on screen. */
async function openHere(page: Page, name: string) {
	await page.getByRole("button", { name: `More options for ${name}`, exact: true }).click();
	await page.getByRole("menuitem", { name: "Open Statsify here" }).click();
	await expect(toastSaying(page, `Statsify will open on ${name}`)).toBeVisible();
}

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
	await expect(overviewHeading(page)).toBeVisible();
	await page.goto("/streams");
	await expect(page.getByRole("heading", { level: 1, name: "Streams" })).toBeVisible();
	await page.goto("/");
	await expect(page).toHaveURL(/\/library$/);
	expect(errors).toEqual([]);
});

test("when the start page can't load, Go to overview opens the Overview, not the start page again", async ({
	page,
}) => {
	await seedDemo(page);
	await seedStart(page, { kind: "page", path: "/library" });
	await page.route(/\/assets\/Library-[\w-]+\.js$/, (route) => route.abort());
	await page.goto("/");
	await expect(page).toHaveURL(/\/library$/);
	await expect(page.getByRole("heading", { level: 1, name: "This page couldn't load" })).toBeVisible();
	await page.getByRole("link", { name: "Go to overview" }).click();
	await expect(overviewHeading(page)).toBeVisible();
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
	await page.goto("/");
	await expect(page).toHaveURL(artistUrl);
	await page.getByRole("button", { name: `More options for ${artist}`, exact: true }).click();
	await page.getByRole("menuitem", { name: "Stop opening Statsify here" }).click();
	await expect(toastSaying(page, "Statsify will open on Overview")).toBeVisible();
	await page.goto("/");
	await expect(overviewHeading(page)).toBeVisible();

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
	// Once the folder is deleted, Statsify opens on the Overview and forgets it.
	await page.getByRole("button", { name: "Delete", exact: true }).click();
	await page.getByRole("button", { name: "Delete folder" }).click();
	await page.goto("/");
	await expect(overviewHeading(page)).toBeVisible();
	await expect.poll(() => storedStart(page)).toEqual(OVERVIEW);
	expect(errors).toEqual([]);
});

test("a pin's menu makes Statsify open there, and says so", async ({ page }) => {
	await seedDemo(page);
	await page.goto("/library");
	await fromCardMenu(page, "Focus Flow", "Pin to sidebar");
	const pinned = page.getByRole("list", { name: "Pinned" });
	await pinned.getByRole("button", { name: "Options for Focus Flow" }).click();
	await page.getByRole("menuitem", { name: "Open Statsify here" }).click();
	await expect(toastSaying(page, "Statsify will open on Focus Flow")).toBeVisible();
	expect(await storedStart(page)).toMatchObject({ kind: "playlist", name: "Focus Flow", account: "demo" });
	await pinned.getByRole("button", { name: "Options for Focus Flow" }).click();
	await page.getByRole("menuitem", { name: "Stop opening Statsify here" }).click();
	await expect(toastSaying(page, "Statsify will open on Overview")).toBeVisible();
	await pinned.getByRole("button", { name: "Options for Focus Flow" }).click();
	await expect(page.getByRole("menuitem", { name: "Open Statsify here" })).toBeVisible();
});

test("a pin whose id the start page can't take doesn't claim Statsify will open there", async ({ page }) => {
	await seedDemo(page);
	const shelf = {
		// An id Statsify doesn't make, from an edited file.
		pins: [{ kind: "folder", id: "old_folder-1" }],
		folders: [{ id: "old_folder-1", name: "Evenings", playlists: [] }],
		labels: {},
	};
	await seedStorage(page, { "ss.playlist-shelf": { state: { byAccount: { demo: shelf } }, version: 1 } });
	await page.goto("/library");
	const pinned = page.getByRole("list", { name: "Pinned" });
	await pinned.getByRole("button", { name: "Options for Evenings" }).click();
	await page.getByRole("menuitem", { name: "Open Statsify here" }).click();
	await expect(toastSaying(page, "Statsify can't open on Evenings")).toBeVisible();
	await expect(toastSaying(page, "Statsify will open on")).toHaveCount(0);
	expect((await storedStart(page)) ?? OVERVIEW).toMatchObject(OVERVIEW);
});

test("an item Spotify says is gone opens the Overview from then on, and says so", async ({ page }) => {
	const log = await mockSpotify(page);
	await seedStart(page, ROAD_TRIP, "me");
	await page.goto("/");
	await expect(page).toHaveURL(/\/playlist\/playlist1$/);
	await expect(page.getByRole("heading", { level: 1, name: "Playlist 2" })).toBeVisible();

	// Offline, or with Spotify failing, it may be back: Statsify keeps opening there.
	for (const fail of [(route: Route) => route.abort("internetdisconnected"), (route: Route) => json(route, {}, 503)]) {
		await page.route("https://api.spotify.com/v1/playlists/**", fail);
		await page.goto("/");
		await expect(page).toHaveURL(/\/playlist\/playlist1$/);
		await expect(page.getByRole("button", { name: "Try again" }).first()).toBeVisible({ timeout: 20_000 });
		expect(await storedStart(page)).toMatchObject({ kind: "playlist", id: "playlist1" });
		await expect(toastSaying(page, "isn't available any more")).toHaveCount(0);
		await page.unroute("https://api.spotify.com/v1/playlists/**");
	}

	log.deletePlaylist("playlist1");
	await page.goto("/");
	await expect(toastSaying(page, "Road trip isn't available any more")).toContainText("Statsify will open on Overview");
	await expect.poll(() => storedStart(page)).toEqual(OVERVIEW);
	await toastSaying(page, "Road trip").getByRole("button", { name: "Choose another" }).click();
	await expect(page).toHaveURL(/\/settings#layout$/);
	await expect(page.getByRole("combobox", { name: "Open on" })).toHaveValue("/");
	await page.goto("/");
	await expect(overviewHeading(page)).toBeVisible();
});

test("the toast saying a start page has gone can be reached from the keyboard, and Choose another opens the Layout settings", async ({
	page,
}) => {
	const log = await mockSpotify(page);
	await seedStart(page, ROAD_TRIP, "me");
	log.deletePlaylist("playlist1");
	await page.goto("/");
	const toast = toastSaying(page, "Road trip isn't available any more");
	await expect(toast).toBeVisible();
	await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
	const choose = toast.getByRole("button", { name: "Choose another" });
	for (let i = 0; i < 40 && !(await choose.evaluate((el) => el === document.activeElement)); i++)
		await page.keyboard.press("Tab");
	await expect(choose).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(page).toHaveURL(/\/settings#layout$/);
	await expect(page.getByRole("region", { name: "Layout" }).getByRole("heading", { name: "Layout" })).toBeFocused();
});

test("Statsify opening on a start page puts focus on that page's heading, and says nothing of the Overview", async ({
	page,
}) => {
	await seedDemo(page, { motion: "reduced" });
	await recordAnnouncements(page);
	await page.goto("/settings");
	await page.getByRole("combobox", { name: "Open on" }).selectOption({ label: "Insights" });
	await page.goto("/");
	const heading = page.getByRole("heading", { level: 1, name: "Insights" });
	await expect(heading).toBeFocused();
	await expect(page).toHaveTitle(/^Insights/);
	await page.waitForTimeout(400);
	await expect(heading).toBeFocused();
	expect((await announced(page)).filter((t) => /overview|good (morning|afternoon|evening)/i.test(t))).toEqual([]);
});

test("another account's start page opens the Overview, and stays for that account", async ({ page }) => {
	await mockSpotify(page);
	const start = { kind: "album", id: "album3", name: "Album 4", account: "user:someone-else" };
	await seedStart(page, start, "me");
	await page.goto("/");
	await expect(overviewHeading(page)).toBeVisible();
	await expect(page).toHaveURL(/\/$/);
	expect(await storedStart(page)).toEqual(start);
});

test("Settings says where Statsify opens for the account signed in, not another account's playlist by name", async ({
	page,
}) => {
	await mockSpotify(page);
	const start = { kind: "playlist", id: "theirs", name: "Someone Else's Secret", account: "user:someone-else" };
	await seedStart(page, start, "me");
	await page.goto("/settings");
	const openOn = page.getByRole("combobox", { name: "Open on" });
	await expect(openOn).toHaveValue("/");
	await expect(openOn.getByRole("option", { name: /Someone Else/ })).toHaveCount(0);
	expect(await storedStart(page)).toEqual(start);
});
