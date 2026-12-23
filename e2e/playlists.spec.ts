import { expect, test, type Page } from "@playwright/test";
import { noSeriousA11y, seedDemo, trackErrors } from "./helpers";
import { mockSpotify } from "./mock-spotify";

/** Instant playlists from your stats, per-song lyrics timing, and reordering sidebar pins. */

const playerTitle = (page: Page) => page.getByRole("region", { name: "Player" }).locator("p").first();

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
		// (The demo keeps it until the page reloads; a real account keeps it in Spotify.)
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

		// Play sends the same songs to the player.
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
				? route.fulfill({ status: 503, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ error: { status: 503, message: "Service unavailable" } }) })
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
});

test.describe("lyrics timing per song", () => {
	test("a nudge belongs to its song; other songs keep the default", async ({ page }) => {
		// Clocked, so Next starts the next song at 0:00 and Previous goes back a song rather
		// than starting this one again.
		await mockSpotify(page, { lyrics: "word", clocked: true });
		await page.goto("/lyrics");
		const timing = page.getByRole("group", { name: "Lyrics timing" });
		await expect(timing).toContainText("In time");
		for (let i = 0; i < 3; i++) await page.getByRole("button", { name: "Show lyrics sooner" }).click();
		await expect(timing).toContainText("0.3 s sooner");

		const player = page.getByRole("region", { name: "Player" });
		await player.getByRole("button", { name: "Next", exact: true }).click();
		await expect(timing).toContainText("In time");
		await player.getByRole("button", { name: "Previous", exact: true }).click();
		await expect(timing).toContainText("0.3 s sooner");

		await page.reload();
		await expect(page.getByRole("group", { name: "Lyrics timing" })).toContainText("0.3 s sooner");
		await page.goto("/settings");
		await expect(page.getByRole("slider", { name: "Default lyrics timing" })).toBeVisible();
	});
});

test.describe("pinned playlists", () => {
	async function pin(page: Page, name: string) {
		const card = page.locator(".card-interactive").filter({ has: page.getByRole("link", { name, exact: true }) });
		await card.hover();
		await card.getByRole("button", { name: `More for ${name}` }).click();
		await page.getByRole("menuitem", { name: "Pin to sidebar" }).click();
	}
	const pins = (page: Page) => page.getByRole("list", { name: "Pinned" }).locator(":scope > li");

	test("drag a pin to a new place, or move it with Alt and the arrow keys", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/library");
		for (const name of ["Late Night Drive", "Focus Flow", "Gym Rotation"]) await pin(page, name);
		await expect(pins(page)).toHaveText(["Late Night Drive", "Focus Flow", "Gym Rotation"]);

		// Drag the first pin below the last. A drag is not a click: the page stays put.
		await pins(page).nth(2).scrollIntoViewIfNeeded();
		const from = (await pins(page).nth(0).boundingBox())!;
		const to = (await pins(page).nth(2).boundingBox())!;
		await page.mouse.move(from.x + 60, from.y + from.height / 2);
		await page.mouse.down();
		await page.mouse.move(from.x + 60, to.y + to.height - 2, { steps: 12 });
		await page.mouse.up();
		await expect(pins(page)).toHaveText(["Focus Flow", "Gym Rotation", "Late Night Drive"]);
		await expect(page).toHaveURL(/\/library$/);

		// Keyboard: Alt + ↓ moves the focused pin and keeps focus on it.
		const focusFlow = page.getByRole("list", { name: "Pinned" }).getByRole("link", { name: "Focus Flow" });
		await focusFlow.focus();
		await page.keyboard.press("Alt+ArrowDown");
		await expect(pins(page)).toHaveText(["Gym Rotation", "Focus Flow", "Late Night Drive"]);
		await expect(focusFlow).toBeFocused();
		await page.keyboard.press("Alt+ArrowUp");
		await page.keyboard.press("Alt+ArrowUp");
		await expect(pins(page)).toHaveText(["Focus Flow", "Gym Rotation", "Late Night Drive"]);

		// The order is kept, and a plain click still opens the pin.
		await page.reload();
		await expect(pins(page)).toHaveText(["Focus Flow", "Gym Rotation", "Late Night Drive"]);
		await page.getByRole("list", { name: "Pinned" }).getByRole("link", { name: "Gym Rotation" }).click();
		await expect(page.getByRole("heading", { level: 1, name: "Gym Rotation" })).toBeVisible();
	});
});
