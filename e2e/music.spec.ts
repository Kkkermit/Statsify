import { expect, test } from "@playwright/test";
import {
	box,
	enterDemo,
	fullScreenPlayer,
	keptLists,
	noSeriousA11y,
	openPage,
	playerBar,
	playlistCard,
	seedDemo,
	seedLayout,
	sidewaysScroll,
	trackErrors,
} from "./helpers";
import { mockSpotify } from "./mock-spotify";
import { apiPath, json, webApiError } from "./respond";

/** Playlist, album, artist, Library, Search and Now Playing pages as laid out; the player is in player.spec.ts. */

test("a song list as wide as a phone gives the title the room the length took", async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 568 });
	await enterDemo(page, "/library?tab=liked");
	const row = page.getByRole("table", { name: "Liked songs" }).getByRole("row").first();
	await expect(row).toBeVisible();
	// Polled: the rows are drawn again as the rest of Liked Songs arrives.
	await expect
		.poll(async () => (await row.getByRole("cell").nth(1).boundingBox())?.width ?? 0)
		.toBeGreaterThanOrEqual(160);
	await expect(row.getByText(/^\d+:\d\d$/)).toBeHidden();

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
	const cell = await box(row.getByRole("cell").first());
	const title = await box(row.getByRole("cell").nth(1));
	const heading = await box(card.getByRole("heading", { name: "Up next" }));
	// Cover included: at 140 px most titles are cut to eight letters.
	expect(title.width).toBeGreaterThanOrEqual(160);
	expect(Math.abs(cell.x - heading.x)).toBeLessThanOrEqual(1);
	await page.getByRole("main").getByRole("button", { name: "Queue" }).click();
	const queued = page.getByRole("dialog", { name: "Queue" }).getByRole("table", { name: "Up next" }).getByRole("row").first();
	await expect(queued).toBeVisible();
	// Its scrollbar takes 11 px of the row here, and the window is a little smaller while it opens.
	await expect.poll(async () => (await box(queued.getByRole("cell").nth(1))).width).toBeGreaterThanOrEqual(149);
});

test("Now Playing shows the song's name and heart without scrolling on a laptop screen", async ({ page }) => {
	await seedDemo(page, { motion: "reduced" });
	await page.goto("/now-playing");
	const main = page.locator("#main");
	const heading = page.getByRole("heading", { level: 1 });
	const heart = main.getByRole("button", { name: "Like" });
	await expect(heart).toBeVisible();
	const pane = await box(main);
	const heartBox = await box(heart);
	expect(heartBox.y + heartBox.height).toBeLessThanOrEqual(pane.y + pane.height);

	await page.setViewportSize({ width: 1280, height: 600 });
	const shortPane = await box(main);
	const headingBox = await box(heading);
	expect(headingBox.y + headingBox.height).toBeLessThanOrEqual(shortPane.y + shortPane.height);
	// A tall window keeps the cover at its full size.
	await page.setViewportSize({ width: 1920, height: 1080 });
	await expect.poll(async () => (await main.getByRole("img", { name: /cover$/ }).boundingBox())?.width).toBe(448);
});

