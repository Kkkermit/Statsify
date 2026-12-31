import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { fakeDesktop } from "./fake-desktop";
import { accountDataFiles } from "./fake-export";
import {
	box,
	changeSavedHistory,
	enterDemo,
	historyFile,
	holdAnswers,
	jsonFile,
	noSeriousA11y,
	openPage,
	settled,
	trackErrors,
} from "./helpers";
import { mockSpotify } from "./mock-spotify";
import { webApiError } from "./respond";

/** Drops `files` on what says `target`. */
async function dropFiles(page: Page, target: string, files: { name: string; buffer: Buffer }[]): Promise<void> {
	const dataTransfer = await page.evaluateHandle(
		(all) => {
			const data = new DataTransfer();
			for (const f of all) data.items.add(new File([f.text], f.name));
			return data;
		},
		files.map((f) => ({ name: f.name, text: f.buffer.toString() })),
	);
	await page.getByText(target).dispatchEvent("drop", { dataTransfer });
}

test("plays saved from recently played alone still suggest importing the export", async ({ page }) => {
	const errors = trackErrors(page);
	await mockSpotify(page);
	await page.goto("/insights");
	await expect(page.getByText("So far these are only the plays Statsify saved.")).toBeVisible();
	await expect(page.locator("#main").getByRole("link", { name: "Import history" })).toBeVisible();
	await openPage(page, "Overview");
	await expect(page.getByText("Want lifetime minutes?")).toBeVisible();
	expect(errors).toEqual([]);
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
	const files = [
		jsonFile("Streaming_History_Audio_2025_0.json", [record("2025-05-01T10:00:00Z", "Song A")]),
		jsonFile("Streaming_History_Audio_2025_1.json", [record("2025-05-02T10:00:00Z", "Song B")]),
		jsonFile("Streaming_History_Audio_broken.json", "{not json"),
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
	await expect(rows.filter({ hasText: "Streaming_History_Audio_broken.json" })).toContainText(
		"Damaged or incomplete file",
	);
	const extended = page.getByRole("listitem").filter({ hasText: /^Extended streaming history · / });
	await expect(extended).toHaveCount(1);
	await expect(extended).toHaveText(/· 2 plays · imported /);
});

test("on a 320 px phone, each file's new plays show whole beside its name", async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 568 });
	await mockSpotify(page, { empty: true });
	await page.goto("/import");
	await expect(page.getByRole("button", { name: "Choose files" })).toBeEnabled();
	await page.locator('input[type="file"]').setInputFiles(historyFile(30));
	const files = page.getByRole("group", { name: "Files" });
	await expect(files.getByRole("cell", { name: "30", exact: true })).toBeVisible();
	expect(await files.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
});

test("how an import ended is where you can see it on a laptop screen", async ({ page }) => {
	await mockSpotify(page, { empty: true });
	await page.goto("/import");
	const files = page.locator('input[type="file"]');
	await files.setInputFiles(jsonFile("Streaming_History_Audio_2024.json", "[{ cut sho"));
	await expect(page.getByRole("alert").filter({ hasText: "Damaged or incomplete file" })).toBeInViewport({ ratio: 1 });
	await page.getByRole("heading", { level: 1 }).scrollIntoViewIfNeeded();
	await files.setInputFiles(historyFile(1));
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
	await (
		await chooser
	).setFiles(
		Array.from({ length: 12 }, (_, i) => ({ ...historyFile(1), name: `Streaming_History_Audio_${2014 + i}.json` })),
	);
	const insights = page.getByRole("link", { name: "See your insights" });
	await expect(insights).toBeInViewport({ ratio: 1 });
	// The button pressed is gone, so the keyboard goes on from the result.
	await page.keyboard.press("Tab");
	await expect(insights).toBeFocused();
});

