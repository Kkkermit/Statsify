import { expect, test, type Page } from "@playwright/test";
import {
	box,
	delayAnswers,
	enterDemo,
	holdAnswers,
	noSeriousA11y,
	openPage,
	playerBar,
	seedDemo,
	sidewaysScroll,
	songOf,
	toastSaying,
	trackErrors,
} from "./helpers";
import { mockSpotify, type MockLog } from "./mock-spotify";
import { apiPath, webApiError } from "./respond";

/** Up next and the queue, in its window, beside the page and on Now Playing. */

const skips = (log: MockLog) =>
	log.requests.filter((r) => r.method === "POST" && r.path.startsWith("/me/player/next")).length;
const listPlays = (log: MockLog) => log.playBodies.filter((b) => Array.isArray(b.uris)).length;
const table = (page: Page, name: string | RegExp) => page.getByRole("table", { name });
const titles = (page: Page, list: string | RegExp) =>
	table(page, list)
		.getByRole("row")
		.evaluateAll((rows) => rows.map((r) => r.querySelector("p")?.textContent?.trim() ?? ""));

/** The song in the player bar. */
const inPlayer = (page: Page, song: string) =>
	playerBar(page).getByText(song, { exact: true }).filter({ visible: true });

/** Play the first playlist from its page, and return its songs in order. */
async function playPlaylist(page: Page): Promise<string[]> {
	await page.goto("/playlist/playlist0");
	await expect(table(page, "Tracks in Playlist 1").getByRole("row").first()).toBeVisible();
	const order = await titles(page, "Tracks in Playlist 1");
	await page.getByRole("main").getByRole("button", { name: "Play", exact: true }).click();
	await expect(inPlayer(page, order[0])).toBeVisible();
	return order;
}

const queueButton = (page: Page) => playerBar(page).getByRole("button", { name: "Queue", exact: true });
const queueWindow = (page: Page) => page.getByRole("dialog", { name: "Queue" });

async function openQueue(page: Page) {
	await queueButton(page).click();
	const dialog = queueWindow(page);
	await expect(dialog.getByRole("table", { name: "Up next" })).toBeVisible();
	return dialog;
}

const playRow = async (page: Page, list: string, index: number) => {
	const row = table(page, list).getByRole("row").nth(index);
	await row.hover();
	await row.getByRole("button", { name: /^Play / }).click();
};

