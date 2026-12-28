import { expect, test, type Page } from "@playwright/test";
import { box, enterDemo, keptLists, noSeriousA11y, seedDemo, trackErrors } from "./helpers";
import { mockSpotify, type MockLog } from "./mock-spotify";

/**
 * The music pages and the player as people see them: song lists that give titles the room on a
 * phone, loading states shaped like what arrives, the Now Playing song in view on a laptop,
 * headers that read evenly, and controls that look the way they behave.
 */

/** The box of the first element matching `selector` inside the main pane, or null. */
const boxOf = (page: Page, selector: string) =>
	page.evaluate((s) => {
		const el = document.querySelector(s);
		if (!el) return null;
		const r = el.getBoundingClientRect();
		return { x: r.x, y: r.y, width: r.width, height: r.height };
	}, selector);

test("a song list as wide as a phone gives the title the room the length took", async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 568 });
	await enterDemo(page, "/library?tab=liked");
	const row = page.getByRole("table", { name: "Liked songs" }).getByRole("row").first();
	await expect(row).toBeVisible();
	// The title cell (artwork, title and artists) has the length's room too: beside a length it
	// would have 64 px on a 320 px screen. Measured once the rows have settled: the list's rows
	// are drawn again as the rest of Liked Songs arrives.
	await expect
		.poll(async () => (await row.getByRole("cell").nth(1).boundingBox())?.width ?? 0)
		.toBeGreaterThanOrEqual(160);
	await expect(row.getByText(/^\d+:\d\d$/)).toBeHidden();

	// Wider, the length is back.
	await page.setViewportSize({ width: 1366, height: 768 });
	await expect(row.getByText(/^\d+:\d\d$/)).toBeVisible();
});

test("Up next on a phone gives the titles the room of the card's sides, its songs in line with its title", async ({
	page,
}) => {
	await page.setViewportSize({ width: 320, height: 568 });
	await enterDemo(page, "/now-playing");
	const card = page.getByRole("region", { name: "Up next" });
	const row = card.getByRole("table", { name: "Up next" }).getByRole("row").first();
	await expect(row).toBeVisible();
	// In the card's padding as well, the title cell has more than the 120 px that cut most titles
	// to six letters, and the songs start where the card's title does.
	const cell = await row.getByRole("cell").first().boundingBox();
	const title = await row.getByRole("cell").nth(1).boundingBox();
	const heading = await card.getByRole("heading", { name: "Up next" }).boundingBox();
	expect(title!.width).toBeGreaterThanOrEqual(135);
	expect(Math.abs(cell!.x - heading!.x)).toBeLessThanOrEqual(1);
});

test("a page still loading says what's coming in its heading, which focus lands on", async ({ page }) => {
	await mockSpotify(page, { latency: 2_500 });
	for (const [path, loading, name] of [
		["/playlist/playlist0", "Loading playlist", "Playlist 1"],
		["/album/album0", "Loading album", "Album 1"],
		["/artist/artist0", "Loading artist", "Artist 1"],
	]) {
		await page.goto(path);
		await expect(page.getByRole("heading", { level: 1, name: loading })).toBeVisible();
		await expect(page.getByRole("heading", { level: 1, name })).toBeVisible({ timeout: 15_000 });
	}
});

test("songs and covers arrive where their loading shapes were", async ({ page }) => {
	await mockSpotify(page, { latency: 1_500 });
	// A playlist's songs: the same row height, and the artwork where the grey square was.
	await page.goto("/playlist/playlist0");
	const loadingRows = page.getByRole("status", { name: "Loading songs" });
	await expect(loadingRows).toBeVisible();
	const shape = await loadingRows.evaluate((el) => {
		const row = el.firstElementChild!.getBoundingClientRect();
		const art = el.firstElementChild!.children[1].firstElementChild!.getBoundingClientRect();
		return { height: row.height, artX: art.x, artWidth: art.width };
	});
	const row = page.getByRole("table").getByRole("row").first();
	await expect(row).toBeVisible({ timeout: 15_000 });
	const loaded = await row.evaluate((el) => {
		const art = el.querySelector("img, [role=img], div[aria-hidden]")!.getBoundingClientRect();
		return { height: el.getBoundingClientRect().height, artX: art.x, artWidth: art.width };
	});
	expect(loaded.height).toBe(shape.height);
	expect(Math.abs(loaded.artX - shape.artX)).toBeLessThanOrEqual(1);
	expect(loaded.artWidth).toBe(shape.artWidth);

	// The library's cards: the same grid, so each card is as wide as its loading shape.
	await page.goto("/library");
	await expect(page.locator("#main").getByRole("status", { name: "Loading" })).toBeVisible();
	const loadingCard = await boxOf(page, '#main [role="status"][aria-label="Loading"] .grid > *');
	await expect(page.getByRole("link", { name: "Playlist 1" })).toBeVisible({ timeout: 15_000 });
	const card = await page.getByRole("link", { name: "Playlist 1" }).evaluate((el) => {
		const r = el.closest(".group")!.getBoundingClientRect();
		return { x: r.x, width: r.width };
	});
	expect(Math.abs(card.width - loadingCard!.width)).toBeLessThanOrEqual(1);
	expect(Math.abs(card.x - loadingCard!.x)).toBeLessThanOrEqual(1);
});