test("Import leads people without an export to the steps for getting one [all sizes]", async ({ page, hasTouch }) => {
	await mockSpotify(page);
	await page.goto("/import");
	// In one column, this card comes between the drop zone and the steps.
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
	const episode = (ts: string, name: string) => ({
		ts,
		ms_played: 1_800_000,
		master_metadata_track_name: null,
		episode_name: name,
		episode_show_name: "The Daily Show",
		platform: "iOS 17",
	});
	await page
		.locator('input[type="file"]')
		.setInputFiles(
			jsonFile("Streaming_History_Video_2025.json", [
				episode("2025-03-01T08:00:00Z", "Ep 1"),
				episode("2025-03-02T08:00:00Z", "Ep 2"),
			]),
		);
	await expect(page.getByText("Import complete")).toBeVisible();
	await expect(page.getByRole("heading", { name: "Your saved history" })).toBeVisible();
	await expect(page.getByRole("button", { name: "Delete history" })).toBeVisible();

	await openPage(page, "Insights");
	await expect(page.getByRole("radio", { name: "2025" })).toBeVisible();
	await expect(page.getByRole("heading", { name: "Podcasts & audiobooks" })).toBeVisible();
	await expect(page.getByText("No songs played in this period, only podcasts and audiobooks.")).toBeVisible();
	await expect(page.getByRole("region", { name: "Podcasts & audiobooks" })).toContainText("The Daily Show");
});

test("an import goes on while other pages are open, and is where it was on coming back", async ({ page }) => {
	const errors = trackErrors(page);
	await mockSpotify(page, { empty: true });
	const arrive = await holdAnswers(page, "**/import.worker-*.js");
	await page.goto("/import");
	await page.locator('input[type="file"]').setInputFiles(historyFile(30));
	const reading = page.getByRole("status").filter({ hasText: "Reading your export…" });
	await expect(reading).toBeVisible();
	await openPage(page, "Overview");
	await expect(page.getByRole("heading", { level: 1, name: /Test/ })).toBeVisible();
	await openPage(page, "Import history");
	await expect(reading.getByRole("button", { name: "Cancel import" })).toBeVisible();
	await expect(page.getByRole("button", { name: "Choose files" })).toHaveCount(0);
	await openPage(page, "Overview");
	arrive();
	await expect(page.getByText("Imported 30 plays", { exact: true })).toBeVisible();
	await openPage(page, "Import history");
	await expect(page.getByRole("heading", { name: "Import complete" })).toBeVisible();
	// Said once.
	await openPage(page, "Overview");
	await openPage(page, "Import history");
	await expect(page.getByRole("heading", { name: "Your saved history" })).toBeVisible();
	await expect(page.getByRole("heading", { name: "Import complete" })).toHaveCount(0);
	expect(errors).toEqual([]);
});

test("files dropped while others are read are read next, and the result counts them all", async ({ page }) => {
	await mockSpotify(page, { empty: true });
	const arrive = await holdAnswers(page, "**/import.worker-*.js");
	await page.goto("/import");
	await expect(page.getByRole("button", { name: "Choose files" })).toBeEnabled();
	await dropFiles(page, "Drop your Spotify data here", [historyFile(5)]);
	const reading = page.getByRole("status").filter({ hasText: "Reading your export…" });
	await expect(reading).toBeVisible();
	await dropFiles(page, "Reading your export…", [historyFile(7, 2023)]);
	await dropFiles(page, "Reading your export…", [historyFile(5)]);
	await expect(reading).toContainText("Then 2 more files");
	arrive();
	const rows = page.getByRole("group", { name: "Files" }).getByRole("row");
	await expect(rows.filter({ hasText: "Streaming_History_Audio_" })).toHaveText([
		/_2024\.jsonExtended streaming history50$/,
		/_2023\.jsonExtended streaming history70$/,
		/_2024\.jsonExtended streaming history05$/,
	]);
	await expect(page.getByText("Imported 12 plays", { exact: true })).toBeVisible();
	await expect(page.getByText("12 plays in your history")).toBeVisible();
});