test.describe("the Queue window", () => {
	// A page this narrow has no room for the queue beside it.
	test.use({ viewport: { width: 1200, height: 768 } });

	test("a song from Up next plays by skipping to it, and the playlist plays on after it", async ({ page }) => {
		const errors = trackErrors(page);
		const log = await mockSpotify(page);
		const order = await playPlaylist(page);
		const dialog = await openQueue(page);
		await expect(dialog.getByText("Playing from")).toContainText("Playlist 1");
		expect((await titles(page, "Up next")).slice(0, 4)).toEqual(order.slice(1, 5));

		await playRow(page, "Up next", 2);
		await expect(dialog.getByRole("table", { name: "Now playing" })).toContainText(order[3]);
		await expect.poll(() => skips(log)).toBe(3);
		expect(listPlays(log)).toBe(0);
		await expect.poll(() => titles(page, "Up next").then((t) => t[0])).toBe(order[4]);
		await expect(dialog.getByText("Playing from")).toContainText("Playlist 1");
		await expect(inPlayer(page, order[3])).toBeVisible();
		expect(errors).toEqual([]);
	});

	test("a song added to the queue plays next, then the playlist carries on", async ({ page }) => {
		const log = await mockSpotify(page);
		const order = await playPlaylist(page);
		const row = page.getByRole("table", { name: "Tracks in Playlist 1" }).getByRole("row").nth(9);
		const more = row.getByRole("button", { name: /^More options for/ });
		const name = await songOf(more);
		await more.click();
		await page.getByRole("menuitem", { name: "Add to queue" }).click();
		await expect(page.getByText(`Added “${name}” to the queue`)).toBeVisible();

		await openQueue(page);
		await expect.poll(() => titles(page, "Up next").then((t) => t.slice(0, 2))).toEqual([name, order[1]]);
		await queueWindow(page).getByRole("button", { name: "Next", exact: true }).click();
		await expect(page.getByRole("table", { name: "Now playing" })).toContainText(name);
		await expect.poll(() => titles(page, "Up next").then((t) => t[0])).toBe(order[1]);
		expect(listPlays(log)).toBe(0);
	});

	test("a double-click on a song in Up next skips to it once", async ({ page }) => {
		const log = await mockSpotify(page, { latency: 120 });
		const order = await playPlaylist(page);
		await openQueue(page);
		await page
			.getByRole("table", { name: "Up next" })
			.getByRole("row")
			.nth(1)
			.getByText(order[2], { exact: true })
			.dblclick();
		await expect(page.getByRole("table", { name: "Now playing" })).toContainText(order[2]);
		// Long enough for a second jump's skips to have gone out.
		await page.waitForTimeout(800);
		expect(skips(log)).toBe(2);
		expect(await titles(page, "Up next").then((t) => t[0])).toBe(order[3]);
	});

	test("a double-click on a song's number in Up next plays that song", async ({ page }) => {
		const log = await mockSpotify(page);
		const order = await playPlaylist(page);
		const dialog = await openQueue(page);
		await dialog
			.getByRole("table", { name: "Up next" })
			.getByRole("button", { name: `Play ${order[1]}`, exact: true })
			.hover();
		await page.mouse.down();
		await page.mouse.up();
		await expect(dialog.getByRole("table", { name: "Now playing" })).toContainText(order[1]);
		// Spotify has carried out the skip once Up next is asked for again.
		const asked = () => log.requests.map((r) => `${r.method} ${r.path}`);
		await expect
			.poll(() => asked().lastIndexOf("GET /me/player/queue"))
			.toBeGreaterThan(asked().indexOf("POST /me/player/next"));
		// The button under the pointer now plays the next song.
		await page.mouse.down({ clickCount: 2 });
		await page.mouse.up({ clickCount: 2 });
		await page.waitForTimeout(800);
		expect(skips(log)).toBe(1);
		await expect(dialog.getByRole("table", { name: "Now playing" })).toContainText(order[1]);
	});

	test("while the skips go out, Up next lists what follows the chosen song", async ({ page }) => {
		const log = await mockSpotify(page);
		const order = await playPlaylist(page);
		await delayAnswers(page, apiPath("/me/player/next"), 400);
		const dialog = await openQueue(page);
		await playRow(page, "Up next", 4);
		await expect(dialog.getByRole("table", { name: "Now playing" })).toContainText(order[5]);
		await expect.poll(() => skips(log)).toBeGreaterThanOrEqual(2);
		expect(skips(log)).toBeLessThan(5);
		expect((await titles(page, "Up next")).slice(0, 2)).toEqual(order.slice(6, 8));
		await expect.poll(() => skips(log)).toBe(5);
		await expect.poll(() => titles(page, "Up next").then((t) => t[0])).toBe(order[6]);
	});

	test("a list played while the skips go out starts where it was asked to", async ({ page }) => {
		const log = await mockSpotify(page);
		const order = await playPlaylist(page);
		await delayAnswers(page, apiPath("/me/player/next"), 300);
		await openQueue(page);
		await playRow(page, "Up next", 15);
		await expect.poll(() => skips(log)).toBeGreaterThanOrEqual(1);
		await page.keyboard.press("Escape");
		await page
			.getByRole("table", { name: "Tracks in Playlist 1" })
			.getByRole("button", { name: `Play ${order[0]}`, exact: true })
			.focus();
		await page.keyboard.press("Enter");
		await expect.poll(() => log.playBodies.length).toBe(2);
		const sent = skips(log);
		// Long enough for the rest of the skips to have gone out.
		await page.waitForTimeout(2_000);
		expect(skips(log)).toBe(sent);
		await expect(inPlayer(page, order[0])).toBeVisible();
	});

	test("a song chosen in Up next picks up where it stopped last time", async ({ page }) => {
		await page.addInitScript(() => {
			// "Track 40", the fourth song of the playlist, stopped at 1:30 a while ago.
			const songs = { "spotify:track:track39": { ms: 90_000, at: Date.now() - 3_600_000 } };
			localStorage.setItem("ss.resume", JSON.stringify({ state: { songs, last: null }, version: 0 }));
		});
		const log = await mockSpotify(page, { clocked: true });
		const order = await playPlaylist(page);
		expect(order[3]).toBe("Track 40");
		const player = playerBar(page);
		await expect(player.getByRole("button", { name: "Pause", exact: true }).filter({ visible: true })).toBeVisible();
		await delayAnswers(page, apiPath("/me/player/next"), 200);
		const dialog = await openQueue(page);
		await playRow(page, "Up next", 2);
		await expect(dialog.getByRole("table", { name: "Now playing" })).toContainText(order[3]);
		await expect(page.getByText(`Picked up “${order[3]}” at 1:30`)).toBeVisible();
		await expect.poll(() => skips(log)).toBe(3);
		await expect.poll(() => log.position()).toBeGreaterThanOrEqual(90_000);
		const sent = log.requests.filter((r) => r.method !== "GET").map((r) => r.path.split("?")[0]);
		expect(sent.slice(sent.lastIndexOf("/me/player/play") + 1)).toEqual([
			"/me/player/next",
			"/me/player/next",
			"/me/player/next",
			"/me/player/seek",
		]);
	});

	test("works by keyboard, says what it is, and gives focus back when it closes", async ({ page }) => {
		const log = await mockSpotify(page);
		const order = await playPlaylist(page);
		const button = queueButton(page);
		await button.focus();
		await page.keyboard.press("Enter");
		const dialog = queueWindow(page);
		await expect(dialog.getByRole("table", { name: "Up next" })).toBeVisible();
		await noSeriousA11y(page, "queue");
		await dialog
			.getByRole("table", { name: "Up next" })
			.getByRole("button", { name: `Play ${order[2]}` })
			.focus();
		await page.keyboard.press("Enter");
		await expect(dialog.getByRole("table", { name: "Now playing" })).toContainText(order[2]);
		await expect.poll(() => skips(log)).toBe(2);
		await page.keyboard.press("Escape");
		await expect(dialog).toBeHidden();
		await expect(button).toBeFocused();
	});

	test("its controls offer no shortcut keys, which don't work in it", async ({ page }) => {
		const log = await mockSpotify(page);
		await playPlaylist(page);
		const dialog = await openQueue(page);
		const tip = page.getByRole("tooltip", { includeHidden: true });
		await dialog.getByRole("button", { name: "Shuffle" }).hover();
		await expect(tip).toHaveText("Shuffle: off");
		await dialog.getByRole("button", { name: "Next", exact: true }).hover();
		await expect(tip).toHaveText("Next");
		for (const name of ["Shuffle", "Previous", "Pause", "Next", "Repeat"]) {
			await expect(dialog.getByRole("button", { name, exact: true })).not.toHaveAttribute("aria-keyshortcuts");
		}
		await page.keyboard.press("s");
		await page.keyboard.press("Shift+ArrowRight");
		await page.waitForTimeout(500);
		expect(log.requests.filter((r) => r.method !== "GET" && /shuffle|next/.test(r.path))).toEqual([]);
		await page.keyboard.press("Escape");
		const bar = playerBar(page);
		await expect(bar.getByRole("button", { name: "Next", exact: true })).toHaveAttribute(
			"aria-keyshortcuts",
			"Shift+ArrowRight",
		);
	});

	test("focus stays in Up next when the song chosen was far down it", async ({ page }) => {
		await mockSpotify(page);
		await playPlaylist(page);
		const dialog = await openQueue(page);
		const before = await titles(page, "Up next");
		await dialog
			.getByRole("table", { name: "Up next" })
			.getByRole("button", { name: `Play ${before[15]}` })
			.focus();
		// The jump waits to hear what Next plays.
		await playerBar(page).getByRole("button", { name: "Next", includeHidden: true }).dispatchEvent("click");
		await page.keyboard.press("Enter");
		await expect(dialog.getByRole("table", { name: "Now playing" })).toContainText(before[15]);
		await expect(dialog.getByRole("button", { name: `Play ${before[16]}`, exact: true })).toBeFocused();
	});

	test("a song's More options menu opens in it and works", async ({ page }) => {
		await mockSpotify(page);
		const order = await playPlaylist(page);
		const dialog = await openQueue(page);
		await dialog.getByRole("button", { name: `More options for ${order[3]}`, exact: true }).click();
		const menu = page.getByRole("menu", { name: `More options for ${order[3]}` });
		await expect(menu.getByRole("menuitem").first()).toBeFocused();
		await noSeriousA11y(page, "song menu in the queue");
		await menu.getByRole("menuitem", { name: "Add to queue" }).click();
		await expect(dialog.getByText(`Added “${order[3]}” to the queue`)).toBeVisible();
		await expect.poll(() => titles(page, "Up next").then((t) => t[0])).toBe(order[3]);
	});

	test("focus stays with the song whose menu added it to the queue, as the rows move down", async ({ page }) => {
		await mockSpotify(page);
		const order = await playPlaylist(page);
		const dialog = await openQueue(page);
		const more = (name: string) => dialog.getByRole("button", { name: `More options for ${name}`, exact: true });
		await more(order[3]).focus();
		await page.keyboard.press("Enter");
		await page.getByRole("menuitem", { name: "Add to queue" }).click();
		await expect
			.poll(() => titles(page, "Up next").then((t) => t.slice(0, 5)))
			.toEqual([order[3], ...order.slice(1, 5)]);
		await expect(more(order[3]).nth(1)).toBeFocused();
	});

	test("a link in it opens the page and puts the queue away", async ({ page }) => {
		await mockSpotify(page);
		await playPlaylist(page);
		const dialog = await openQueue(page);
		await dialog.getByRole("link", { name: "Playlist 1" }).click();
		await expect(dialog).toBeHidden();
		await expect(page).toHaveURL(/\/playlist\/playlist0$/);
	});

	test("a link to the page already open puts the queue away too", async ({ page }) => {
		await mockSpotify(page);
		await playPlaylist(page);
		let dialog = await openQueue(page);
		const artist = dialog.getByRole("table", { name: "Now playing" }).getByRole("link").first();
		const href = (await artist.getAttribute("href")) ?? "";
		await dialog.getByRole("button", { name: "Close" }).click();
		await page.goto(href);
		dialog = await openQueue(page);
		await dialog.getByRole("table", { name: "Now playing" }).getByRole("link").first().click();
		await expect(dialog).toBeHidden();
	});

	test("a link in it moves within the app, and focus goes where the page is", async ({ page }) => {
		await mockSpotify(page);
		await playPlaylist(page);
		let loads = 0;
		page.on("load", () => loads++);
		// A link to the page already open.
		const button = queueButton(page);
		await button.focus();
		await page.keyboard.press("Enter");
		const dialog = queueWindow(page);
		await dialog.getByRole("link", { name: "Playlist 1" }).focus();
		await page.keyboard.press("Enter");
		await expect(dialog).toBeHidden();
		await expect(button).toBeFocused();
		// A link to another page.
		await openQueue(page);
		const artist = dialog.getByRole("table", { name: "Up next" }).getByRole("link").first();
		const name = (await artist.textContent()) ?? "";
		await artist.click();
		await expect(dialog).toBeHidden();
		await expect(page.getByRole("heading", { level: 1, name, exact: true })).toBeFocused();
		expect(loads).toBe(0);
	});

	test("opened before the player has answered, it waits for it instead of saying nothing is playing", async ({
		page,
	}) => {
		await mockSpotify(page);
		const release = await holdAnswers(page, apiPath("/me/player"));
		await page.goto("/");
		await queueButton(page).click();
		const dialog = queueWindow(page);
		await expect(dialog.getByRole("status").filter({ hasText: "Checking your player" })).toBeVisible();
		await expect(dialog).not.toContainText("Nothing is playing");
		release();
		await expect(dialog.getByRole("table", { name: "Now playing" })).toContainText("Track 1");
	});

	test("with nothing playing, it says so", async ({ page }) => {
		await mockSpotify(page, { empty: true });
		await page.goto("/");
		await queueButton(page).click();
		await expect(queueWindow(page)).toContainText("Nothing is playing");
	});

	test("a queue that won't load says so and loads again on Try again", async ({ page }) => {
		await mockSpotify(page);
		let failures = Number.POSITIVE_INFINITY;
		await page.route(
			apiPath("/me/player/queue"),
			async (route) => {
				if (route.request().method() === "GET" && failures-- > 0) {
					return webApiError(route, 404, "Not found");
				}
				return route.fallback();
			},
		);
		await playPlaylist(page);
		await queueButton(page).click();
		const dialog = queueWindow(page);
		// The playlist shows a moment after its song, and Up next asks again then.
		await expect(dialog.getByText("Playing from")).toContainText("Playlist 1");
		await expect(dialog.getByRole("alert")).toContainText("Couldn't load the queue");
		failures = 0;
		await dialog.getByRole("button", { name: "Try again" }).click();
		await expect(dialog.getByRole("table", { name: "Up next" })).toBeVisible();
	});

	test("a skip Spotify fails partway shows the song it got to, and says what went wrong", async ({ page }) => {
		const log = await mockSpotify(page);
		const order = await playPlaylist(page);
		let seen = 0;
		await page.route(
			apiPath("/me/player/next"),
			async (route) => {
				if (++seen === 2) {
					return webApiError(route, 503, "Service unavailable");
				}
				return route.fallback();
			},
		);
		const dialog = await openQueue(page);
		await playRow(page, "Up next", 3);
		await expect(page.getByText("Spotify had a problem")).toBeVisible();
		await expect(dialog.getByRole("table", { name: "Now playing" })).toContainText(order[1]);
		expect(skips(log)).toBe(1);
	});

	test("a toast over it leaves its Close button free, on a tablet", async ({ page }) => {
		await page.setViewportSize({ width: 820, height: 1180 });
		await mockSpotify(page);
		await playPlaylist(page);
		const dialog = await openQueue(page);
		const row = dialog.getByRole("table", { name: "Up next" }).getByRole("row").nth(1);
		await row.getByRole("button", { name: /^More options for/ }).click();
		await page.getByRole("menuitem", { name: "Add to queue" }).click();
		const toast = toastSaying(page, "to the queue");
		await expect(toast).toBeVisible();
		const [t, close] = [await box(toast), await box(dialog.getByRole("button", { name: "Close" }))];
		const overlaps =
			t.x < close.x + close.width &&
			close.x < t.x + t.width &&
			t.y < close.y + close.height &&
			close.y < t.y + t.height;
		expect(overlaps).toBe(false);
		await dialog.getByRole("button", { name: "Close" }).click();
		await expect(dialog).toBeHidden();
	});

	test("says what went wrong when Spotify won't say what's playing", async ({ page }) => {
		await mockSpotify(page);
		await page.route(
			apiPath("/me/player"),
			(route) =>
				route.request().method() === "GET"
					? webApiError(route, 503, "Service unavailable")
					: route.fallback(),
		);
		await page.goto("/");
		await queueButton(page).click();
		const dialog = queueWindow(page);
		await expect(dialog.getByRole("alert")).toContainText("Spotify had a problem");
		await expect(dialog.getByRole("button", { name: "Try again" })).toBeVisible();
		await expect(dialog).not.toContainText("Nothing is playing");
	});
});