test("Now Playing shows the song's name and heart without scrolling on a laptop screen", async ({ page }) => {
	await seedDemo(page, { motion: "reduced" });
	await page.goto("/now-playing");
	const main = page.locator("#main");
	const heading = page.getByRole("heading", { level: 1 });
	const heart = main.getByRole("button", { name: "Like" });
	await expect(heart).toBeVisible();
	const pane = (await main.boundingBox())!;
	const heartBox = (await heart.boundingBox())!;
	expect(heartBox.y + heartBox.height).toBeLessThanOrEqual(pane.y + pane.height);

	// A short window still shows the name the focus lands on.
	await page.setViewportSize({ width: 1280, height: 600 });
	const shortPane = (await main.boundingBox())!;
	const headingBox = (await heading.boundingBox())!;
	expect(headingBox.y + headingBox.height).toBeLessThanOrEqual(shortPane.y + shortPane.height);
	// A tall one keeps the cover at its full size.
	await page.setViewportSize({ width: 1920, height: 1080 });
	await expect.poll(async () => (await main.getByRole("img", { name: /cover$/ }).boundingBox())?.width).toBe(448);
});

test.describe("Now Playing with no song to show", () => {
	test("nothing playing: the page's heading names it, and focus lands on it", async ({ page }) => {
		await mockSpotify(page, { empty: true });
		await page.goto("/");
		await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Now playing" }).click();
		await expect(page.getByText("Nothing is playing")).toBeVisible();
		await expect(page.getByRole("heading", { level: 1 })).toHaveText("Now playing");
		await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
	});

	test("a player Spotify won't show says so, with Try again, rather than that nothing plays", async ({ page }) => {
		await mockSpotify(page);
		let refused = true;
		await page.route(
			(url) => url.hostname === "api.spotify.com" && url.pathname === "/v1/me/player",
			(route) =>
				refused
					? route.fulfill({
							status: 403,
							headers: { "access-control-allow-origin": "*" },
							json: { error: { status: 403, message: "Forbidden" } },
						})
					: route.fallback(),
		);
		await page.goto("/now-playing");
		const heading = page.getByRole("heading", { level: 1 });
		await expect(page.getByRole("alert").filter({ has: heading })).toBeVisible();
		await expect(page.getByText("Nothing is playing")).toHaveCount(0);
		refused = false;
		await page.getByRole("button", { name: "Try again" }).click();
		await expect(page.getByRole("heading", { level: 1, name: "Track 1" })).toBeVisible();
	});
});

test("on a phone a section's button goes under its title instead of squeezing it", async ({ page }) => {
	await page.setViewportSize({ width: 375, height: 667 });
	await enterDemo(page, "/search?q=the");
	const title = page.getByRole("heading", { name: "In your library" });
	const action = page.getByRole("button", { name: "Include liked songs" });
	await expect(action).toBeVisible();
	const [t, a] = [(await title.boundingBox())!, (await action.boundingBox())!];
	// One line of heading, with the button on a line of its own below, not in a column beside it.
	expect(t.height).toBeLessThanOrEqual(36);
	expect(a.y).toBeGreaterThanOrEqual(t.y + t.height);
	expect(Math.abs(a.x - t.x)).toBeLessThanOrEqual(1);

	// A short title with no description keeps its "See all" beside it.
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto("/");
	await expect(page.getByRole("list", { name: "Top artists this month" })).toBeVisible();
	const shelfTitle = page.getByRole("heading", { name: "Top artists this month" });
	// Both measured at once: the page above is still settling as the Overview loads.
	const beside = await shelfTitle.evaluate((h) => {
		const link = Array.from(h.closest("section")!.querySelectorAll("a")).find(
			(a) => a.textContent?.trim() === "See all",
		)!;
		const [t, a] = [h.getBoundingClientRect(), link.getBoundingClientRect()];
		return { sameRow: a.top < t.bottom, after: a.left > t.right };
	});
	expect(beside).toEqual({ sameRow: true, after: true });
});

test("a sideways row of cards starts at the page's edge and stays put as it loads", async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await enterDemo(page, "/");
	const shelf = page.getByRole("list", { name: "Top artists this month" });
	const heading = page.getByRole("heading", { name: "Top artists this month" });
	await shelf.scrollIntoViewIfNeeded();
	await expect(shelf.getByRole("link").first()).toBeVisible();
	await page.waitForTimeout(500);
	// The first card lines up with the heading above it, as the page's gutter has it.
	const [first, title] = [(await shelf.getByRole("listitem").first().boundingBox())!, (await heading.boundingBox())!];
	expect(Math.abs(first.x - title.x)).toBeLessThanOrEqual(12);
	expect(await shelf.evaluate((el) => el.scrollLeft)).toBe(0);
});