test("an export unpacked into a folder can be dropped anywhere on the page", async ({ page }, testInfo) => {
	const errors = trackErrors(page);
	const folder = testInfo.outputPath("my_spotify_data");
	const inside = join(folder, "Spotify Account Data");
	await mkdir(inside, { recursive: true });
	for (const [name, contents] of Object.entries(accountDataFiles()))
		await writeFile(join(inside, name), JSON.stringify(contents));
	const empty = testInfo.outputPath("Holiday photos");
	await mkdir(empty);
	await mockSpotify(page, { empty: true });
	await page.goto("/import");
	await expect(page.getByRole("button", { name: "Choose files" })).toBeEnabled();
	const cdp = await page.context().newCDPSession(page);
	/** What the browser does when files are dragged from outside. */
	const drag = async (type: "dragEnter" | "dragOver" | "drop", path: string) => {
		const { x, y } = await box(page.getByRole("heading", { level: 1 }));
		await cdp.send("Input.dispatchDragEvent", {
			type,
			x,
			y,
			data: { items: [], files: [path], dragOperationsMask: 1 },
		});
	};
	for (const type of ["dragEnter", "dragOver", "drop"] as const) await drag(type, empty);
	await expect(page.getByRole("alert")).toContainText("Nothing from a Spotify export was found in that folder.");
	for (const type of ["dragEnter", "dragOver", "drop"] as const) await drag(type, folder);
	await expect(page.getByText("Imported 2 plays", { exact: true })).toBeVisible();
	const offer = page.getByRole("region", { name: "Also in your export" });
	await expect(offer.getByRole("checkbox")).toHaveCount(9);
	await expect(offer).toContainText("Left unopened: payments, messages,");
	expect(page.context().pages()).toHaveLength(1);
	expect(errors).toEqual([]);
});

test("an import can be cancelled until it is being saved, and one that fails says so on any page", async ({ page }) => {
	const desktop = await fakeDesktop(page, { faults: { history_load: { delayMs: 6_000, times: 1 } } });
	await mockSpotify(page, { empty: true });
	await page.goto("/import");
	const files = page.locator('input[type="file"]');
	// The history is still opening.
	await files.setInputFiles(historyFile(30));
	await page.getByRole("button", { name: "Cancel import" }).click();
	await expect(page.getByText("Import cancelled", { exact: true })).toBeVisible({ timeout: 2_000 });
	await expect(page.getByRole("button", { name: "Choose files" })).toBeFocused();
	await expect(page.getByText("New plays saved")).toBeVisible();
	expect(desktop.history.plays("me")).toBeNull();

	await desktop.setFault("history_apply", { delayMs: 2_000, error: "database or disk is full", times: 1 });
	await files.setInputFiles(historyFile(30));
	await expect(page.getByText("Saving your history…")).toBeVisible();
	await expect(page.getByRole("button", { name: "Cancel import" })).toBeHidden();
	await openPage(page, "Overview");
	await expect(page.getByText("Couldn't import your history")).toBeVisible();
	await expect(page.getByText("database or disk is full")).toBeVisible();
	await openPage(page, "Import history");
	await expect(page.getByRole("alert").filter({ hasText: "database or disk is full" })).toBeVisible();

	await files.setInputFiles(historyFile(30));
	await expect(page.getByRole("heading", { name: "Import complete" })).toBeVisible();
	expect(desktop.history.plays("me")).toHaveLength(30);
	await page.getByRole("button", { name: "Delete history" }).click();
	await page.getByRole("dialog").getByRole("button", { name: "Delete", exact: true }).click();
	await expect(page.getByText("History deleted")).toBeVisible();
	await expect(page.getByRole("heading", { name: "Import complete" })).toHaveCount(0);
	await expect(page.getByRole("button", { name: "Choose files" })).toBeFocused();
});

