import { expect, test, type Page } from "@playwright/test";
import {
	box,
	enterDemo,
	fromCardMenu,
	newFolder,
	noSeriousA11y,
	overviewHeading,
	playerBar,
	playlistCard,
	seedDemo,
	toastSaying,
	trackErrors,
} from "./helpers";
import { mockSpotify } from "./mock-spotify";
import { apiPath, json, webApiError } from "./respond";

/** Playlists made from your stats, the order a playlist is shown in, folders and pins. */

const playerTitle = (page: Page) => playerBar(page).locator("p").first();

test.describe("instant playlists", () => {
	test("forgotten favourites play now, or save to Spotify as a private playlist [all sizes]", async ({ page }) => {
		const errors = trackErrors(page);
		await seedDemo(page);
		await page.goto("/insights");
		const group = page.getByRole("group", { name: "Forgotten favourites as a playlist" });
		await expect(group).toBeVisible({ timeout: 20_000 });
		const firstForgotten = await page.getByRole("region", { name: "Forgotten favourites" }).getByRole("button").first().innerText();

		await group.getByRole("button", { name: /^Play/ }).click();
		await expect(playerTitle(page)).toHaveText(firstForgotten.split("\n")[0], { timeout: 10_000 });

		await group.getByRole("button", { name: /^Save to Spotify/ }).click();
		await expect(page.getByText("Saved “Forgotten favourites” to your Spotify")).toBeVisible();
		await page.getByRole("button", { name: "Open", exact: true }).click();
		await expect(page.getByRole("heading", { level: 1, name: "Forgotten favourites" })).toBeVisible();
		await expect(page.getByText("Private playlist")).toBeVisible();
		await expect(page.getByRole("status").filter({ hasText: /tracks$/ })).toHaveText(/^[1-9]\d* tracks$/);
		// Opened from the sidebar: the demo's playlist goes with a reload.
		await page.getByRole("navigation").getByRole("link", { name: "Library" }).first().click();
		await expect(page.getByRole("link", { name: "Forgotten favourites", exact: true })).toBeVisible();
		expect(errors).toEqual([]);
	});

	test("Streams saves the period's top songs, named after it", async ({ page }) => {
		const log = await mockSpotify(page, { scope: "user-top-read playlist-modify-private" });
		await page.goto("/streams?range=24h");
		const group = page.getByRole("group", { name: "Top songs as a playlist" });
		await expect(group).toBeVisible({ timeout: 20_000 });
		await noSeriousA11y(page, "streams with playlist actions");
		await group.getByRole("button", { name: /^Save to Spotify/ }).click();
		await expect(page.getByText(/^Saved “Top songs · .+” to your Spotify$/)).toBeVisible();
		expect(log.created).toHaveLength(1);
		expect(log.created[0]).toMatchObject({ public: false });
		expect(log.created[0].name).toMatch(/^Top songs · /);
		expect(log.created[0].uris.length).toBeGreaterThan(0);
		expect(log.created[0].uris.every((u) => /^spotify:track:\w+$/.test(u))).toBe(true);
		expect(new Set(log.created[0].uris).size).toBe(log.created[0].uris.length);

		await group.getByRole("button", { name: /^Play/ }).click();
		await expect.poll(() => log.playBodies.at(-1)?.uris?.[0]).toBe(log.created[0].uris[0]);
	});

	test("a sign-in from before playlists could be saved asks to sign in again, and saves nothing", async ({ page }) => {
		const log = await mockSpotify(page, { scope: "user-top-read user-read-private" });
		await page.goto("/streams?range=24h");
		const group = page.getByRole("group", { name: "Top songs as a playlist" });
		await group.getByRole("button", { name: /^Save to Spotify/ }).click();
		const dialog = page.getByRole("dialog", { name: "Allow Statsify to save playlists" });
		await expect(dialog).toBeVisible();
		await expect(dialog.getByRole("button", { name: "Sign in again" })).toBeVisible();
		await dialog.getByRole("button", { name: "Not now" }).click();
		await expect(dialog).toBeHidden();
		expect(log.requests.some((r) => r.method === "POST" && r.path === "/me/playlists")).toBe(false);
	});

	test("a playlist made whose songs Spotify then refuses says so, opens, and can be saved again", async ({ page }) => {
		const errors = trackErrors(page);
		const log = await mockSpotify(page, { scope: "user-top-read playlist-modify-private" });
		await page.route(/\/v1\/playlists\/made1\/items$/, (route) =>
			route.request().method() === "POST"
				? webApiError(route, 503, "Service unavailable")
				: route.fallback(),
		);
		await page.goto("/streams?range=24h");
		const group = page.getByRole("group", { name: "Top songs as a playlist" });
		await expect(group).toBeVisible({ timeout: 20_000 });
		await group.getByRole("button", { name: /^Save to Spotify/ }).click();
		await expect(page.getByText(/“Top songs · .+” was created, but its songs couldn't all be added/)).toBeVisible();
		await expect(page.getByText(/Spotify had a problem\. Its servers aren't answering/)).toBeVisible();
		await expect(group.getByRole("button", { name: /^Save to Spotify/ })).not.toHaveAttribute("aria-disabled");
		expect(log.created).toEqual([expect.objectContaining({ id: "made1", uris: [] })]);
		await page.getByRole("button", { name: "Open", exact: true }).click();
		await expect(page).toHaveURL(/\/playlist\/made1$/);
		expect(errors).toEqual([]);
	});

	test("when Spotify refuses for lack of permission, the same choice appears", async ({ page }) => {
		await mockSpotify(page, { noPlaylistScope: true });
		await page.goto("/streams?range=24h");
		await page.getByRole("group", { name: "Top songs as a playlist" }).getByRole("button", { name: /^Save to Spotify/ }).click();
		await expect(page.getByRole("dialog", { name: "Allow Statsify to save playlists" })).toBeVisible();
	});

	test("a slow save to Spotify isn't offered again after leaving the page and coming back", async ({ page }) => {
		const log = await mockSpotify(page, { scope: "user-top-read playlist-modify-private" });
		let slow = false;
		await page.route("https://api.spotify.com/v1/me/playlists", async (route) => {
			if (slow && route.request().method() === "POST") await page.waitForTimeout(3_000);
			return route.fallback();
		});
		await page.goto("/streams?range=24h");
		const group = page.getByRole("group", { name: "Top songs as a playlist" });
		await expect(group).toBeVisible({ timeout: 20_000 });
		slow = true;
		await group.getByRole("button", { name: /^Save to Spotify/ }).dblclick();
		await page.getByRole("navigation").getByRole("link", { name: "Overview" }).first().click();
		await expect(overviewHeading(page)).toBeVisible();
		await page.goBack();
		await expect(group.getByRole("button", { name: /^Saving…/ })).toBeDisabled();
		await expect(group.getByRole("button", { name: /^Save to Spotify/ })).toBeEnabled({ timeout: 10_000 });
		expect(log.created).toHaveLength(1);
		expect(log.created[0].uris.length).toBeGreaterThan(0);
	});
});

test("a playlist keeps the order you picked, and the sort menu has room for its arrow", async ({ page }) => {
	await enterDemo(page, "/library");
	const firstPlaylist = page.locator('a[href^="/playlist/"]').first();
	const href = await firstPlaylist.getAttribute("href");
	await firstPlaylist.click();
	const sort = page.getByLabel("Sort by");
	await sort.selectOption("title");
	const geometry = await sort.evaluate((el) => {
		const box = el.getBoundingClientRect();
		const arrow = el.parentElement!.querySelector("svg")!.getBoundingClientRect();
		return { padRight: parseFloat(getComputedStyle(el).paddingRight), gap: box.right - arrow.right, textFits: el.scrollWidth <= el.clientWidth + 1 };
	});
	expect(geometry.padRight).toBeGreaterThanOrEqual(32);
	expect(geometry.gap).toBeGreaterThanOrEqual(8);
	await page.goto("/");
	await page.goto(href!);
	await expect(page.getByLabel("Sort by")).toHaveValue("title");
});

test("sorted by title, names with accents come among their letters and numbers in their order", async ({ page }) => {
	await mockSpotify(page);
	const names = ["Zebra", "Mix 10", "Örtlich", "élan", "Opus", "Mix 2", "eager"];
	await page.route(/\/v1\/playlists\/playlist3\/items/, (route) =>
		json(route, {
			total: names.length,
			next: null,
			items: names.map((name, i) => ({ added_at: null, item: { id: `t${i}`, type: "track", name, uri: `spotify:track:t${i}`, duration_ms: 1000 * i, artists: [], album: { id: "a", name: "A", images: [] } } })),
		}),
	);
	await page.goto("/playlist/playlist3");
	const songs = page.getByRole("table").getByRole("button", { name: /^More options for / });
	const shown = () => songs.evaluateAll((all) => all.map((b) => b.getAttribute("aria-label")!.slice("More options for ".length)));
	await expect.poll(shown).toEqual(names);
	await page.getByLabel("Sort by").selectOption("title");
	await expect.poll(shown).toEqual(["eager", "élan", "Mix 2", "Mix 10", "Opus", "Örtlich", "Zebra"]);
});

test("the playlist's sort order toggle names itself in its tip and says whether it's on", async ({ page }) => {
	await enterDemo(page, "/library");
	await page.locator('a[href^="/playlist/"]').first().click();
	const toggle = page.getByRole("button", { name: "Sort descending" });
	await toggle.hover();
	const tip = page.getByRole("tooltip", { includeHidden: true });
	await expect(tip).toHaveText(/Sort descending.*off/);
	await toggle.click();
	await expect(toggle).toHaveAttribute("aria-pressed", "true");
	await page.mouse.move(0, 0);
	await toggle.hover();
	await expect(tip).toHaveText(/Sort descending.*on/);
});

test.describe("folders and pins", () => {
	const pins = (page: Page) => page.getByRole("list", { name: "Pinned" }).locator(":scope > li");

	test("drag a pin to a new place, or move it with Alt and the arrow keys", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/library");
		for (const name of ["Late Night Drive", "Focus Flow", "Gym Rotation"]) await fromCardMenu(page, name, "Pin to sidebar");
		await expect(pins(page)).toHaveText(["Late Night Drive", "Focus Flow", "Gym Rotation"]);

		// The page stays put: a drag is not a click.
		await pins(page).nth(2).scrollIntoViewIfNeeded();
		const from = await box(pins(page).nth(0));
		const to = await box(pins(page).nth(2));
		await page.mouse.move(from.x + 60, from.y + from.height / 2);
		await page.mouse.down();
		await page.mouse.move(from.x + 60, to.y + to.height - 2, { steps: 12 });
		await page.mouse.up();
		await expect(pins(page)).toHaveText(["Focus Flow", "Gym Rotation", "Late Night Drive"]);
		await expect(page).toHaveURL(/\/library$/);

		const focusFlow = page.getByRole("list", { name: "Pinned" }).getByRole("link", { name: "Focus Flow" });
		await focusFlow.focus();
		await page.keyboard.press("Alt+ArrowDown");
		await expect(pins(page)).toHaveText(["Gym Rotation", "Focus Flow", "Late Night Drive"]);
		await expect(focusFlow).toBeFocused();
		await page.keyboard.press("Alt+ArrowUp");
		await page.keyboard.press("Alt+ArrowUp");
		await expect(pins(page)).toHaveText(["Focus Flow", "Gym Rotation", "Late Night Drive"]);

		await page.reload();
		await expect(pins(page)).toHaveText(["Focus Flow", "Gym Rotation", "Late Night Drive"]);
		await page.getByRole("list", { name: "Pinned" }).getByRole("link", { name: "Gym Rotation" }).click();
		await expect(page.getByRole("heading", { level: 1, name: "Gym Rotation" })).toBeVisible();
	});

	test("a folder's tile counts the playlists it shows, not ones gone from the library", async ({ page }) => {
		await mockSpotify(page);
		await page.addInitScript(() => {
			const folder = { id: "f1", name: "Road trips", playlists: ["playlist0", "playlist2", "unfollowed-long-ago"] };
			localStorage.setItem("ss.playlist-shelf", JSON.stringify({ state: { byAccount: { "user:me": { pins: [], folders: [folder], labels: {} } } }, version: 1 }));
		});
		await page.goto("/library");
		const tile = page.getByRole("region", { name: "Folders" }).getByRole("link", { name: /Road trips/ });
		await expect(tile).toHaveText(/Road trips\s*2$/);
		await tile.click();
		await expect(page.getByText("2 playlists", { exact: true })).toBeVisible();
	});

	test("Rename selects the folder's name, so typing replaces it", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/library");
		await newFolder(page, "Chill");
		await page.getByRole("region", { name: "Folders" }).getByRole("link", { name: /^Chill/ }).click();
		await page.getByRole("button", { name: "Rename" }).click();
		await expect(page.getByRole("textbox", { name: "Folder name" })).toBeFocused();
		await page.keyboard.type("Loud");
		await page.keyboard.press("Enter");
		await expect(page.getByRole("heading", { name: "Loud", exact: true })).toBeVisible();
		await page.reload();
		await expect(page.getByRole("heading", { name: "Loud", exact: true })).toBeVisible();
	});

	test("a folder shows a playlist that isn't in your library, and lets go of it", async ({ page }) => {
		const log = await mockSpotify(page);
		await page.goto("/playlist/playlist1");
		await page.getByRole("button", { name: "Add to folder" }).click();
		await page.getByRole("dialog").getByRole("textbox", { name: "Folder name" }).fill("Road trips");
		await page.keyboard.press("Enter");
		await expect(toastSaying(page, "Added to Road trips")).toBeVisible();
		log.deletePlaylist("playlist1");
		await page.goto("/library");
		const tile = page.getByRole("region", { name: "Folders" }).getByRole("link", { name: /Road trips/ });
		await expect(playlistCard(page, "Playlist 1")).toBeVisible();
		await expect(playlistCard(page, "Playlist 2")).toHaveCount(0);
		await expect(tile).toHaveText(/Road trips\s*1$/);
		await tile.click();
		await expect(page.getByText("1 playlist", { exact: true })).toBeVisible();
		await expect(playlistCard(page, "Playlist 2")).toContainText("Not in your library");
		await fromCardMenu(page, "Playlist 2", "Remove from Road trips");
		await expect(page.getByRole("heading", { name: "This folder is empty" })).toBeVisible();
	});

	test("a pinned playlist renamed in Spotify has its new name in the sidebar once opened", async ({ page }) => {
		await mockSpotify(page);
		await page.goto("/playlist/playlist1");
		await page.getByRole("button", { name: "Pin", exact: true }).click();
		const pins = page.getByRole("list", { name: "Pinned" });
		await expect(pins.getByRole("link", { name: "Playlist 2" })).toBeVisible();
		await page.route(apiPath("/playlists/playlist1"), (route) =>
			json(route, { id: "playlist1", name: "Road trip 2", uri: "spotify:playlist:playlist1", owner: { id: "me" } }),
		);
		await page.reload();
		await expect(page.getByRole("heading", { level: 1, name: "Road trip 2" })).toBeVisible();
		await expect(pins.getByRole("link", { name: "Road trip 2" })).toBeVisible();
	});

	test("pinning a playlist on a laptop-height window brings the pin into view", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/library");
		for (const name of ["Late Night Drive", "Focus Flow", "Gym Rotation"]) {
			await fromCardMenu(page, name, "Pin to sidebar");
		}
		await expect(page.getByRole("list", { name: "Pinned" }).getByRole("link", { name: "Gym Rotation" })).toBeInViewport();
	});

	test("pin up to four playlists or folders to the sidebar, and they stay after a restart", async ({ page }) => {
		const errors = trackErrors(page);
		await seedDemo(page);
		await page.goto("/library");
		await expect(playlistCard(page, "Late Night Drive")).toBeVisible();
		const pinned = page.getByRole("list", { name: "Pinned" });
		await expect(pinned).toHaveCount(0);

		await fromCardMenu(page, "Late Night Drive", "Pin to sidebar");
		await fromCardMenu(page, "Focus Flow", "Pin to sidebar");
		await expect(pinned.getByRole("link")).toHaveText(["Late Night Drive", "Focus Flow"]);

		await newFolder(page, "Chill mixes");
		for (const name of ["Gym Rotation", "Sunday Morning"]) {
			await fromCardMenu(page, name, "Add to folder…");
			await page.getByRole("checkbox", { name: /Chill mixes/ }).click();
			await expect(page.getByRole("checkbox", { name: /Chill mixes/ })).toHaveAttribute("aria-checked", "true");
			await page.getByRole("dialog", { name: "Add to folder" }).getByRole("button", { name: "Close" }).click();
		}
		await page.getByRole("link", { name: /^Chill mixes/ }).click();
		await expect(page).toHaveURL(/\/library\?folder=/);
		await expect(page.getByRole("heading", { name: "Chill mixes" })).toBeVisible();
		await expect(page.locator(".card-interactive")).toHaveCount(2);
		await page.getByRole("button", { name: "Pin to sidebar" }).click();
		await pinned.getByRole("button", { name: "Show playlists in Chill mixes" }).click();
		await expect(pinned.getByRole("link")).toHaveText(["Late Night Drive", "Focus Flow", "Chill mixes", "Gym Rotation", "Sunday Morning"]);

		await page.goto("/library");
		await fromCardMenu(page, "Throwback Archive", "Pin to sidebar");
		await fromCardMenu(page, "Rainy Day Indie", "Pin to sidebar");
		await expect(page.getByText("The sidebar holds 4 pins")).toBeVisible();
		await expect(pinned.getByRole("link", { name: "Rainy Day Indie" })).toHaveCount(0);
		await noSeriousA11y(page, "library with folders and pins");

		await pinned.getByRole("link", { name: "Focus Flow" }).click();
		await expect(page.getByRole("heading", { level: 1, name: "Focus Flow" })).toBeVisible();
		await expect(page.getByRole("button", { name: "Unpin", exact: true })).toBeVisible();
		await page.reload();
		await expect(page.getByRole("list", { name: "Pinned" }).getByRole("link").first()).toHaveText("Late Night Drive");

		await page.getByRole("list", { name: "Pinned" }).getByRole("button", { name: "Options for Late Night Drive" }).click();
		await page.getByRole("menu", { name: "Options for Late Night Drive" }).getByRole("menuitem", { name: "Unpin" }).click();
		await expect(page.getByRole("list", { name: "Pinned" }).getByRole("link", { name: "Late Night Drive" })).toHaveCount(0);
		await page.getByRole("list", { name: "Pinned" }).getByRole("link", { name: "Chill mixes" }).click();
		await page.getByRole("button", { name: "Delete", exact: true }).click();
		await page.getByRole("button", { name: "Delete folder" }).click();
		await expect(page).toHaveURL(/\/library$/);
		await expect(page.getByRole("link", { name: /^Chill mixes/ })).toHaveCount(0);
		await expect(playlistCard(page, "Gym Rotation")).toBeVisible();
		expect(errors).toEqual([]);
	});

	test("a playlist page can pin itself and add itself to a folder", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/library");
		await page.getByRole("link", { name: "Focus Flow", exact: true }).click();
		await expect(page.getByRole("heading", { level: 1, name: "Focus Flow" })).toBeVisible();
		await page.getByRole("button", { name: "Pin", exact: true }).click();
		await expect(page.getByRole("list", { name: "Pinned" }).getByRole("link", { name: "Focus Flow" })).toBeVisible();
		await page.getByRole("button", { name: "Add to folder" }).click();
		await page.getByPlaceholder("Folder name").fill("Work");
		await page.getByRole("button", { name: "Create" }).click();
		await page.getByRole("dialog", { name: "Add to folder" }).getByRole("button", { name: "Close" }).click();
		await expect(page.getByRole("button", { name: "In Work" })).toBeVisible();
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
		await page.getByRole("list", { name: "Pinned" }).getByRole("link", { name: "Evenings" }).focus();
		await page.keyboard.press("Alt+ArrowDown");
		await expect(pins.last()).toContainText("Evenings");
	});

	test("pins move up and down from their menu, without dragging (WCAG 2.5.7)", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/library");
		for (const name of ["Late Night Drive", "Focus Flow", "Gym Rotation"]) {
			await fromCardMenu(page, name, "Pin to sidebar");
		}
		const pinned = page.getByRole("list", { name: "Pinned" });
		const pins = pinned.locator(":scope > li");
		await expect(pins).toHaveText(["Late Night Drive", "Focus Flow", "Gym Rotation"]);

		const options = pinned.getByRole("button", { name: "Options for Late Night Drive" });
		await options.click();
		await expect(page.getByRole("menuitem", { name: "Move up" })).toBeDisabled();
		await page.getByRole("menuitem", { name: "Move down" }).click();
		await expect(pins).toHaveText(["Focus Flow", "Late Night Drive", "Gym Rotation"]);
		await expect(options).toBeFocused();
		await options.click();
		await page.getByRole("menuitem", { name: "Move down" }).click();
		await expect(pins).toHaveText(["Focus Flow", "Gym Rotation", "Late Night Drive"]);
		await options.click();
		await expect(page.getByRole("menuitem", { name: "Move down" })).toBeDisabled();
		await page.getByRole("menuitem", { name: "Move up" }).click();
		await expect(pins).toHaveText(["Focus Flow", "Late Night Drive", "Gym Rotation"]);

		// Unpinning from the menu leaves focus on the pin that takes its place.
		await options.click();
		await page.getByRole("menuitem", { name: "Unpin" }).click();
		await expect(pins).toHaveText(["Focus Flow", "Gym Rotation"]);
		await expect(pinned.getByRole("link", { name: "Gym Rotation" })).toBeFocused();
	});

	test("a pinned folder is the current page only while it is open", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/library");
		await newFolder(page, "Chill mixes");
		await page.getByRole("link", { name: /^Chill mixes/ }).click();
		await page.getByRole("button", { name: "Pin to sidebar" }).click();
		const pin = page.getByRole("list", { name: "Pinned" }).getByRole("link", { name: "Chill mixes" });
		await expect(pin).toHaveAttribute("aria-current", "page");
		await page.goto("/library?tab=liked");
		await expect(pin).not.toHaveAttribute("aria-current", "page");
	});
});