test("a slider with nothing to control looks disabled, like the buttons beside it", async ({ page }) => {
	await mockSpotify(page, { empty: true });
	await page.goto("/");
	const player = page.getByRole("region", { name: "Player" });
	const volume = player.getByRole("slider", { name: "Volume" });
	await expect(volume).toBeDisabled();
	await expect(volume).toHaveCSS("opacity", "0.4");
	await expect(player.getByRole("button", { name: "Mute" })).toBeDisabled();
});

test("an album's artists read as a list, without a gap before each comma", async ({ page }) => {
	await mockSpotify(page);
	const artists = [
		{ id: "artist1", name: "Artist One", uri: "spotify:artist:artist1", type: "artist" },
		{ id: "artist2", name: "Artist Two", uri: "spotify:artist:artist2", type: "artist" },
	];
	await page.route("https://api.spotify.com/v1/albums/duets*", (route) =>
		route.fulfill({
			status: 200,
			contentType: "application/json",
			headers: { "access-control-allow-origin": "*" },
			body: JSON.stringify({
				id: "duets",
				type: "album",
				album_type: "album",
				name: "Duets",
				uri: "spotify:album:duets",
				release_date: "1999-05-01",
				release_date_precision: "day",
				label: "Duet Records",
				images: [],
				artists,
				total_tracks: 1,
				tracks: {
					items: [
						{
							id: "song1",
							type: "track",
							name: "Song",
							uri: "spotify:track:song1",
							duration_ms: 200_000,
							explicit: false,
							track_number: 1,
							is_local: false,
							artists,
							external_urls: { spotify: "https://open.spotify.com/track/song1" },
						},
					],
					total: 1,
				},
			}),
		}),
	);
	await page.goto("/album/duets");
	const header = page.locator("#main header");
	const [one, two] = [
		(await header.getByRole("link", { name: "Artist One" }).boundingBox())!,
		(await header.getByRole("link", { name: "Artist Two" }).boundingBox())!,
	];
	// Just ", " between the names (about 7 px), not a flex gap on top of it.
	expect(two.x - (one.x + one.width)).toBeLessThan(12);
	await expect(header.getByText("Duet Records")).toBeVisible();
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

test("a song that is in the playlist twice plays from the row chosen, and the playlist goes on from there", async ({ page }) => {
	const log = await mockSpotify(page, { playlistSizes: [30] });
	log.editPlaylist("playlist0", (ids) => {
		ids[8] = ids[2];
	});
	await page.goto("/playlist/playlist0");
	const rows = page.getByRole("table", { name: "Tracks in Playlist 1" }).getByRole("row");
	await expect(rows).toHaveCount(30);
	const nameOf = async (row: number) => (await rows.nth(row).getByText(/^Track \d+$/).innerText()).trim();
	const [twice, next] = [await nameOf(8), await nameOf(9)];
	expect(await nameOf(2)).toBe(twice);
	await rows.nth(8).hover();
	await rows.nth(8).getByRole("button", { name: `Play ${twice}` }).click();
	const player = page.getByRole("region", { name: "Player" });
	await expect(player).toContainText(twice);
	await player.getByRole("button", { name: "Next", exact: true }).click();
	await expect(player).toContainText(next);
	expect(log.playBodies.at(-1)).toEqual({ context_uri: "spotify:playlist:playlist0", offset: { position: 8 } });
});

test("a card's play button shows wherever it can be pressed: on touch always, else under the pointer [all sizes]", async ({ page }, info) => {
	await seedDemo(page);
	await page.goto("/library");
	const play = page.getByRole("main").getByRole("button", { name: "Play Focus Flow" });
	const seen = () => play.evaluate((el) => getComputedStyle(el).opacity);
	await expect(play).toBeAttached();
	if (info.project.name === "desktop") {
		expect(await seen()).toBe("0");
		await play.hover();
	}
	await expect.poll(seen).toBe("1");
});

test("an artist's most played songs and albums show their covers, open and play [all sizes]", async ({ page }) => {
	const errors = trackErrors(page);
	await enterDemo(page, "/top/artists");
	await page.getByRole("main").getByRole("link", { name: "The Static Atlas" }).first().click();
	const songs = page.getByRole("list", { name: "Your most played songs" });
	const albums = page.getByRole("list", { name: "Most played albums" });
	for (const list of [songs, albums]) {
		await list.scrollIntoViewIfNeeded();
		const rows = await list.getByRole("listitem").count();
		expect(rows).toBeGreaterThan(0);
		await expect.poll(() => list.locator("img").evaluateAll((all) => all.filter((img) => (img as HTMLImageElement).naturalWidth > 0).length)).toBe(rows);
	}
	await noSeriousA11y(page, "an artist's page");
	// The row opens your stats, the button on its cover plays.
	const second = songs.getByRole("listitem").nth(1);
	const name = await second.getByRole("button").last().innerText();
	const { width, height } = await box(second);
	await second.click({ position: { x: width - 16, y: height / 2 } });
	await expect(page.getByRole("dialog").getByRole("heading", { name })).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(page.getByRole("dialog")).toHaveCount(0);
	await second.hover();
	await second.getByRole("button", { name: `Play ${name}` }).click();
	await expect(page.getByRole("region", { name: "Player" })).toContainText(name);
	await expect(second.getByRole("button", { name: `Pause ${name}` })).toBeAttached();
	expect(errors).toEqual([]);
});

test("an artist's chart is as tall as the chart, whatever is beside or below it", async ({ page }) => {
	await enterDemo(page, "/top/artists");
	await page.getByRole("main").getByRole("link", { name: "The Static Atlas" }).first().click();
	const you = page.getByRole("region", { name: "You and The Static Atlas" });
	const card = (name: string) => box(you.getByRole("region", { name }));
	await expect(you.getByRole("region", { name: "Listening over time" })).toBeVisible();
	const [chart, songs] = [await card("Listening over time"), await card("Your most played songs")];
	expect(songs.x).toBeGreaterThan(chart.x + chart.width);
	expect(songs.height).toBeGreaterThan(chart.height + 100);
	// The albums take the room under it.
	const albums = await card("Your most played album");
	expect(albums.x).toBe(chart.x);
	expect(albums.y - (chart.y + chart.height)).toBeLessThanOrEqual(24);

	// Narrower (or with something docked beside the page), one under the other, songs in two columns.
	await page.setViewportSize({ width: 1100, height: 768 });
	await expect.poll(async () => (await card("Your most played songs")).x).toBe((await card("Listening over time")).x);
	const rows = you.getByRole("list", { name: "Your most played songs" }).getByRole("listitem");
	expect((await box(rows.last())).x).toBeGreaterThan((await box(rows.first())).x);
});

test("an artist's page has the songs you've liked, and one search for those of an artist you hardly know", async ({ page }) => {
	const errors = trackErrors(page);
	const log = await mockSpotify(page);
	const searches = () => log.requests.filter((r) => r.path.startsWith("/search")).length;
	await page.goto("/artist/artist1");
	const songs = page.getByRole("region", { name: "Songs", exact: true });
	await expect(songs.getByRole("row").first()).toBeVisible();
	// The name alone finds Artist 20 to 29 too.
	for (const row of await songs.getByRole("row").all()) await expect(row.getByRole("link", { name: "Artist 2", exact: true })).toBeVisible();
	expect(searches()).toBe(1);
	await expect(page.getByRole("region", { name: "Songs you've liked" })).toHaveCount(0);

	// Once Liked Songs have loaded, the copy kept on this device says which are the artist's, after a restart too.
	await page.goto("/library?tab=liked");
	await expect(page.getByRole("table", { name: "Liked songs" }).getByRole("row").first()).toBeVisible();
	await expect.poll(() => keptLists(page)).toContain("me:liked");
	log.requests.length = 0;
	await page.goto("/artist/artist1");
	const liked = page.getByRole("region", { name: "Songs you've liked" });
	await expect(liked.getByRole("row")).toHaveCount(3);
	await expect(liked.getByRole("row").nth(2)).toContainText("Track 82");
	expect(log.requests.filter((r) => r.path.startsWith("/me/tracks"))).toEqual([]);
	expect(errors).toEqual([]);
});

test("on small cards the play button and the menu keep apart, and leave the cover to open the playlist [all sizes]", async ({
	page,
}, info) => {
	// The narrowest phones that show three across have the smallest covers.
	if (info.project.name === "phone") await page.setViewportSize({ width: 375, height: 667 });
	await seedDemo(page);
	await page.goto("/library");
	await page.getByRole("button", { name: "View options" }).click();
	await page.getByRole("menuitemradio", { name: "Small" }).click();
	await page.keyboard.press("Escape");
	const card = page.locator(".card-interactive").filter({ has: page.getByRole("link", { name: "Focus Flow", exact: true }) });
	const [cover, menu, play] = await Promise.all(
		[
			card.locator("img").first(),
			card.getByRole("button", { name: "More for Focus Flow" }),
			card.getByRole("button", { name: "Play Focus Flow" }),
		].map(async (part) => (await part.boundingBox())!),
	);
	expect(play.y - (menu.y + menu.height)).toBeGreaterThanOrEqual(8);
	expect(play.width).toBeLessThanOrEqual(cover.width * 0.4);
	expect(play.width).toBeGreaterThanOrEqual(24);
});

test("a name that is one very long word never pushes past the screen", async ({ page }) => {
	// The fifth playlist and the fifth song in the queue are named with 400 letters and no space.
	await mockSpotify(page, { hostile: true, playlistSizes: [25, 3, 3, 3, 3] });
	await page.goto("/search?q=Playlist");
	await expect(page.getByRole("link", { name: /^A{400} Playlist$/ }).first()).toBeVisible();
	const overflow = await page.evaluate(() => {
		const main = document.getElementById("main")!;
		return main.scrollWidth - main.clientWidth;
	});
	expect(overflow).toBeLessThanOrEqual(1);

	const player = page.getByRole("region", { name: "Player" });
	for (let i = 0; i < 4; i++) await player.getByRole("button", { name: "Next", exact: true }).click();
	await expect(player.getByRole("link", { name: /^A{400} Track/ })).toBeVisible();
	await page.locator("body").press("f");
	const title = page.getByRole("dialog").getByRole("heading", { level: 2, name: /^A{400} Track/ });
	await expect(title).toBeVisible();
	const box = (await title.boundingBox())!;
	expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
});

test("a song with a long name keeps the full-screen player's controls on a laptop screen", async ({ page }) => {
	await mockSpotify(page);
	const name = "Symphony No. 9 in D Minor, Op. 125 “Choral”: IV. Presto – Allegro assai – Alla marcia – Andante maestoso – Allegro energico";
	const artist = { id: "a", name: "Berliner Philharmoniker", uri: "spotify:artist:a" };
	await page.route(/\/v1\/me\/player\?/, (route) =>
		route.fulfill({
			status: 200,
			contentType: "application/json",
			headers: { "access-control-allow-origin": "*" },
			body: JSON.stringify({
				device: { id: "d1", name: "Test PC", type: "Computer", is_active: true, is_restricted: false, volume_percent: 50, supports_volume: true },
				is_playing: false,
				progress_ms: 30_000,
				shuffle_state: false,
				repeat_state: "off",
				context: null,
				item: { id: "s9", type: "track", name, uri: "spotify:track:s9", duration_ms: 900_000, artists: [artist], album: { id: "al", name: "Symphonies", images: [], artists: [artist] } },
			}),
		}),
	);
	await page.goto("/now-playing");
	await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
	await page.keyboard.press("f");
	const player = page.getByRole("dialog", { name: /^Full-screen/ });
	for (const view of ["cover", "both"]) {
		await page.keyboard.press(view[0]);
		await expect(player).toHaveAttribute("data-view", view);
		await expect(player.getByRole("heading", { level: 2, name })).toBeVisible();
		await expect(player.getByRole("button", { name: "Play", exact: true })).toBeInViewport({ ratio: 1 });
		await expect(player.getByRole("slider", { name: "Seek" })).toBeInViewport({ ratio: 1 });
	}
});

test("on a phone the Overview's Now Playing card centres the song under its centred cover", async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await enterDemo(page, "/");
	const cover = page.locator("#main").getByRole("link", { name: "Open now playing" });
	await expect(cover).toBeVisible();
	const centres = await cover.evaluate((link) => {
		const card = link.parentElement!;
		const c = link.getBoundingClientRect();
		// The song's name and its heart, as one line.
		const name = card.querySelector("h2")!.getBoundingClientRect();
		const heart = card.querySelector("h2")!.nextElementSibling!.getBoundingClientRect();
		return { cover: c.x + c.width / 2, line: (name.left + heart.right) / 2 };
	});
	expect(Math.abs(centres.line - centres.cover)).toBeLessThanOrEqual(4);
});

test("the playing song's number takes the accent colour, as its title does", async ({ page }) => {
	// The fake player has the playlist's first song loaded (paused), so it shows its number.
	await mockSpotify(page);
	await page.goto("/playlist/playlist0");
	const rows = page.getByRole("table").getByRole("row");
	await expect(rows.first()).toBeVisible();
	const colours = (row: number) =>
		rows.nth(row).evaluate((el) => {
			const [numberCell, titleCell] = el.querySelectorAll('[role="cell"]');
			return {
				number: getComputedStyle(numberCell.querySelector("span")!).color,
				title: getComputedStyle(titleCell.querySelector("p")!).color,
			};
		});
	const playing = await colours(0);
	const other = await colours(1);
	expect(playing.number).toBe(playing.title);
	expect(playing.number).not.toBe(other.number);
});

test("covers keep the rounding they're given, and the sheen over them follows it", async ({ page }) => {
	await seedDemo(page, { motion: "reduced" });
	const radius = (el: Element) => parseFloat(getComputedStyle(el).borderTopLeftRadius);

	// Now Playing: a 2xl cover in a 2xl leaning frame, the sheen on top rounded the same.
	await page.goto("/now-playing");
	const cover = page.locator("#main").getByRole("img", { name: /cover$/ });
	await expect(cover).toBeVisible();
	const now = await cover.evaluate((img) => {
		const r = (el: Element) => parseFloat(getComputedStyle(el).borderTopLeftRadius);
		return { cover: r(img), sheen: r(img.parentElement!.querySelector("span[aria-hidden]")!) };
	});
	expect(now.cover).toBe(16);
	expect(now.sheen).toBe(now.cover);

	// The Lyrics header's small cover: rounded-lg, not the default for its size.
	await page.goto("/lyrics");
	const art = page.locator("#main header img").first();
	await expect(art).toBeVisible();
	expect(await art.evaluate(radius)).toBe(8);

	// Search's playlist chips: round pictures in round chips.
	await page.goto("/search?q=drive");
	const chip = page.getByRole("region", { name: "In your library" }).getByRole("link", { name: "Late Night Drive" });
	await expect(chip).toBeVisible();
	const round = await chip.evaluate((link) => {
		const img = link.querySelector("img")!;
		return {
			radius: parseFloat(getComputedStyle(img).borderTopLeftRadius),
			half: img.getBoundingClientRect().width / 2,
		};
	});
	expect(round.radius).toBeGreaterThanOrEqual(round.half);
});

test("the player bar's volume slider is its own width, not the rest of the row", async ({ page }) => {
	await enterDemo(page, "/");
	const volume = page.getByRole("region", { name: "Player" }).getByRole("slider", { name: "Volume" });
	await expect(volume).toBeVisible();
	expect((await volume.boundingBox())!.width).toBe(96);
});

test("the player bar's song name is a 24 px target, clear of the artist under it (WCAG 2.5.8)", async ({ page }) => {
	await enterDemo(page, "/");
	const player = page.getByRole("region", { name: "Player" });
	const name = player.getByRole("link", { name: "Cherry Cola" });
	const artist = player.getByRole("link", { name: "The Static Atlas" });
	await expect(artist).toBeVisible();
	const [n, a] = [(await name.boundingBox())!, (await artist.boundingBox())!];
	expect(n.height).toBeGreaterThanOrEqual(24);
	expect(n.width).toBeGreaterThanOrEqual(24);
	// The artist link is smaller than 24 px: a 24 px circle on its centre must not reach the name.
	expect(a.y + a.height / 2 - 12).toBeGreaterThanOrEqual(n.y + n.height);
});

test.describe("Previous", () => {
	const previous = (page: Page) =>
		page.getByRole("region", { name: "Player" }).getByRole("button", { name: "Previous", exact: true });
	const skipsBack = (log: Awaited<ReturnType<typeof mockSpotify>>) =>
		log.requests.filter((r) => r.method === "POST" && r.path.startsWith("/me/player/previous")).length;
	const seeksToStart = (log: Awaited<ReturnType<typeof mockSpotify>>) =>
		log.requests.filter((r) => r.method === "PUT" && r.path.startsWith("/me/player/seek?position_ms=0")).length;

	test("starts the first song of a playlist again instead of failing, a second in or thirty", async ({ page }) => {
		const log = await mockSpotify(page);
		await page.goto("/");
		await expect(page.getByRole("region", { name: "Player" }).getByText("0:30", { exact: true })).toBeVisible();
		// 30 s in: back to the start, as Spotify's apps do, without asking Spotify for a song before.
		await previous(page).click();
		await expect.poll(() => log.position()).toBe(0);
		expect(skipsBack(log)).toBe(0);
		// At the start of the first song: Spotify says there's none before it, so it starts again.
		await previous(page).click();
		await expect.poll(() => seeksToStart(log)).toBe(2);
		expect(skipsBack(log)).toBe(0);
		await expect(
			page.getByRole("status").filter({ hasText: /isn't available|had a problem|didn't allow/i }),
		).toHaveCount(0);
		await expect(
			page.getByText(/Not available on this device|Spotify had a problem|Spotify didn't allow this/i),
		).toHaveCount(0);
	});

	test("starts the song again when Spotify refuses a skip back it didn't warn about", async ({ page }) => {
		const log = await mockSpotify(page, { allowsPreviousAtStart: true });
		await page.goto("/");
		await expect(page.getByRole("region", { name: "Player" }).getByText("0:30", { exact: true })).toBeVisible();
		await page.evaluate(() => fetch("https://api.spotify.com/v1/me/player/seek?position_ms=1000", { method: "PUT" }));
		await expect.poll(() => log.position()).toBe(1000);
		await page.reload();
		await expect(page.getByRole("region", { name: "Player" }).getByText("0:01", { exact: true })).toBeVisible();
		await previous(page).click();
		await expect.poll(() => skipsBack(log)).toBe(1);
		await expect.poll(() => log.position()).toBe(0);
		await expect(
			page.getByText(/Not available on this device|Spotify had a problem|Spotify didn't allow this/i),
		).toHaveCount(0);
	});

	test("goes back a song when pressed just after Next, before the player shows the next one", async ({ page }) => {
		const log = await mockSpotify(page, { clocked: true, latency: 300 });
		await page.goto("/");
		const player = page.getByRole("region", { name: "Player" });
		await player.getByRole("button", { name: "Play", exact: true }).click();
		// Half a minute into the first song, which stays on show until Spotify is asked again.
		await expect(player.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
		await player.getByRole("button", { name: "Next", exact: true }).click();
		await expect.poll(() => log.requests.filter((r) => r.path.startsWith("/me/player/next")).length).toBe(1);
		await previous(page).click();
		await expect.poll(() => skipsBack(log)).toBe(1);
		expect(seeksToStart(log)).toBe(0);
	});

	test("goes back a song from the start of the second one", async ({ page }) => {
		const log = await mockSpotify(page, { clocked: true });
		await page.goto("/");
		const player = page.getByRole("region", { name: "Player" });
		await player.getByRole("button", { name: "Next", exact: true }).click();
		await expect(player.getByText("0:00", { exact: true })).toBeVisible();
		await previous(page).click();
		await expect.poll(() => skipsBack(log)).toBe(1);
		expect(seeksToStart(log)).toBe(0);
		await expect(
			page.getByText(/Not available on this device|Spotify had a problem|Spotify didn't allow this/i),
		).toHaveCount(0);
	});
});

test.describe("Controls Spotify may refuse", () => {
	const player = (page: Page) => page.getByRole("region", { name: "Player" });
	const button = (page: Page, name: string) => player(page).getByRole("button", { name, exact: true });
	/** No error toast, now or a moment later (a retrying assertion would wait for one to time out). */
	const noErrorToast = async (page: Page) => {
		await page.waitForTimeout(300);
		expect(
			await page
				.getByText(
					/Not available on this device|Spotify had a problem|Spotify didn't allow this|Something went wrong/i,
				)
				.count(),
		).toBe(0);
	};
	const lastIndex = (log: MockLog, match: (r: MockLog["requests"][number]) => boolean) =>
		log.requests.findLastIndex(match);

	test("Pause on a song another device has just paused says nothing, and Play then plays", async ({ page }) => {
		const log = await mockSpotify(page);
		await page.goto("/");
		await button(page, "Play").click();
		await expect(button(page, "Pause")).toBeVisible();
		// Paused on a phone a moment before this window's press, between two of its polls.
		await page.route(
			"https://api.spotify.com/v1/me/player/pause**",
			async (route) => {
				log.setPlaying(false);
				await route.fallback();
			},
			{ times: 1 },
		);
		await button(page, "Pause").click();
		// Spotify refuses (it's paused already), and the player looks again.
		const pauses = () => lastIndex(log, (r) => r.path.startsWith("/me/player/pause"));
		await expect
			.poll(() => lastIndex(log, (r) => r.method === "GET" && r.path.startsWith("/me/player?")) > pauses())
			.toBe(true);
		await expect(button(page, "Play")).toBeVisible();
		await noErrorToast(page);
		await button(page, "Play").click();
		await expect(button(page, "Pause")).toBeVisible();
	});

	test("what Spotify disallows (an ad, a podcast) is greyed out, and its key sends nothing", async ({ page }) => {
		const log = await mockSpotify(page, { disallows: { skipping_next: true, seeking: true, toggling_shuffle: true } });
		await page.goto("/");
		await expect(button(page, "Next")).toBeDisabled();
		await expect(button(page, "Shuffle")).toBeDisabled();
		await expect(player(page).getByRole("slider", { name: "Seek" })).toBeDisabled();
		await expect(button(page, "Repeat")).toBeEnabled();
		await page.keyboard.press("Shift+ArrowRight");
		await page.keyboard.press("s");
		await button(page, "Repeat").click();
		await expect.poll(() => log.requests.some((r) => r.path.startsWith("/me/player/repeat"))).toBe(true);
		expect(log.requests.filter((r) => /^\/me\/player\/(next|shuffle)/.test(r.path))).toEqual([]);
		await noErrorToast(page);
	});

	test("Shuffle on a playlist plays it shuffled while a podcast that can't be shuffled plays", async ({ page }) => {
		const log = await mockSpotify(page, { disallows: { toggling_shuffle: true } });
		// Spotify refuses to shuffle the episode playing; the playlist, once it plays, can be.
		let podcast = true;
		await page.route(/\/v1\/me\/player\/(shuffle|play)\b/, (route) => {
			if (/\/player\/play\b/.test(route.request().url())) podcast = false;
			else if (podcast) {
				return route.fulfill({
					status: 403,
					contentType: "application/json",
					headers: { "access-control-allow-origin": "*" },
					body: JSON.stringify({ error: { status: 403, message: "Player command failed: Restriction violated" } }),
				});
			}
			return route.fallback();
		});
		await page.goto("/playlist/playlist1");
		await page.locator("#main").getByRole("button", { name: "Shuffle", exact: true }).click();
		await expect
			.poll(() => log.playBodies)
			.toEqual([expect.objectContaining({ context_uri: "spotify:playlist:playlist1" })]);
		const play = lastIndex(log, (r) => r.path.startsWith("/me/player/play"));
		await expect
			.poll(() => lastIndex(log, (r) => r.path.startsWith("/me/player/shuffle?state=true")))
			.toBeGreaterThan(play);
		await noErrorToast(page);
	});

	test("a control Spotify stops allowing keeps keyboard focus, and says why when pressed", async ({ page }) => {
		await page.clock.install();
		const log = await mockSpotify(page);
		// The last song of an album, which Spotify then says it can't skip from.
		let refused = false;
		const song = {
			type: "track",
			id: "track0",
			name: "Track 1",
			uri: "spotify:track:track0",
			duration_ms: 200_000,
			artists: [{ id: "artist0", name: "Artist 1", uri: "spotify:artist:artist0" }],
			album: { id: "album0", name: "Album 1", uri: "spotify:album:album0", images: [] },
		};
		await page.route(
			(url) => url.hostname === "api.spotify.com" && url.pathname === "/v1/me/player",
			(route) =>
				route.request().method() !== "GET"
					? route.fallback()
					: route.fulfill({
							headers: { "access-control-allow-origin": "*" },
							json: {
								device: { id: "d1", name: "Test PC", type: "Computer", is_active: true, is_restricted: false, volume_percent: 50, supports_volume: true },
								is_playing: false,
								progress_ms: 30_000,
								shuffle_state: false,
								repeat_state: "off",
								item: song,
								context: null,
								actions: { disallows: refused ? { skipping_next: true } : {} },
							},
						}),
		);
		await page.goto("/");
		await expect(player(page).getByText("Track 1", { exact: true }).filter({ visible: true })).toBeVisible();
		await button(page, "Next").focus();
		refused = true;
		await page.clock.runFor(5_000);
		await expect(button(page, "Next")).toBeDisabled();
		await expect(button(page, "Next")).toBeFocused();
		await page.keyboard.press("Enter");
		await expect(page.getByText("Spotify doesn't allow skipping right now")).toBeAttached();
		expect(log.requests.filter((r) => r.path.startsWith("/me/player/next"))).toEqual([]);
	});

	test("a podcast episode can't be shuffled or repeated, and leads to no album or artist page", async ({ page }) => {
		await mockSpotify(page, { episode: true });
		await page.goto("/");
		await expect(button(page, "Shuffle")).toBeDisabled();
		await expect(button(page, "Repeat")).toBeDisabled();
		await player(page).getByRole("link", { name: "Episode 1: Starting out" }).click();
		await expect(page.getByRole("heading", { level: 1, name: "Episode 1: Starting out" })).toBeVisible();
		await expect(page.locator("#main").getByText("The Test Show")).toBeVisible();
		await expect(page.getByRole("link", { name: /The Test Show/ })).toHaveCount(0);
	});

	test("the player bar's notice keeps its icon beside its first line on a 320 px phone", async ({ page }) => {
		await page.setViewportSize({ width: 320, height: 640 });
		await mockSpotify(page, { restricted: true });
		await page.goto("/settings");
		const notice = player(page).getByRole("status");
		const text = await notice.getByText(/doesn't let apps control/).boundingBox();
		const icon = await notice.locator("svg").first().boundingBox();
		expect(text!.height).toBeGreaterThan(30);
		expect(Math.abs(icon!.y + icon!.height / 2 - (text!.y + 10))).toBeLessThanOrEqual(3);
	});

	test("a device Spotify lets no app control says so, and another device can take over", async ({ page }) => {
		const log = await mockSpotify(page, {
			restricted: true,
			devices: [
				{ id: "d1", name: "Hotel TV", type: "TV", is_active: true },
				{ id: "d2", name: "Kitchen Speaker", type: "Speaker", is_active: false },
			],
		});
		await page.goto("/");
		await expect(player(page).getByRole("status")).toHaveText(/Spotify doesn't let apps control Hotel TV/);
		for (const name of ["Play", "Next", "Previous", "Shuffle", "Repeat"])
			await expect(button(page, name)).toBeDisabled();
		await page.keyboard.press("Space");
		await page.keyboard.press("Shift+ArrowRight");
		await player(page).getByRole("button", { name: "Choose a device" }).click();
		await page
			.getByRole("dialog", { name: "Connect to a device" })
			.getByRole("button", { name: /Kitchen Speaker/ })
			.click();
		await expect(button(page, "Play")).toBeEnabled();
		await expect(player(page).getByText(/doesn't let apps control/)).toHaveCount(0);
		const commands = log.requests.filter((r) => r.method !== "GET" && r.path.startsWith("/me/player"));
		expect(commands.map((r) => `${r.method} ${r.path}`)).toEqual(["PUT /me/player"]);
		await noErrorToast(page);
	});
});