test.describe("Up next on Now playing", () => {
	test("[all sizes] a tap anywhere on a song plays it", async ({ page }) => {
		const log = await mockSpotify(page);
		const order = await playPlaylist(page);
		await page.goto("/now-playing");
		const row = page
			.getByRole("region", { name: "Up next" })
			.getByRole("table", { name: "Up next" })
			.getByRole("row")
			.nth(1);
		await expect(row).toContainText(order[2]);
		// On the cover: part of the row under a mouse, of its Play button on touch (`force`: whichever is there).
		await row
			.getByRole("cell")
			.nth(1)
			.click({ position: { x: 20, y: 20 }, force: true });
		await expect(page.getByRole("heading", { level: 1, name: order[2] })).toBeVisible();
		await expect.poll(() => skips(log)).toBe(2);
	});

	test("[all sizes] a tap on a song's name plays it, with a listening history that names open stats from elsewhere", async ({ page }) => {
		const log = await mockSpotify(page);
		const order = await playPlaylist(page);
		// Names in lists are buttons once the first plays have been saved.
		await expect(page.getByRole("table", { name: "Tracks in Playlist 1" }).getByRole("button", { name: order[2], exact: true })).toBeVisible();
		// Within the app, so the history stays loaded.
		await playerBar(page).getByRole("link").filter({ visible: true }).first().click();
		const upNext = page.getByRole("region", { name: "Up next" }).getByRole("table", { name: "Up next" });
		await upNext.getByText(order[2], { exact: true }).click();
		await expect(page.getByRole("heading", { level: 1, name: order[2] })).toBeVisible();
		await expect.poll(() => skips(log)).toBe(2);
	});

	test("[all sizes] plays a song by skipping to it, and the playlist plays on", async ({ page }) => {
		const log = await mockSpotify(page);
		const order = await playPlaylist(page);
		await page.goto("/now-playing");
		const card = page.getByRole("region", { name: "Up next" });
		await expect(card.getByRole("table", { name: "Up next" })).toBeVisible();
		await expect(card).toContainText("Playing from");
		await card
			.getByRole("table", { name: "Up next" })
			.getByRole("button", { name: `Play ${order[2]}` })
			.click();
		await expect(page.getByRole("heading", { level: 1, name: order[2] })).toBeVisible();
		await expect.poll(() => skips(log)).toBe(2);
		expect(listPlays(log)).toBe(0);
		await expect.poll(() => titles(page, "Up next").then((t) => t[0])).toBe(order[3]);
	});
});