test.describe("Now Playing with no song to show", () => {
	test("nothing playing: the page's heading names it, and focus lands on it", async ({ page }) => {
		await mockSpotify(page, { empty: true });
		await page.goto("/");
		await openPage(page, "Now playing");
		await expect(page.getByText("Nothing is playing")).toBeVisible();
		await expect(page.getByRole("heading", { level: 1 })).toHaveText("Now playing");
		await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
	});

	test("an ad is called one wherever its song would show, until the music carries on [all sizes]", async ({ page }) => {
		await mockSpotify(page);
		let ad = true;
		await page.route(apiPath("/me/player"), async (route) => {
			if (!ad || route.request().method() !== "GET") return route.fallback();
			await json(route, { device: null, is_playing: true, progress_ms: 4_000, item: null, currently_playing_type: "ad", actions: { disallows: { skipping_next: true, skipping_prev: true, seeking: true } } });
		});
		await page.goto("/now-playing");
		const main = page.getByRole("main");
		await expect(main.getByRole("heading", { name: "An ad is playing" })).toBeVisible();
		await expect(main.getByRole("button", { name: "Play your top tracks" })).toHaveCount(0);
		await playerBar(page).getByRole("button", { name: "Lyrics" }).filter({ visible: true }).click();
		await expect(page).toHaveURL(/\/lyrics$/);
		await expect(main.getByRole("heading", { name: "An ad is playing" })).toBeVisible();
		await page.keyboard.press("q");
		// Beside the page where there's room, or else in a window.
		const beside = page.getByRole("complementary", { name: "Queue", exact: true });
		await expect(beside.or(page.getByRole("dialog", { name: "Queue" }))).toContainText("An ad is playing. Your music carries on after it.");
		await page.keyboard.press((await beside.isVisible()) ? "q" : "Escape");
		await page.keyboard.press("f");
		const player = fullScreenPlayer(page);
		await expect(player.getByRole("heading", { name: "An ad is playing" })).toBeVisible();
		ad = false;
		await expect(player.getByRole("heading", { name: "Track 1" })).toBeVisible({ timeout: 10_000 });
	});

	test("a player Spotify won't show says so, with Try again, rather than that nothing plays", async ({ page }) => {
		await mockSpotify(page);
		let refused = true;
		await page.route(
			apiPath("/me/player"),
			(route) => (refused ? webApiError(route, 403, "Forbidden") : route.fallback()),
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
	const [t, a] = [await box(title), await box(action)];
	// The heading keeps to one line, with the button below it.
	expect(t.height).toBeLessThanOrEqual(36);
	expect(a.y).toBeGreaterThanOrEqual(t.y + t.height);
	expect(Math.abs(a.x - t.x)).toBeLessThanOrEqual(1);

	// A short title with no description keeps its "See all" beside it.
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto("/");
	await expect(page.getByRole("list", { name: "Top artists this month" })).toBeVisible();
	const shelfTitle = page.getByRole("heading", { name: "Top artists this month" });
	// Measured at the same moment: the page above is still settling as the Overview loads.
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
	const [first, title] = [await box(shelf.getByRole("listitem").first()), await box(heading)];
	expect(Math.abs(first.x - title.x)).toBeLessThanOrEqual(12);
	expect(await shelf.evaluate((el) => el.scrollLeft)).toBe(0);
});

test("an album's artists read as a list, without a gap before each comma", async ({ page }) => {
	await mockSpotify(page);
	const artists = [
		{ id: "artist1", name: "Artist One", uri: "spotify:artist:artist1", type: "artist" },
		{ id: "artist2", name: "Artist Two", uri: "spotify:artist:artist2", type: "artist" },
	];
	await page.route("https://api.spotify.com/v1/albums/duets*", (route) =>
		json(route, {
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
	);
	await page.goto("/album/duets");
	const header = page.locator("#main header");
	const [one, two] = [
		await box(header.getByRole("link", { name: "Artist One" })),
		await box(header.getByRole("link", { name: "Artist Two" })),
	];
	// ", " is about 7 px wide.
	expect(two.x - (one.x + one.width)).toBeLessThan(12);
	await expect(header.getByText("Duet Records")).toBeVisible();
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

test.describe("by touch", () => {
	test.use({ hasTouch: true });

	for (const [density, height] of [["comfortable", 44], ["compact", 36]] as const) {
		test(`a song plays from its cover, which shows a play mark, and its title opens its stats: ${density}, 320 px`, async ({ page }) => {
			await page.setViewportSize({ width: 320, height: 640 });
			await seedDemo(page);
			await seedLayout(page, { songs: { density } });
			await page.goto("/top/tracks");
			const row = page.getByRole("table").getByRole("row").nth(3);
			const play = row.getByRole("button", { name: /^Play / });
			const cover = row.locator("img").first();
			await expect(cover).toBeVisible();
			await expect(play).toHaveCSS("opacity", "1");
			const [button, art, mark] = [await box(play), await box(cover), await box(play.locator("span"))];
			expect(art.height).toBe(height);
			// The mark is in the cover's corner, and all of the cover presses it.
			for (const [a, b] of [
				[button.x + button.width, art.x + art.width],
				[button.y, art.y],
				[button.height, art.height],
			])
				expect(Math.abs(a - b)).toBeLessThanOrEqual(1);
			expect(mark.x).toBeGreaterThan(art.x);
			expect(mark.x + mark.width).toBeLessThanOrEqual(art.x + art.width);
			const name = (await play.getAttribute("aria-label"))!.slice("Play ".length);
			// On the cover, away from the mark.
			await play.tap({ position: { x: button.width - art.width + 4, y: 4 } });
			await expect(playerBar(page)).toContainText(name);
			await row.getByRole("button", { name, exact: true }).tap();
			await expect(page.getByRole("dialog", { name })).toBeVisible();
			expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
		});
	}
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
	const second = songs.getByRole("listitem").nth(1);
	const name = await second.getByRole("button").last().innerText();
	const { width, height } = await box(second);
	await second.click({ position: { x: width - 16, y: height / 2 } });
	await expect(page.getByRole("dialog").getByRole("heading", { name })).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(page.getByRole("dialog")).toHaveCount(0);
	await second.hover();
	await second.getByRole("button", { name: `Play ${name}` }).click();
	await expect(playerBar(page)).toContainText(name);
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
	const albums = await card("Your most played album");
	expect(albums.x).toBe(chart.x);
	expect(albums.y - (chart.y + chart.height)).toBeLessThanOrEqual(24);

	// Narrower, one is under the other, with the songs in two columns.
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
	// The name alone also finds Artist 20 to 29.
	for (const row of await songs.getByRole("row").all()) await expect(row.getByRole("link", { name: "Artist 2", exact: true })).toBeVisible();
	expect(searches()).toBe(1);
	await expect(page.getByRole("region", { name: "Songs you've liked" })).toHaveCount(0);

	// The copy of Liked Songs kept on this device says which are the artist's.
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
	// The narrowest phone that shows three across has the smallest covers.
	if (info.project.name === "phone") await page.setViewportSize({ width: 375, height: 667 });
	await seedDemo(page);
	await page.goto("/library");
	await page.getByRole("button", { name: "View options" }).click();
	await page.getByRole("menuitemradio", { name: "Small" }).click();
	await page.keyboard.press("Escape");
	const card = playlistCard(page, "Focus Flow");
	const [cover, menu, play] = await Promise.all([
		box(card.locator("img").first()),
		box(card.getByRole("button", { name: "More for Focus Flow" })),
		box(card.getByRole("button", { name: "Play Focus Flow" })),
	]);
	expect(play.y - (menu.y + menu.height)).toBeGreaterThanOrEqual(8);
	expect(play.width).toBeLessThanOrEqual(cover.width * 0.4);
	expect(play.width).toBeGreaterThanOrEqual(24);
});

test("a name that is one very long word never pushes past the screen", async ({ page }) => {
	// The fifth playlist and the fifth song in the queue have such names.
	await mockSpotify(page, { hostile: true, playlistSizes: [25, 3, 3, 3, 3] });
	await page.goto("/search?q=Playlist");
	await expect(page.getByRole("link", { name: /^A{400} Playlist$/ }).first()).toBeVisible();
	expect(await sidewaysScroll(page)).toBeLessThanOrEqual(1);

	const player = playerBar(page);
	for (let i = 0; i < 4; i++) await player.getByRole("button", { name: "Next", exact: true }).click();
	await expect(player.getByRole("link", { name: /^A{400} Track/ })).toBeVisible();
	await page.locator("body").press("f");
	const title = page.getByRole("dialog").getByRole("heading", { level: 2, name: /^A{400} Track/ });
	await expect(title).toBeVisible();
	const t = await box(title);
	expect(t.x + t.width).toBeLessThanOrEqual(page.viewportSize()!.width);
});

test("an Arabic name too long for its row is cut at its end, still in line with its cover", async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 640 });
	await mockSpotify(page, { hostile: true });
	await page.goto("/top/tracks");
	const title = page.getByRole("main").getByRole("button", { name: /^مرحبا/ }).first();
	await expect(title).toBeVisible();
	await expect
		.poll(() =>
			title.evaluate((el) => {
				const range = document.createRange();
				range.setStart(el.firstChild!, 0);
				range.setEnd(el.firstChild!, 1);
				const first = range.getBoundingClientRect();
				const line = el.getBoundingClientRect();
				const whole = document.createRange();
				whole.selectNodeContents(el);
				return {
					// Not `scrollWidth`: a clipped line doesn't count what runs out to its left.
					tooLong: whole.getBoundingClientRect().width > el.clientWidth,
					startShows: first.left >= line.left - 1 && first.right <= line.right + 1,
					align: getComputedStyle(el).textAlign,
				};
			}),
		)
		.toEqual({ tooLong: true, startShows: true, align: "left" });
});

test("a tile that leads somewhere breaks a long name over its two lines", async ({ page }) => {
	await mockSpotify(page, { hostile: true });
	await page.goto("/");
	const tile = page.locator(".card", { has: page.getByText(/^Top artist · /) });
	await expect(tile.getByRole("button", { name: /Artist: your stats$/ })).toBeVisible();
	await expect
		.poll(() =>
			tile.evaluate((card) => {
				const range = document.createRange();
				range.selectNodeContents(card.querySelector("button, a")!);
				return range.getBoundingClientRect().right < card.getBoundingClientRect().right;
			}),
		)
		.toBe(true);
});

test("a song with a long name keeps the full-screen player's controls on a laptop screen", async ({ page }) => {
	await mockSpotify(page);
	const name = "Symphony No. 9 in D Minor, Op. 125 “Choral”: IV. Presto – Allegro assai – Alla marcia – Andante maestoso – Allegro energico";
	const artist = { id: "a", name: "Berliner Philharmoniker", uri: "spotify:artist:a" };
	await page.route(/\/v1\/me\/player\?/, (route) =>
		json(route, {
			device: { id: "d1", name: "Test PC", type: "Computer", is_active: true, is_restricted: false, volume_percent: 50, supports_volume: true },
			is_playing: false,
			progress_ms: 30_000,
			shuffle_state: false,
			repeat_state: "off",
			context: null,
			item: { id: "s9", type: "track", name, uri: "spotify:track:s9", duration_ms: 900_000, artists: [artist], album: { id: "al", name: "Symphonies", images: [], artists: [artist] } },
		}),
	);
	await page.goto("/now-playing");
	await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
	await page.keyboard.press("f");
	const player = fullScreenPlayer(page);
	for (const view of ["cover", "both"]) {
		await page.keyboard.press(view[0]);
		await expect(player).toHaveAttribute("data-view", view);
		await expect(player.getByRole("heading", { level: 2, name })).toBeVisible();
		await expect(player.getByRole("button", { name: "Play", exact: true })).toBeInViewport({ ratio: 1 });
		await expect(player.getByRole("slider", { name: "Seek" })).toBeInViewport({ ratio: 1 });
	}
});

test("on a phone the Overview's Now Playing card has the song and its heart beside a small cover", async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 740 });
	await enterDemo(page, "/");
	const open = { name: "Open now playing" };
	const card = page.getByRole("main").locator(".card").filter({ has: page.getByRole("link", open) });
	const [cover, name, heart] = await Promise.all([
		box(card.getByRole("link", open)),
		box(card.getByRole("heading", { level: 2 })),
		box(card.getByRole("button", { name: "Like", exact: true })),
	]);
	expect(cover.height).toBeLessThan(100);
	expect(name.x).toBeGreaterThan(cover.x + cover.width);
	expect(name.y).toBeGreaterThanOrEqual(cover.y);
	expect(heart.y + heart.height).toBeLessThanOrEqual(cover.y + cover.height);
	expect(heart.x + heart.width).toBeLessThan(360);
});

test("the playing song's number takes the accent colour, as its title does", async ({ page }) => {
	// The playlist's first song is the one loaded, paused: playing, it would show bars for its number.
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

	await page.goto("/now-playing");
	const cover = page.locator("#main").getByRole("img", { name: /cover$/ });
	await expect(cover).toBeVisible();
	const now = await cover.evaluate((img) => {
		const r = (el: Element) => parseFloat(getComputedStyle(el).borderTopLeftRadius);
		return { cover: r(img), sheen: r(img.parentElement!.querySelector("span[aria-hidden]")!) };
	});
	expect(now.cover).toBe(16);
	expect(now.sheen).toBe(now.cover);

	await page.goto("/lyrics");
	const art = page.locator("#main header img").first();
	await expect(art).toBeVisible();
	expect(await art.evaluate(radius)).toBe(8);

	// The playlists found are round chips.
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
