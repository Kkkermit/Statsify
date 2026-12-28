import { expect, test, type Locator } from "@playwright/test";
import { enterDemo, holdAnswers, seedDemo, settled, trackErrors } from "./helpers";
import { mockSpotify } from "./mock-spotify";

/**
 * Things a person notices while using the app: choices and pins that stay in view, whole values
 * instead of clipped ones, honest loading states, the import nudge and clear wording.
 */

/** True when every element inside `root` shows its whole text (nothing clipped or cut short). */
const nothingClipped = (root: Locator) =>
	root.evaluate((el) =>
		Array.from(el.querySelectorAll<HTMLElement>("p, span, h1, h2, h3")).every((e) => e.scrollWidth <= e.clientWidth + 1),
	);

test("a range restored from the address is selected where you can see it [all sizes]", async ({ page }) => {
	await enterDemo(page, "/streams?range=custom&from=2026-03-01&to=2026-03-31");
	const group = page.getByRole("radiogroup", { name: "Time range" });
	const custom = group.getByRole("radio", { name: "Custom" });
	await expect(custom).toHaveAttribute("aria-checked", "true");
	await expect
		.poll(async () => {
			const [g, c] = await Promise.all([group.boundingBox(), custom.boundingBox()]);
			return Boolean(g && c && c.x >= g.x - 1 && c.x + c.width <= g.x + g.width + 1);
		})
		.toBe(true);
});

test("the detail sheet shows whole dates, years included [all sizes]", async ({ page }) => {
	await enterDemo(page, "/streams?range=1m");
	await page.getByRole("region", { name: /your songs/i }).getByRole("button").filter({ hasText: /\w/ }).first().click();
	const dialog = page.getByRole("dialog");
	await expect(dialog.getByText("First listened", { exact: true })).toBeVisible();
	await expect(dialog.getByRole("region", { name: "All-time stats" })).toContainText(/First listened\s*\w{3} \d{1,2}, 20\d\d/);
	expect(await nothingClipped(dialog.getByRole("region", { name: "All-time stats" }))).toBe(true);
});

test("pinning a playlist on a laptop-height window brings the pin into view", async ({ page }) => {
	await seedDemo(page);
	await page.goto("/library");
	for (const name of ["Late Night Drive", "Focus Flow", "Gym Rotation"]) {
		const card = page.locator(".card-interactive").filter({ has: page.getByRole("link", { name, exact: true }) });
		await card.hover();
		await card.getByRole("button", { name: `More for ${name}` }).click();
		await page.getByRole("menuitem", { name: "Pin to sidebar" }).click();
	}
	await expect(page.getByRole("list", { name: "Pinned" }).getByRole("link", { name: "Gym Rotation" })).toBeInViewport();
});

test("the full-screen Both view keeps the whole cover on a laptop screen", async ({ page }) => {
	await seedDemo(page);
	await page.goto("/");
	await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
	await page.locator("body").press("f");
	await expect(page.getByRole("dialog", { name: "Full-screen player" })).toBeVisible();
	await page.keyboard.press("b");
	const section = page.getByRole("dialog", { name: "Full-screen player and lyrics" }).getByRole("region", { name: "Now playing" });
	const cover = section.getByRole("img");
	await expect(cover).toBeVisible();
	await expect
		.poll(async () => {
			const [s, c] = await Promise.all([section.boundingBox(), cover.boundingBox()]);
			return Boolean(s && c && c.y >= s.y - 1 && c.y + c.height <= s.y + s.height + 1);
		})
		.toBe(true);
});

test("plays saved from recently played alone still suggest importing the export", async ({ page }) => {
	const errors = trackErrors(page);
	await mockSpotify(page);
	await page.goto("/insights");
	// Shown with the history insights, so the app has already saved the recent plays.
	await expect(page.getByText("So far these are only the plays Statsify saved.")).toBeVisible();
	await expect(page.locator("#main").getByRole("link", { name: "Import history" })).toBeVisible();
	await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Overview" }).click();
	await expect(page.getByText("Want lifetime minutes?")).toBeVisible();
	expect(errors).toEqual([]);
});