test.describe("the demo's Queue window", () => {
	// A page this narrow has no room for the queue beside it.
	test.use({ viewport: { width: 1200, height: 768 } });

	test("a preview from a song's menu puts the queue away, to play in its dock", async ({ page }) => {
		await enterDemo(page, "/");
		const dialog = await openQueue(page);
		const name = (await titles(page, "Up next"))[1];
		await dialog.getByRole("button", { name: `More options for ${name}`, exact: true }).click();
		await page.getByRole("menuitem", { name: "Play 30-second preview" }).click();
		await expect(dialog).toBeHidden();
		await expect(page.getByRole("complementary", { name: `Preview: ${name}` })).toBeVisible();
		await page.getByRole("button", { name: "Close preview" }).click();
		await expect(page.getByRole("complementary", { name: `Preview: ${name}` })).toBeHidden();
	});

	test("an ended session takes its queue with it", async ({ page, context }) => {
		await enterDemo(page, "/");
		await openQueue(page);
		const other = await context.newPage();
		await other.goto("/");
		await other.evaluate(() => localStorage.removeItem("ss.demo"));
		await page.getByRole("button", { name: "Try the demo" }).click();
		await expect(playerBar(page)).toBeVisible();
		await expect(queueWindow(page)).toBeHidden();
	});

	test("shuffle off keeps playing a song from the queue that the list doesn't have", async ({ page }) => {
		await enterDemo(page, "/top/tracks");
		await page.getByRole("radio", { name: "Last 4 weeks" }).click();
		// The demo plays the first 30 of these: the 41st is not among them.
		const row = page.getByRole("table", { name: "Top tracks" }).getByRole("row").nth(40);
		const menu = row.getByRole("button", { name: /^More options for/ });
		const name = await songOf(menu);
		const dialog = await openQueue(page);
		await dialog.getByRole("button", { name: "Shuffle" }).click();
		await expect(dialog.getByRole("button", { name: "Shuffle" })).toHaveAttribute("aria-pressed", "true");
		await page.keyboard.press("Escape");
		await menu.click();
		await page.getByRole("menuitem", { name: "Add to queue" }).click();
		await openQueue(page);
		await dialog.getByRole("button", { name: "Next", exact: true }).click();
		await expect(dialog.getByRole("table", { name: "Now playing" })).toContainText(name);
		await dialog.getByRole("button", { name: "Shuffle" }).click();
		await expect(dialog.getByRole("button", { name: "Shuffle" })).toHaveAttribute("aria-pressed", "false");
		// Spotify changes the order of what follows, never the song playing.
		await page.waitForTimeout(2_000);
		await expect(dialog.getByRole("table", { name: "Now playing" })).toContainText(name);
	});

	test("at the last song, Up next goes back to the start with repeat on, and ends with it off", async ({ page }) => {
		await enterDemo(page, "/");
		await page
			.getByRole("region", { name: "Player" })
			.locator('a[href^="/album/"]')
			.filter({ visible: true })
			.first()
			.click();
		const songs = page.getByRole("main").getByRole("table", { name: /^Tracks on / });
		await expect(songs.getByRole("row").first()).toBeVisible();
		const album = await titles(page, /^Tracks on /);
		await page.getByRole("main").getByRole("button", { name: "Play", exact: true }).click();
		const dialog = await openQueue(page);
		await dialog.getByRole("button", { name: "Repeat" }).click();
		await expect(dialog.getByRole("button", { name: "Repeat" })).toHaveAttribute("aria-pressed", "true");
		await expect(dialog.getByRole("table", { name: "Now playing" })).toContainText(album[0]);
		await expect.poll(() => titles(page, "Up next").then((t) => t.slice(0, album.length - 1))).toEqual(album.slice(1));
		await playRow(page, "Up next", album.length - 2);
		await expect(dialog.getByRole("table", { name: "Now playing" })).toContainText(album[album.length - 1]);
		await expect.poll(() => titles(page, "Up next")).toEqual(album);
		await dialog.getByRole("button", { name: "Repeat" }).click();
		await dialog.getByRole("button", { name: "Repeat one track" }).click();
		await expect(dialog.getByRole("button", { name: "Repeat" })).toHaveAttribute("aria-pressed", "false");
		await expect(dialog.getByText("Nothing queued")).toBeVisible();
	});

	test("with shuffle on, Up next shows the order the songs play in", async ({ page }) => {
		await enterDemo(page, "/");
		const dialog = await openQueue(page);
		const inOrder = await titles(page, "Up next");
		await dialog.getByRole("button", { name: "Shuffle" }).click();
		await expect(dialog.getByRole("button", { name: "Shuffle" })).toHaveAttribute("aria-pressed", "true");
		await expect.poll(() => titles(page, "Up next")).not.toEqual(inOrder);
		const next = await titles(page, "Up next");
		await dialog.getByRole("button", { name: "Next", exact: true }).click();
		await expect(dialog.getByRole("table", { name: "Now playing" })).toContainText(next[0]);
		await expect.poll(() => titles(page, "Up next").then((t) => t[0])).toBe(next[1]);
		await playRow(page, "Up next", 1);
		await expect(dialog.getByRole("table", { name: "Now playing" })).toContainText(next[2]);
	});
});