test("a history the browser can't read is kept until it's deleted, and says so everywhere", async ({ page }) => {
	const errors = trackErrors(page);
	await mockSpotify(page);
	await page.goto("/import");
	await page.locator('input[type="file"]').setInputFiles(historyFile(5));
	await expect(page.getByRole("heading", { name: "Import complete" })).toBeVisible();
	const plays = await changeSavedHistory(page, { version: 9 });
	expect(plays).toBeGreaterThanOrEqual(5);

	await page.goto("/insights");
	const alert = page.getByRole("alert").filter({ hasText: "Your listening history couldn't be opened" });
	await expect(alert).toContainText("damaged, or a newer version of Statsify saved it");
	await alert.getByRole("link", { name: "delete it on the Import page" }).click();
	await expect(alert).toBeVisible();
	await page.locator('input[type="file"]').setInputFiles(historyFile(7));
	await expect(page.getByRole("alert").filter({ hasText: "can't be saved right now" })).toBeVisible();
	expect(await changeSavedHistory(page)).toBe(plays);
	await noSeriousA11y(page, "a history that can't be read");

	await alert.getByRole("button", { name: "Delete history" }).click();
	await page.getByRole("dialog").getByRole("button", { name: "Delete", exact: true }).click();
	await expect(page.getByText("History deleted")).toBeVisible();
	await expect(alert).toHaveCount(0);
	// Nor does the line about saving new plays go on about it.
	await expect(page.getByText("damaged")).toHaveCount(0);
	await expect(page.getByRole("button", { name: "Choose files" })).toBeFocused();
	await page.locator('input[type="file"]').setInputFiles(historyFile(7));
	await expect(page.getByRole("heading", { name: "Import complete" })).toBeVisible();
	expect(errors).toEqual([]);
});

test("deleting the history stops the import that would bring plays back", async ({ page }) => {
	const errors = trackErrors(page);
	const desktop = await fakeDesktop(page);
	await mockSpotify(page, { empty: true });
	await page.goto("/import");
	const files = page.locator('input[type="file"]');
	await files.setInputFiles(historyFile(5));
	await expect(page.getByRole("heading", { name: "Import complete" })).toBeVisible();
	const arrive = await holdAnswers(page, "**/import.worker-*.js");
	await files.setInputFiles(historyFile(7, 2023));
	await expect(page.getByText("Reading your export…")).toBeVisible();
	await page.getByRole("button", { name: "Delete history" }).click();
	const dialog = page.getByRole("dialog");
	await expect(dialog).toContainText("The import still running is stopped too.");
	await dialog.getByRole("button", { name: "Delete", exact: true }).click();
	await expect(page.getByText("History deleted")).toBeVisible();
	arrive();
	await expect(page.getByRole("button", { name: "Choose files" })).toBeVisible();
	await expect(page.getByRole("heading", { name: "Your saved history" })).toHaveCount(0);
	expect(desktop.history.plays("me")).toBeNull();
	expect(errors).toEqual([]);
});

test("a history dropped before Spotify says who you are is refused with a reason", async ({ page }) => {
	await mockSpotify(page);
	await page.route("https://api.spotify.com/v1/me", (route) => webApiError(route, 503, "Service unavailable"));
	await page.goto("/import");
	await expect(page.getByRole("button", { name: "Choose files" })).toBeDisabled();
	await dropFiles(page, "Drop your Spotify data here", [historyFile(1)]);
	await expect(page.getByText("Statsify can't tell yet which account to add this to")).toBeVisible();
});

test("an import that can't fetch its code offline says so, and works once back online", async ({ page, context }) => {
	await mockSpotify(page, { empty: true });
	await page.goto("/import");
	const files = page.locator('input[type="file"]');
	await expect(page.getByRole("button", { name: "Choose files" })).toBeEnabled();
	await context.setOffline(true);
	await files.setInputFiles(historyFile(3));
	await expect(page.getByRole("alert").filter({ hasText: "couldn't be downloaded" })).toContainText("Check your connection, then try again.");
	await context.setOffline(false);
	await files.setInputFiles(historyFile(3));
	await expect(page.getByRole("heading", { name: "Import complete" })).toBeVisible();
});

test("podcasts and the import summary show what the history holds", async ({ page }) => {
	await enterDemo(page, "/insights");
	await settled(page);
	await expect(page.getByRole("heading", { name: "Podcasts & audiobooks" })).toBeVisible();
	await expect(page.getByRole("list", { name: "Top shows" }).getByRole("listitem")).not.toHaveCount(0);
	await page.goto("/import");
	await expect(page.getByRole("heading", { name: "What your history includes" })).toBeVisible();
	await expect(page.getByText("Podcasts and audiobooks, per show")).toBeVisible();
});