test("artist ranks say they're loading rather than “Not ranked”", async ({ page }) => {
	await mockSpotify(page, { latency: 1500 });
	await page.goto("/artist/artist3");
	const ranking = page.getByRole("region", { name: "Your ranking" });
	await expect(ranking).toContainText("Loading…");
	await expect(ranking).not.toContainText("Not ranked");
	await expect(ranking).toContainText(/#\d+|Not ranked/, { timeout: 15_000 });
	await expect(ranking).not.toContainText("Loading…");
});

test("the long-tail charts say what they list", async ({ page }) => {
	await seedDemo(page);
	await page.goto("/insights");
	await settled(page);
	const once = page.getByRole("region", { name: "Played just once" });
	await expect(once).toContainText("Songs you played once in this period");
	await expect(once).not.toContainText(/\b1 artists\b/);
	await expect(page.getByRole("region", { name: "Most skipped" })).toContainText(/\d+% of \d+ plays?/);
});

test("import results name every file, explain unreadable ones and count each source once", async ({ page }) => {
	const record = (ts: string, track: string) => ({
		ts,
		ms_played: 200_000,
		master_metadata_track_name: track,
		master_metadata_album_artist_name: "Test Band",
		master_metadata_album_album_name: "Test Album",
		reason_end: "trackdone",
	});
	const json = (records: unknown[]) => Buffer.from(JSON.stringify(records));
	const files = [
		{ name: "Streaming_History_Audio_2025_0.json", mimeType: "application/json", buffer: json([record("2025-05-01T10:00:00Z", "Song A")]) },
		{ name: "Streaming_History_Audio_2025_1.json", mimeType: "application/json", buffer: json([record("2025-05-02T10:00:00Z", "Song B")]) },
		{ name: "Streaming_History_Audio_broken.json", mimeType: "application/json", buffer: Buffer.from("{not json") },
	];
	await enterDemo(page, "/import");
	for (let round = 0; round < 2; round++) {
		const chooser = page.waitForEvent("filechooser");
		await page.getByRole("button", { name: "Choose files" }).click();
		await (await chooser).setFiles(files);
		await expect(page.getByText("Import complete")).toBeVisible();
	}
	const rows = page.getByRole("row");
	await expect(rows.filter({ hasText: "Streaming_History_Audio_2025_1.json" })).toBeVisible();
	await expect(rows.filter({ hasText: "Streaming_History_Audio_broken.json" })).toContainText("Damaged or incomplete file");
	const extended = page.getByRole("listitem").filter({ hasText: /^Extended streaming history · / });
	await expect(extended).toHaveCount(1);
	await expect(extended).toHaveText(/· 2 plays · imported /);
});

test("how an import ended is where you can see it on a laptop screen", async ({ page }) => {
	await mockSpotify(page, { empty: true });
	await page.goto("/import");
	const choose = (contents: string) =>
		page.locator('input[type="file"]').setInputFiles({ name: "Streaming_History_Audio_2024.json", mimeType: "application/json", buffer: Buffer.from(contents) });
	await choose("[{ cut sho");
	await expect(page.getByRole("alert").filter({ hasText: "Damaged or incomplete file" })).toBeInViewport({ ratio: 1 });
	await page.getByRole("heading", { level: 1 }).scrollIntoViewIfNeeded();
	await choose(JSON.stringify([{ ts: "2024-03-01T12:00:00Z", ms_played: 180_000, master_metadata_track_name: "Song", master_metadata_album_artist_name: "Band" }]));
	await expect(page.getByRole("heading", { name: "Import complete" })).toBeInViewport();
	await expect(page.getByRole("link", { name: "See your insights" })).toBeInViewport({ ratio: 1 });
});

test("after years of files, what to do next is in view and one Tab away", async ({ page }) => {
	await mockSpotify(page, { empty: true });
	await page.goto("/import");
	const choose = page.getByRole("button", { name: "Choose files" });
	await expect(choose).toBeEnabled();
	const chooser = page.waitForEvent("filechooser");
	await choose.focus();
	await page.keyboard.press("Enter");
	await (await chooser).setFiles(
		Array.from({ length: 12 }, (_, i) => ({
			name: `Streaming_History_Audio_${2014 + i}.json`,
			mimeType: "application/json",
			buffer: Buffer.from(JSON.stringify([{ ts: `${2014 + i}-03-01T12:00:00Z`, ms_played: 180_000, master_metadata_track_name: "Song", master_metadata_album_artist_name: "Band" }])),
		})),
	);
	const insights = page.getByRole("link", { name: "See your insights" });
	await expect(insights).toBeInViewport({ ratio: 1 });
	// The button they pressed made way for the progress: the keyboard goes on from the result.
	await page.keyboard.press("Tab");
	await expect(insights).toBeFocused();
});

test("Import leads people without an export to the steps for getting one [all sizes]", async ({ page, hasTouch }) => {
	await mockSpotify(page);
	await page.goto("/import");
	// Once the plays Spotify remembers are saved, their card sits between the two in one column.
	await expect(page.getByRole("heading", { name: "Your saved history" })).toBeVisible();
	await expect(page.getByText(hasTouch ? "Add your Spotify data" : "Drop your Spotify data here")).toBeVisible();
	const steps = page.getByRole("heading", { name: "How to get your data" });
	if (hasTouch) {
		await expect(steps).not.toBeInViewport();
		await page.getByRole("button", { name: "Don't have it yet? How to get it" }).click();
		await expect(page.getByRole("button", { name: "Privacy settings" })).toBeFocused();
	}
	await expect(steps).toBeInViewport({ ratio: 1 });
});

test("a history of only podcasts shows them in Insights, and can be deleted", async ({ page }) => {
	await mockSpotify(page, { empty: true });
	await page.goto("/import");
	const episode = (ts: string, name: string) => ({ ts, ms_played: 1_800_000, master_metadata_track_name: null, episode_name: name, episode_show_name: "The Daily Show", platform: "iOS 17" });
	await page.locator('input[type="file"]').setInputFiles([
		{ name: "Streaming_History_Video_2025.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify([episode("2025-03-01T08:00:00Z", "Ep 1"), episode("2025-03-02T08:00:00Z", "Ep 2")])) },
	]);
	await expect(page.getByText("Import complete")).toBeVisible();
	await expect(page.getByRole("heading", { name: "Your saved history" })).toBeVisible();
	await expect(page.getByRole("button", { name: "Delete history" })).toBeVisible();

	await page.getByRole("navigation").getByRole("link", { name: "Insights" }).first().click();
	await expect(page.getByRole("radio", { name: "2025" })).toBeVisible();
	await expect(page.getByRole("heading", { name: "Podcasts & audiobooks" })).toBeVisible();
	await expect(page.getByText("No songs played in this period, only podcasts and audiobooks.")).toBeVisible();
	await expect(page.getByRole("region", { name: "Podcasts & audiobooks" })).toContainText("The Daily Show");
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

test("going back to a long playlist finds it where it was left, still searched", async ({ page }) => {
	await mockSpotify(page, { playlistSizes: [400] });
	await page.goto("/playlist/playlist0");
	const main = page.getByRole("main");
	const songs = main.getByRole("status").filter({ hasText: "track" });
	await expect(songs).toHaveText("400 tracks");
	await main.getByRole("searchbox", { name: "Search this playlist" }).fill("artist 1");
	await expect(songs).toHaveText(/^\d+ of 400 tracks match/);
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

test("a search shows one loader at a time: its rows at first, then beside what was typed", async ({ page }) => {
	await mockSpotify(page);
	const answer = await holdAnswers(page, "https://api.spotify.com/v1/search?**");
	await page.goto("/search?q=track");
	const main = page.getByRole("main");
	const rows = main.getByRole("region", { name: "On Spotify" }).getByRole("status", { name: "Loading songs" });
	const searching = main.getByText("Searching", { exact: true });
	await expect(rows).toBeVisible();
	await expect(searching).toHaveCount(0);
	answer();
	await expect(main.getByRole("table", { name: "Songs on Spotify" })).toBeVisible();

	// The next search keeps these results on screen until its own arrive.
	const answerNext = await holdAnswers(page, "https://api.spotify.com/v1/search?**");
	await main.getByRole("searchbox", { name: "Search" }).fill("track 1");
	await expect(searching).toBeAttached();
	await expect(main.getByRole("table", { name: "Songs on Spotify" })).toBeVisible();
	await expect(rows).toHaveCount(0);
	answerNext();
	await expect(searching).toHaveCount(0);
});

test("clearing the search leaves the cursor in it, so the next one is typed there and not at the app", async ({ page }) => {
	await seedDemo(page);
	await page.goto("/search?q=night");
	const field = page.getByRole("searchbox", { name: /^Search/ });
	await expect(field).toHaveValue("night");
	await page.getByRole("button", { name: "Clear search" }).click();
	// L opens the lyrics and S shuffles, when no field has the cursor.
	await page.keyboard.type("lost signals");
	await expect(field).toHaveValue("lost signals");
	await expect(page).toHaveURL(/\/search\?q=lost\+signals$/);

	// The Search link over results starts a new search too.
	await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Search", exact: true }).click();
	await expect(field).toHaveValue("");
	await expect(field).toBeFocused();
	await expect(page).toHaveURL(/\/search$/);
});
