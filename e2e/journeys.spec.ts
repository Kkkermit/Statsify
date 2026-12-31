import { expect, test, type Locator } from "@playwright/test";
import { announced, holdAnswers, noSeriousA11y, openPage, playerBar, recordAnnouncements, seedDemo, seedLayout, settled, trackErrors, visit } from "./helpers";
import { mockSpotify } from "./mock-spotify";
import { webApiError } from "./respond";

/** Getting around: addresses, Back and Forward, the search, and what names, dates and figures lead to. */

test("a page's address keeps the period and the list it shows, and Back returns to them", async ({ page }) => {
	const errors = trackErrors(page);
	await seedDemo(page);
	await page.goto("/insights?period=nonsense");
	const period = page.getByRole("radiogroup", { name: "Date range" });
	await expect(period.getByRole("radio", { name: "All time" })).toBeChecked();
	await period.getByRole("radio", { name: "Last 90 days" }).click();
	await expect(page).toHaveURL(/\/insights\?period=90d$/);
	await settled(page);
	const artist = page.getByRole("list", { name: "Top artists" }).getByRole("button").first();
	await artist.click();
	await page.getByRole("dialog").getByRole("link", { name: "Artist page" }).click();
	await expect(page).toHaveURL(/\/artist\//);
	await page.goBack();
	await expect(period.getByRole("radio", { name: "Last 90 days" })).toBeChecked();
	// What opened the sheet has the focus again.
	await expect(artist).toBeFocused();
	await page.getByRole("radio", { name: "Taste profile" }).click();
	await expect(page).toHaveURL(/\/insights\?period=90d&tab=taste$/);
	await page.reload();
	await expect(page.getByRole("radio", { name: "Taste profile" })).toBeChecked();
	// The sidebar's link starts the page afresh.
	await openPage(page, "Insights");
	await expect(period.getByRole("radio", { name: "All time" })).toBeChecked();

	await page.goto("/recent");
	await page.getByRole("radio", { name: /^Saved log/ }).click();
	await expect(page).toHaveURL(/\/recent\?view=log$/);
	await page.reload();
	await expect(page.getByRole("table", { name: /in your saved log$/ })).toBeVisible();
	expect(errors).toEqual([]);
});

test("Top charts opens on the period it was linked with, and keeps it from chart to chart", async ({ page }) => {
	await seedDemo(page);
	await page.goto("/top/artists?range=long_term");
	const range = page.getByRole("radiogroup", { name: "Time range" });
	const checked = range.getByRole("radio", { checked: true });
	await expect(checked).toHaveAccessibleName("Last year");
	await page.getByRole("navigation", { name: "Chart type" }).getByRole("link", { name: "Albums" }).click();
	await expect(page).toHaveURL(/\/top\/albums\?range=long_term$/);
	await expect(checked).toHaveAccessibleName("Last year");
	await page.goto("/");
	await expect(page.getByRole("region", { name: "Top tracks this month" }).getByRole("link", { name: "See all" })).toHaveAttribute("href", "/top/tracks?range=short_term");
});

test("listening time and streams lead to Streams, where they are the same", async ({ page }) => {
	await seedDemo(page);
	for (const [path, region] of [
		["/", "Key stats"],
		["/insights", "Summary"],
		["/top/genres?range=all_time", "All-time summary"],
	]) {
		await page.goto(path);
		const tile = (label: string) => page.getByRole("region", { name: region }).locator(".card").filter({ hasText: label });
		const time = tile("Listening time").getByRole("link", { name: /: every play/ });
		const words = (await time.innerText()).trim();
		await expect(tile("Streams").getByRole("link", { name: /: every play/ })).toHaveAttribute("href", (await time.getAttribute("href"))!);
		await time.click();
		await expect(page).toHaveURL(/\/streams\?range=/);
		await expect(page.getByRole("region", { name: "Totals" })).toContainText(`Listening time${words}`);
	}
});

test("records, streaks and years on Insights lead to the days, the song and the year they're about", async ({ page }) => {
	await seedDemo(page);
	await page.goto("/insights");
	const records = page.getByRole("region", { name: "Records" });
	const day = records.getByRole("link", { name: /: what you played that day$/ }).first();
	const minutes = (await day.innerText()).trim();
	// Not on the link's own words: the whole card leads there.
	await records.getByText("Biggest day").click({ force: true });
	await expect(page).toHaveURL(/\/streams\?range=custom&from=(\d{4}-\d\d-\d\d)&to=\1$/);
	await expect(page.getByRole("region", { name: "Totals" })).toContainText(`Listening time${minutes}`);
	await page.goBack();
	await expect(day).toBeInViewport();

	await records.getByRole("button", { name: /× in a day: your stats for / }).click();
	await expect(page.getByRole("dialog")).toContainText("Song");
	await page.keyboard.press("Escape");

	const main = page.getByRole("main");
	await page.getByRole("list", { name: "Listening per year" }).getByRole("link").last().click();
	await expect(page).toHaveURL(/\/insights\?period=y\d{4}$/);
	await expect(page.getByRole("heading", { level: 1, name: "Insights" })).toBeFocused();
	expect(await main.evaluate((el) => el.scrollTop)).toBe(0);
	await page.goBack();
	await expect(page.getByRole("radiogroup", { name: "Date range" }).getByRole("radio", { name: "All time" })).toBeChecked();
	await expect.poll(() => main.evaluate((el) => el.scrollTop)).toBeGreaterThan(1000);

	await page.getByRole("region", { name: "Summary" }).getByRole("link", { name: /^\d+ days: what you played on those days$/ }).click();
	await expect(page.getByRole("region", { name: "Totals" })).toBeVisible();
});

test("the details of an artist or a song play it, queue it, and lead to the days it was played", async ({ page }) => {
	await seedDemo(page);
	await page.goto("/top/artists?range=all_time");
	await page.getByRole("list", { name: /^Your artists, / }).getByRole("button").first().click();
	const sheet = page.getByRole("dialog");
	const artist = await sheet.getByRole("heading", { level: 2 }).innerText();
	await sheet.getByRole("button", { name: "Play", exact: true }).click();
	await expect(playerBar(page)).toContainText(artist);

	await sheet.getByRole("list", { name: "Top songs" }).getByRole("button").first().click();
	const song = await sheet.getByRole("heading", { level: 2 }).innerText();
	await sheet.getByRole("button", { name: "Add to queue" }).click();
	await expect(page.getByText(`Added “${song}” to the queue`)).toBeVisible();
	await sheet.getByRole("region", { name: "All-time stats" }).getByRole("link").first().click();
	await expect(page).toHaveURL(/\/streams\?range=custom&from=/);
	await expect(sheet).toBeHidden();
	await expect(page.getByRole("region", { name: "Every play" })).toContainText(song);
	const heading = page.getByRole("heading", { level: 1, name: "Streams" });
	await expect(heading).toBeFocused();

	// From one day to another, the page stays the same.
	await page.getByRole("region", { name: "Every play" }).getByRole("listitem").getByRole("button", { name: song }).first().click();
	const day = page.url();
	await sheet.getByRole("region", { name: "All-time stats" }).getByRole("link").last().click();
	await expect(sheet).toBeHidden();
	await expect(page).not.toHaveURL(day);
	await expect(heading).toBeFocused();
});

test("a genre leads to the top artists who play it, and a taste profile's songs play", async ({ page }) => {
	await seedDemo(page);
	await page.goto("/top/genres?range=medium_term");
	const genre = page.getByRole("list", { name: "Top genres" }).getByRole("link").first();
	const name = (await genre.locator(".truncate").first().innerText()).trim();
	await genre.click();
	await expect(page).toHaveURL(/\/top\/artists\?range=medium_term&genre=/);
	const main = page.getByRole("main");
	await expect(main.getByText(new RegExp(`^\\d+ of your top \\d+ artists play ${name}$`))).toBeVisible();
	const cards = main.locator("[data-card-link]");
	const some = await cards.count();
	await main.getByRole("button", { name: "Show every artist" }).click();
	await expect.poll(() => cards.count()).toBeGreaterThan(some);
	await expect(page.getByRole("heading", { level: 1 })).toBeFocused();

	await page.goto("/insights?tab=taste");
	const row = page.getByRole("table", { name: "On the rise" }).getByRole("row").first();
	const play = row.getByRole("button", { name: /^Play / });
	const song = (await play.getAttribute("aria-label"))!.replace(/^Play /, "");
	await row.hover();
	await play.click();
	await expect(playerBar(page).getByRole("link", { name: song, exact: true })).toBeVisible();
	await expect(row.getByRole("link").first()).toHaveAttribute("href", /^\/artist\//);
});

test("Back finds a ranking opened out, filtered and scrolled as it was left", async ({ page }) => {
	await seedDemo(page);
	await page.goto("/top/tracks?range=all_time");
	const main = page.getByRole("main");
	await main.getByRole("searchbox", { name: "Filter songs" }).fill("a");
	const rows = main.getByRole("list", { name: /^Your songs/ }).getByRole("button");
	const first = await rows.count();
	await main.getByRole("button", { name: /^Show more/ }).click();
	await expect.poll(() => rows.count()).toBeGreaterThan(first);
	const shown = await rows.count();
	await rows.last().click();
	await page.getByRole("dialog").getByRole("link", { name: "Album page" }).click();
	await expect(page).toHaveURL(/\/album\//);
	await page.goBack();
	await expect(rows).toHaveCount(shown);
	await expect(rows.last()).toBeInViewport();
});

test("a day opened over a period of Streams has lists of its own, and Back the period's filter", async ({ page }) => {
	await seedDemo(page);
	await page.goto("/streams?range=1y");
	const songs = page.getByRole("region", { name: "Your songs" });
	const filter = songs.getByRole("searchbox", { name: "Filter songs" });
	const song = songs.getByRole("list").getByRole("listitem").first().getByRole("button");
	const name = (await song.innerText()).split(/\n+/)[0];
	await filter.fill(name);
	await song.click();
	await page.getByRole("dialog").getByRole("region", { name: "All-time stats" }).getByRole("link").first().click();
	await expect(page).toHaveURL(/range=custom/);
	await expect(filter).toHaveValue("");
	await filter.fill("another");
	await page.goBack();
	await expect(page).toHaveURL(/range=1y$/);
	await expect(filter).toHaveValue(name);
});

test("the search finds Statsify's pages, a setting and a folder, and leads to each", async ({ page }) => {
	await seedDemo(page);
	await page.addInitScript(() =>
		localStorage.setItem("ss.playlist-shelf", JSON.stringify({ state: { byAccount: { demo: { pins: [], folders: [{ id: "f1", name: "Size matters", playlists: [] }] } } }, version: 1 })),
	);
	await page.goto("/");
	const top = page.getByRole("textbox", { name: "Search Spotify and your library" });
	await top.fill("size");
	await top.press("Enter");
	const places = page.getByRole("navigation", { name: "Pages and settings" });
	await expect(page.getByRole("region", { name: "In your library" }).getByRole("link", { name: "Size matters" })).toHaveAttribute("href", "/library?folder=f1");
	await noSeriousA11y(page, "pages and settings found");
	await places.getByRole("link", { name: "Interface size" }).click();
	await expect(page).toHaveURL(/\/settings#interface-size$/);
	const name = page.getByRole("main").getByText("Interface size", { exact: true });
	await expect(name).toBeFocused();
	await expect(name).toBeInViewport();
	await page.goBack();
	await page.getByRole("searchbox", { name: "Search", exact: true }).fill("insi");
	await places.getByRole("link", { name: "Insights" }).click();
	await expect(page.getByRole("heading", { level: 1, name: "Insights" })).toBeFocused();
});

test("the search leads to what an export brings, or to Import while there is none", async ({ page }) => {
	const errors = trackErrors(page);
	const main = page.getByRole("main");
	const places = main.getByRole("navigation", { name: "Pages and settings" });
	const search = main.getByRole("searchbox", { name: "Search" });
	await mockSpotify(page);
	await page.goto("/search?q=wrapped");
	const wrapped = places.getByRole("link", { name: "Wrapped needs an export" });
	await expect(wrapped).toHaveAttribute("href", "/import");
	await search.fill("skipped");
	await expect(places.getByRole("link")).toHaveText("Most skippedneeds an export");
	await search.fill("podcasts");
	await places.getByRole("link", { name: "Podcasts & audiobooks needs an export" }).click();
	await expect(main.getByRole("heading", { level: 1, name: "Import your listening history" })).toBeFocused();

	await page.evaluate(() => localStorage.clear());
	await page.unrouteAll({ behavior: "ignoreErrors" });
	await seedDemo(page);
	await page.goto("/search?q=wrapped");
	await places.getByRole("link", { name: "Wrapped Insights" }).click();
	await expect(main.getByRole("heading", { name: /^Wrapped \d{4}$/ })).toBeFocused();
	await page.goBack();
	await search.fill("forgotten");
	await places.getByRole("link", { name: "Forgotten favourites Insights" }).click();
	const card = main.getByRole("heading", { name: "Forgotten favourites" });
	await expect(card).toBeFocused();
	await expect(card).toBeInViewport({ ratio: 1 });
	expect(errors).toEqual([]);
});

test("a link followed while a search is still settling isn't undone by it", async ({ page }) => {
	await seedDemo(page);
	// The page's code is still on its way when the search settles.
	await page.route("**/assets/Library-*.js", async (route) => {
		await page.waitForTimeout(1_000);
		await route.continue();
	});
	await page.goto("/search");
	await page.getByRole("searchbox", { name: "Search", exact: true }).fill("night");
	await openPage(page, "Library");
	await expect(page.getByRole("heading", { level: 1, name: "Library" })).toBeVisible();
	await expect(page).toHaveURL(/\/library$/);
});

test("the search starts with the best match and five songs of your own, which stay put as Spotify answers", async ({ page }) => {
	const errors = trackErrors(page);
	const log = await mockSpotify(page);
	const main = page.getByRole("main");
	const best = main.getByRole("region", { name: "Best match" });
	const own = main.getByRole("table", { name: "Matching tracks in your library" });
	const top = (el: Locator) => el.evaluate((e) => Math.round(e.getBoundingClientRect().top));

	const answer = await holdAnswers(page, "https://api.spotify.com/v1/search?**");
	await page.goto("/search?q=artist");
	await expect(own.getByRole("row")).toHaveCount(5);
	await expect(best).toHaveAttribute("aria-busy", "true");
	const waiting = await top(own);
	answer();
	await expect(best.getByRole("link", { name: "Artist 1", exact: true })).toBeVisible();
	expect(await top(own)).toBe(waiting);
	expect(await top(best)).toBeLessThan(waiting);

	// Named exactly: known before Spotify answers, and what plays is theirs.
	const answerNext = await holdAnswers(page, "https://api.spotify.com/v1/search?**");
	const search = main.getByRole("searchbox", { name: "Search" });
	await search.fill("ARTIST 12");
	await expect(best.getByRole("link", { name: "Artist 12", exact: true })).toBeVisible();
	const known = await top(own);
	answerNext();
	await expect(best).toHaveAttribute("aria-busy", "false");
	expect(await top(own)).toBe(known);
	await best.getByRole("button", { name: "Play Artist 12" }).click();
	await expect.poll(() => log.playBodies.at(-1)).toEqual({ context_uri: "spotify:artist:artist11" });

	// Nothing else has a song's name. Spotify's songs are those not above.
	await search.fill("track 1");
	await expect(best.getByRole("table")).toContainText("Track 1");
	const titles = (table: Locator) => table.getByRole("row").getByText(/^Track \d+$/).allInnerTexts();
	const more = main.getByRole("button", { name: /^Show all \d+$/ });
	await expect(own.getByRole("row")).toHaveCount(5);
	const spotify = main.getByRole("table", { name: "Songs on Spotify" });
	const above = [...(await titles(best)), ...(await titles(own))];
	expect((await titles(spotify)).filter((title) => above.includes(title))).toEqual([]);
	await more.click();
	await expect.poll(() => own.getByRole("row").count()).toBeGreaterThan(5);
	await expect(main.getByRole("button", { name: "Show fewer" })).toBeFocused();

	await best.getByRole("link", { name: /^Artist/ }).click();
	await expect(page).toHaveURL(/\/artist\//);
	await page.goBack();
	await expect(main.getByRole("button", { name: "Show fewer" })).toBeVisible();
	expect(errors).toEqual([]);
});

test("a search Spotify can't answer doesn't say there's no such music, and finds the best match once it does", async ({ page }) => {
	await mockSpotify(page);
	let failing = true;
	await page.route("https://api.spotify.com/v1/search?**", (route) => (failing ? webApiError(route, 500, "Something broke") : route.fallback()));
	const main = page.getByRole("main");
	const best = main.getByRole("region", { name: "Best match" });
	await page.goto("/search?q=12");
	await expect(main.getByRole("table", { name: "Matching tracks in your library" })).toContainText("Track 12");
	await expect(best).toContainText("Spotify's results didn't load.", { timeout: 15_000 });
	failing = false;
	await main.getByRole("button", { name: "Try again" }).click();
	await expect(best.getByRole("table")).toContainText("Track 12");

	const play = await holdAnswers(page, "https://api.spotify.com/v1/me/player/play**");
	await main.getByRole("searchbox", { name: "Search" }).fill("artist 12");
	const button = best.getByRole("button", { name: "Play Artist 12" });
	await button.click();
	await expect(button).toHaveAttribute("aria-busy", "true");
	play();
	await expect(button).not.toHaveAttribute("aria-busy", "true");
});

test("a long page is crossed by the links to its parts, and Back returns to them [all sizes]", async ({ page }) => {
	const errors = trackErrors(page);
	await seedDemo(page);
	const order = ["years", "charts", "records", "top-lists", "habits", "discovery", "least-played", "podcasts"];
	await seedLayout(page, { sections: { insights: { order, hidden: ["habits"] } } });
	const main = page.getByRole("main");
	const links = main.getByRole("navigation", { name: "On this page" });
	const landed = async (name: string | RegExp) => {
		const heading = main.getByRole("heading", { name, exact: true });
		await expect(heading).toBeFocused();
		await expect(heading).toBeInViewport({ ratio: 1 });
		// Where it stays: focus isn't taken back to the page's name.
		await page.waitForTimeout(400);
		await expect(heading).toBeFocused();
		// Under the top bar, or as near to it as the end of the page lets it come.
		const { top, below } = await heading.evaluate((el) => {
			const scroller = document.querySelector("main")!;
			return { top: el.getBoundingClientRect().top - scroller.getBoundingClientRect().top, below: scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight };
		});
		expect(top).toBeGreaterThan(0);
		expect(top < 60 || below < 2).toBe(true);
	};

	await page.goto("/insights");
	await expect(links.getByRole("link")).toHaveText(["Year by year", "Charts", "Records", "Your top lists", "Discovery", "Least played & forgotten", "Podcasts & audiobooks"]);
	await links.getByRole("link", { name: "Year by year" }).focus();
	const last = links.getByRole("link").last();
	for (let i = 0; i < 6; i++) await page.keyboard.press("Tab");
	await expect(last).toBeFocused();
	await expect(last).toBeInViewport({ ratio: 1 });
	await page.keyboard.press("Enter");
	await landed("Podcasts & audiobooks");
	await expect(page).toHaveURL(/\/insights#podcasts$/);
	await page.goBack();
	await expect(last).toBeFocused();
	await links.getByRole("link", { name: "Charts" }).click();
	// The section's own name is only for screen readers.
	await landed("Listening over time");

	await page.goto("/insights?tab=export&period=2");
	await links.getByRole("link", { name: "Your searches" }).click();
	await landed("Your searches");
	await expect(main.getByRole("radio", { name: "Spotify data" })).toBeChecked();

	await page.goto("/insights?tab=export#wrapped");
	await landed(/^Wrapped \d{4}$/);

	await page.goto("/settings");
	await expect(links).toBeVisible();
	await expect(main.getByRole("heading", { level: 2 })).toHaveText(await links.getByRole("link").allTextContents());
	await links.getByRole("link", { name: "Layout" }).click();
	await landed("Layout");
	await page.reload();
	await landed("Layout");
	expect(errors).toEqual([]);
});

test("Back and Forward go from search to search", async ({ page }) => {
	await seedDemo(page);
	await page.goto("/search");
	const field = page.getByRole("searchbox", { name: "Search", exact: true });
	await field.fill("night");
	await expect(page).toHaveTitle(/^Search: night/);
	await openPage(page, "Search");
	await expect(field).toHaveValue("");
	await field.fill("paper");
	await expect(page).toHaveTitle(/^Search: paper/);
	await page.goBack();
	await expect(page).toHaveTitle(/^Search: night/);
	await expect(field).toHaveValue("night");
	await page.goForward();
	await expect(page).toHaveTitle(/^Search: paper/);
	await expect(field).toHaveValue("paper");
	await expect(page).toHaveURL(/\/search\?q=paper$/);
});

test("an artist's name leads to them on an album's card, and from the full-screen player", async ({ page }) => {
	await seedDemo(page);
	await page.addInitScript(() =>
		localStorage.setItem("ss.layout", JSON.stringify({ state: { overview: [{ id: "a", type: "top-albums", width: "full", options: {} }] }, version: 1 })),
	);
	const main = page.getByRole("main");
	for (const [address, within] of [
		["/top/albums", main],
		["/library?tab=albums", main],
		["/search?q=night", main],
		["/", main.getByRole("region", { name: "Top albums" })],
	] as const) {
		await page.goto(address);
		const cards = within.locator("li, .card-interactive").filter({ has: page.locator('a[href^="/album/"]') });
		const artist = cards.first().locator('a[href^="/artist/"]').first();
		const name = await artist.innerText();
		await noSeriousA11y(page, `${address}'s albums`);
		await artist.click();
		await expect(page.getByRole("heading", { level: 1, name }), address).toBeVisible();
	}
	await page.getByRole("button", { name: "Full-screen player" }).click();
	const player = page.getByRole("dialog", { name: "Full-screen player" });
	const album = player.getByRole("link").last();
	const name = await album.innerText();
	await album.click();
	await expect(player).toBeHidden();
	await expect(page.getByRole("heading", { level: 1, name })).toBeFocused();
});

test("the Overview suggests importing once, and not again after Not now", async ({ page }) => {
	await mockSpotify(page, { empty: true });
	await page.goto("/");
	const main = page.getByRole("main");
	await expect(main.getByRole("link", { name: /import/i })).toHaveCount(1);
	await main.getByRole("button", { name: "Not now" }).click();
	await expect(main.getByRole("heading", { level: 1 })).toBeFocused();
	await expect(main.getByRole("link", { name: /import/i })).toHaveCount(0);
	await page.reload();
	await expect(main.getByRole("region", { name: "Key stats" })).toBeVisible();
	await expect(main.getByRole("region", { name: "Recently played" })).toBeVisible();
	await expect(main.getByRole("link", { name: /import/i })).toHaveCount(0);
});

test("on a phone, View options sits beside the page's choices", async ({ page }) => {
	await seedDemo(page);
	await page.setViewportSize({ width: 320, height: 640 });
	for (const [address, choices] of [
		["/top/tracks", "Time range"],
		["/library?tab=artists", "Library section"],
		["/recent", "Source"],
	]) {
		await page.goto(address);
		const button = page.getByRole("button", { name: "View options" });
		await expect(button).toBeInViewport({ ratio: 1 });
		// Measured at the same moment: the page may still be rising into place.
		const apart = await page.getByRole("radiogroup", { name: choices }).evaluate(
			(group, other) => {
				const [a, b] = [group.getBoundingClientRect(), other!.getBoundingClientRect()];
				return Math.abs(a.top + a.bottom - b.top - b.bottom) / 2;
			},
			await button.elementHandle(),
		);
		expect(apart, address).toBeLessThan(2);
	}
});

test("going back to a long playlist finds it where it was left, still searched", async ({ page }) => {
	await mockSpotify(page, { playlistSizes: [400] });
	await page.goto("/playlist/playlist0");
	const main = page.getByRole("main");
	const songs = main.getByRole("status").filter({ hasText: "song" });
	await expect(songs).toHaveText("400 songs");
	await main.getByRole("searchbox", { name: "Search this playlist" }).fill("artist 1");
	await expect(songs).toHaveText(/^\d+ of 400 songs match/);
	const matching = await songs.innerText();
	await page.mouse.move(700, 500);
	await page.mouse.wheel(0, 3000);
	await expect.poll(() => main.evaluate((el) => el.scrollTop)).toBe(3000);
	const row = main.getByRole("row").nth(12);
	const song = (await row.getByText(/^Track \d+$/).innerText()).trim();
	await expect(row).toBeInViewport();

	await row.getByRole("link", { name: /^Artist/ }).click();
	await expect(page.getByRole("heading", { level: 1, name: /^Artist \d+$/ })).toBeVisible();
	await expect.poll(() => main.evaluate((el) => el.scrollTop)).toBe(0);
	await page.goBack();
	await expect(songs).toHaveText(matching);
	await expect(main.getByText(song, { exact: true })).toBeInViewport();
	await expect.poll(() => main.evaluate((el) => el.scrollTop)).toBe(3000);
});

test("Back gives focus back to what the page was left by: a card, a row far down a list, a song's menu", async ({ page }) => {
	await recordAnnouncements(page);
	await mockSpotify(page, { playlistSizes: [400] });
	await visit(page, "/library");
	const main = page.getByRole("main");
	const heading = main.getByRole("heading", { level: 1 });
	const card = main.getByRole("link", { name: "Playlist 1", exact: true });
	await card.focus();
	await page.keyboard.press("Enter");
	await expect(heading).toHaveText("Playlist 1");
	await expect(heading).toBeFocused();

	// Many rows name the same artist: the one that was pressed.
	await main.evaluate((el) => el.scrollTo(0, 12_000));
	const row = main.getByRole("row").nth(12);
	await expect(row).toBeInViewport();
	const song = (await row.getByText(/^Track \d+$/).innerText()).trim();
	const artist = row.getByRole("link", { name: /^Artist/ });
	await artist.click();
	await expect(heading).toHaveText(/^Artist \d+$/);
	const saidBefore = (await announced(page)).length;
	await page.goBack();
	const back = main.getByRole("row").filter({ has: page.getByText(song, { exact: true }) });
	await expect(back.getByRole("link", { name: /^Artist/ })).toBeFocused();
	// The list says how many songs it has as well.
	await expect.poll(async () => (await announced(page)).slice(saidBefore)).toContain("Playlist 1");

	const more = back.getByRole("button", { name: `More options for ${song}` });
	await more.click();
	await page.getByRole("menuitem", { name: "Go to album" }).click();
	await expect(heading).toHaveText(/^Album/);
	await page.goBack();
	await expect(more).toBeFocused();

	await page.goBack();
	await expect(card).toBeFocused();
	// The sidebar's links aren't the page's.
	await openPage(page, "Settings");
	await expect(heading).toHaveText("Settings");
	await page.goBack();
	await expect(heading).toHaveText("Library");
	await expect(heading).toBeFocused();
});

test("a library of hundreds is all there, and Back returns to a playlist far down it", async ({ page }) => {
	await mockSpotify(page, { playlistSizes: Array.from({ length: 400 }, (_, i) => i % 7) });
	await visit(page, "/library");
	const main = page.getByRole("main");
	await expect(main.locator("[data-card-link]")).toHaveCount(400);
	const search = main.getByRole("searchbox", { name: "Filter playlists" });
	await search.fill("Playlist 39");
	await expect(main.locator("[data-card-link]")).toHaveCount(11);
	await search.fill("");
	await expect(main.locator("[data-card-link]")).toHaveCount(400);

	const card = main.getByRole("link", { name: "Playlist 390", exact: true });
	await card.focus();
	await expect(card).toBeInViewport();
	await page.keyboard.press("Enter");
	await expect(main.getByRole("heading", { level: 1 })).toHaveText("Playlist 390");
	await page.goBack();
	await expect(card).toBeFocused();
	await expect(card).toBeInViewport();
});

test("Top charts keeps its time range on the way back from an artist", async ({ page }) => {
	await seedDemo(page);
	await page.goto("/top/artists");
	const year = page.getByRole("radiogroup", { name: "Time range" }).getByRole("radio", { name: "Last year" });
	await year.click();
	await page.getByRole("main").locator("[data-card-link]").nth(3).click();
	await expect(page.getByText("Artist", { exact: true }).first()).toBeVisible();
	await page.goBack();
	await expect(year).toHaveAttribute("aria-checked", "true");
});