test.describe("the queue beside the page", () => {
	const panel = (page: Page) => page.getByRole("complementary", { name: "Queue", exact: true });
	/** Another device adds a song to the queue, which Statsify only hears of by asking. */
	const queueElsewhere = (page: Page, uri: string) =>
		page.evaluate(
			(song) =>
				fetch(`https://api.spotify.com/v1/me/player/queue?uri=${song}`, {
					method: "POST",
					headers: { Authorization: "Bearer access-0" },
				}).then((r) => r.status),
			uri,
		);

	test("opens on the right, makes room rather than cover the page, and stays from page to page", async ({ page }) => {
		const errors = trackErrors(page);
		await mockSpotify(page);
		const order = await playPlaylist(page);
		const main = page.getByRole("main");
		const before = await box(main);
		await expect(queueButton(page)).toHaveAttribute("aria-pressed", "false");
		await queueButton(page).click();
		await expect(panel(page).getByRole("table", { name: "Up next" })).toBeVisible();
		await expect(queueButton(page)).toHaveAttribute("aria-pressed", "true");
		expect((await titles(page, "Up next")).slice(0, 3)).toEqual(order.slice(1, 4));
		await expect(panel(page)).toContainText(/Next 20 songs, \d/);
		const [room, side] = [await box(main), await box(panel(page))];
		expect(room.width).toBeLessThan(before.width);
		expect(room.x + room.width).toBeLessThanOrEqual(side.x + 1);
		await noSeriousA11y(page, "queue beside the page");

		await panel(page).getByRole("link", { name: "Playlist 1" }).click();
		await openPage(page, "Library");
		await expect(page.getByRole("heading", { level: 1 })).toContainText("Library");
		await expect(panel(page)).toBeVisible();
		await page.reload();
		await expect(panel(page).getByRole("table", { name: "Up next" })).toBeVisible();
		await queueButton(page).click();
		await expect(panel(page)).toBeHidden();
		expect(errors).toEqual([]);
	});

	test("moves to a window and back from its header, and Settings has the same choice", async ({ page }) => {
		await enterDemo(page, "/settings");
		const choice = page.getByRole("radiogroup", { name: "Queue" });
		await expect(choice.getByRole("radio", { name: "Right sidebar" })).toBeChecked();
		await queueButton(page).click();
		await panel(page).getByRole("button", { name: "Show the queue in a window" }).click();
		const dialog = queueWindow(page);
		await expect(dialog.getByRole("table", { name: "Up next" })).toBeVisible();
		await expect(panel(page)).toBeHidden();
		await page.keyboard.press("Escape");
		await expect(queueButton(page)).toBeFocused();
		await expect(choice.getByRole("radio", { name: "Window" })).toBeChecked();
		await queueButton(page).click();
		await dialog.getByRole("button", { name: "Show beside the page" }).click();
		await expect(dialog).toBeHidden();
		await expect(panel(page).getByRole("table", { name: "Up next" })).toBeVisible();
		await expect(choice.getByRole("radio", { name: "Right sidebar" })).toBeChecked();
	});

	test("Q shows and hides it, and Esc inside it closes it, back to its button", async ({ page }) => {
		await enterDemo(page, "/");
		await expect(queueButton(page)).toBeVisible();
		await page.keyboard.press("q");
		await expect(panel(page).getByRole("table", { name: "Up next" })).toBeVisible();
		await page.keyboard.press("q");
		await expect(panel(page)).toBeHidden();
		await page.keyboard.press("q");
		const more = panel(page).getByRole("table", { name: "Up next" }).getByRole("button", { name: /^More options/ });
		await more.first().click();
		await expect(page.getByRole("menu")).toBeVisible();
		// The menu takes the first Esc.
		await page.keyboard.press("Escape");
		await expect(page.getByRole("menu")).toBeHidden();
		await expect(panel(page)).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(panel(page)).toBeHidden();
		await expect(queueButton(page)).toBeFocused();
	});

	test("a double-click on its button shows it, and another hides it", async ({ page }) => {
		await enterDemo(page, "/");
		await queueButton(page).dblclick();
		await expect(panel(page)).toBeVisible();
		await expect(queueButton(page)).toHaveAttribute("aria-pressed", "true");
		await queueButton(page).dblclick();
		await expect(panel(page)).toHaveCount(0);
	});

	test("a window made narrower or wider changes where it shows, never both at once", async ({ page }) => {
		await enterDemo(page, "/");
		await queueButton(page).click();
		const dialog = queueWindow(page);
		await panel(page).getByRole("button", { name: "Show the queue in a window" }).focus();
		await page.setViewportSize({ width: 1200, height: 768 });
		await expect(panel(page)).toBeHidden();
		await expect(queueButton(page)).toBeFocused();
		await queueButton(page).click();
		await expect(dialog.getByRole("table", { name: "Up next" })).toBeVisible();
		await page.setViewportSize({ width: 1366, height: 768 });
		await expect(panel(page).getByRole("table", { name: "Up next" })).toBeVisible();
		await expect(dialog).toBeHidden();
	});

	test("messages and previews show beside it, never over it", async ({ page }) => {
		await enterDemo(page, "/");
		await queueButton(page).click();
		const more = panel(page).getByRole("table", { name: "Up next" }).getByRole("button", { name: /^More options/ });
		await more.nth(1).click();
		await page.getByRole("menuitem", { name: "Add to queue" }).click();
		const toast = toastSaying(page, "to the queue");
		await expect(toast).toBeVisible();
		await more.nth(2).click();
		await page.getByRole("menuitem", { name: "Play 30-second preview" }).click();
		const preview = page.getByRole("complementary", { name: /^Preview: / });
		await expect(preview).toBeVisible();
		const edge = (await box(panel(page))).x;
		for (const { x, width } of [await box(toast), await box(preview)]) expect(x + width).toBeLessThanOrEqual(edge);
	});

	test("a song queued on another device doesn't change which song a tap plays", async ({ page }) => {
		const log = await mockSpotify(page);
		const order = await playPlaylist(page);
		await queueButton(page).click();
		await expect(panel(page).getByRole("table", { name: "Up next" })).toBeVisible();
		// A list asked for within the last second is taken as Spotify's: the song goes in after that.
		let asked = -1;
		const askedAgain = () => asked !== (asked = log.requests.filter((r) => r.path === "/me/player/queue").length);
		await expect.poll(askedAgain, { intervals: [1_200] }).toBe(false);
		expect(await queueElsewhere(page, "spotify:track:track77")).toBe(204);
		await playRow(page, "Up next", 2);
		await expect.poll(() => skips(log)).toBe(4);
		await expect.poll(() => titles(page, "Up next").then((t) => t[0])).toBe(order[4]);
		await expect(panel(page).getByRole("table", { name: "Now playing" })).toContainText(order[3]);
	});

	test("a song from it plays even while the music is paused", async ({ page }) => {
		const log = await mockSpotify(page);
		await page.goto("/");
		await queueButton(page).click();
		const next = (await titles(page, "Up next"))[0] ?? "";
		await expect(playerBar(page).getByRole("button", { name: "Play", exact: true })).toBeVisible();
		await playRow(page, "Up next", 0);
		await expect.poll(() => log.playBodies.length).toBe(1);
		expect(listPlays(log)).toBe(0);
		await expect(panel(page).getByRole("table", { name: "Now playing" })).toContainText(next);
		await expect(playerBar(page).getByRole("button", { name: "Pause", exact: true })).toBeVisible();
	});

	test("a song added shows once Spotify's queue has it, and the list doesn't blink as songs change", async ({ page }) => {
		await mockSpotify(page, { queueLag: 2 });
		const order = await playPlaylist(page);
		await queueButton(page).click();
		const list = panel(page).getByRole("table", { name: "Up next" });
		await list.getByRole("button", { name: `More options for ${order[5]}`, exact: true }).click();
		await page.getByRole("menuitem", { name: "Add to queue" }).click();
		await expect.poll(() => titles(page, "Up next").then((t) => t.slice(0, 2)), { timeout: 8_000 }).toEqual([order[5], order[1]]);
		await delayAnswers(page, apiPath("/me/player/queue"), 1_500);
		await playerBar(page).getByRole("button", { name: "Next", exact: true }).click();
		await expect(panel(page).getByRole("table", { name: "Now playing" })).toContainText(order[5]);
		expect(await titles(page, "Up next").then((t) => t.slice(0, 2))).toEqual(order.slice(1, 3));
	});

	test("ends with the playlist's last song when Spotify's answer starts the list over", async ({ page }) => {
		await mockSpotify(page, { padsQueue: true });
		const order = await playPlaylist(page);
		await playRow(page, "Tracks in Playlist 1", order.length - 3);
		await queueButton(page).click();
		await expect.poll(() => titles(page, "Up next")).toEqual(order.slice(-2));
	});

	test("in its window, a song that can't play says why there, not behind it", async ({ page }) => {
		await mockSpotify(page, { premium: false, settings: { queueView: "window" } });
		await page.goto("/");
		await queueButton(page).click();
		const dialog = queueWindow(page);
		await playRow(page, "Up next", 1);
		await expect(dialog.getByRole("alert")).toContainText("Playback control needs Spotify Premium");
	});

	test("saves what's in it as a private playlist, starting with the song playing", async ({ page }) => {
		const log = await mockSpotify(page);
		await playPlaylist(page);
		await queueButton(page).click();
		await panel(page).getByRole("button", { name: /^Save to Spotify/ }).click();
		await expect(page.getByText(/^Saved “Queue, .+” to your Spotify$/)).toBeVisible();
		expect(log.created).toHaveLength(1);
		expect(log.created[0]).toMatchObject({ public: false, description: "Saved from the queue with Statsify." });
		expect(log.created[0].uris).toHaveLength(21);
	});

	test("a whole album goes in from its menu, in order", async ({ page }) => {
		await enterDemo(page, "/");
		await playerBar(page).locator('a[href^="/album/"]').filter({ visible: true }).first().click();
		const songs = page.getByRole("main").getByRole("table", { name: /^Tracks on / });
		await expect(songs.getByRole("row").first()).toBeVisible();
		const album = await titles(page, /^Tracks on /);
		await page.getByRole("main").getByRole("button", { name: /^More options for / }).first().click();
		await page.getByRole("menuitem", { name: "Add to queue" }).click();
		await expect(page.getByText(/^Added “.+” to the queue$/)).toBeVisible();
		await queueButton(page).click();
		await expect.poll(() => titles(page, "Up next").then((t) => t.slice(0, album.length))).toEqual(album);
	});

	test("each press of Next shows the song after at once, and only the last is looked up", async ({ page }) => {
		const log = await mockSpotify(page);
		// From a song that isn't on already: the queue then says which list it is from.
		const order = (await playPlaylist(page)).slice(3);
		await playRow(page, "Tracks in Playlist 1", 3);
		await queueButton(page).click();
		await expect.poll(async () => (await titles(page, "Up next"))[0]).toBe(order[1]);
		const hearts = () => log.requests.filter((r) => r.path.startsWith("/me/library/contains")).length;
		const before = hearts();
		const answer = await holdAnswers(page, apiPath("/me/player/next"));
		const next = playerBar(page).getByRole("button", { name: "Next", exact: true });
		for (const song of order.slice(1, 4)) {
			await next.click();
			await expect(inPlayer(page, song)).toBeVisible();
		}
		await expect(next).not.toHaveAttribute("aria-busy");
		answer();
		await expect.poll(() => skips(log)).toBe(3);
		await expect.poll(async () => (await titles(page, "Up next"))[0]).toBe(order[4]);
		await expect(inPlayer(page, order[3])).toBeVisible();
		await expect.poll(() => hearts()).toBe(before + 1);
	});

	test("a button that brings part of the page beside it into view moves that page, not the whole app", async ({ page }) => {
		await seedDemo(page, { queueOpen: true });
		await page.goto("/import");
		await expect(panel(page).getByRole("table", { name: "Up next" })).toBeVisible();
		const player = playerBar(page);
		const before = (await box(player)).y;
		await page.getByRole("button", { name: "Don't have it yet? How to get it" }).click();
		await expect(page.getByRole("heading", { name: "How to get your data" })).toBeInViewport();
		expect((await box(player)).y).toBe(before);
	});

	test("pages fit beside it, down to the narrowest window that has room for it", async ({ page }) => {
		await seedDemo(page);
		await page.setViewportSize({ width: 1280, height: 720 });
		await page.goto("/");
		await queueButton(page).click();
		for (const path of ["/", "/top/genres", "/streams", "/recent", "/insights", "/library", "/releases", "/search", "/now-playing", "/lyrics", "/import", "/settings"]) {
			await page.goto(path);
			await expect(panel(page).getByRole("table", { name: "Up next" })).toBeVisible();
			await expect(page.getByRole("main").getByRole("heading").first()).toBeAttached();
			expect(await sidewaysScroll(page), path).toBeLessThanOrEqual(0);
		}
		// Without the queue, charts sit side by side at this width.
		await page.goto("/insights");
		const chart = page.getByRole("region", { name: "By day of week" });
		await expect(chart).toBeVisible();
		const main = await box(page.getByRole("main"));
		expect((await box(chart)).width).toBeGreaterThan(main.width * 0.8);
	});
});

test("[all sizes] Now playing leads to the queue", async ({ page }, info) => {
	await enterDemo(page, "/now-playing");
	const phone = info.project.name === "phone";
	const from = phone ? page.getByRole("main") : playerBar(page);
	await from.getByRole("button", { name: "Queue", exact: true }).click();
	const queue = info.project.name === "desktop" ? page.getByRole("complementary", { name: "Queue", exact: true }) : queueWindow(page);
	await expect(queue.getByRole("table", { name: "Up next" })).toBeVisible();
	// Beside the page, Up next isn't there twice.
	await expect(page.getByRole("table", { name: "Up next", includeHidden: true })).toHaveCount(info.project.name === "desktop" ? 1 : 2);
});
