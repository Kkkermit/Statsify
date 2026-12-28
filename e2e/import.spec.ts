import { expect, test } from "@playwright/test";
import { fakeDesktop } from "./fake-desktop";
import { enterDemo, historyFile, jsonFile, openPage, settled, trackErrors } from "./helpers";
import { mockSpotify } from "./mock-spotify";
import { webApiError } from "./respond";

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
	let arrive = () => undefined as void;
	const held = new Promise<void>((resolve) => (arrive = resolve));
	await page.route("**/import.worker-*.js", async (route) => {
		await held;
		return route.continue();
	});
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

test("an import can be cancelled until it is being saved, and one that fails says so on any page", async ({ page }) => {
	const desktop = await fakeDesktop(page, { faults: { history_load: { delayMs: 6_000, times: 1 } } });
	await mockSpotify(page, { empty: true });
	await page.goto("/import");
	const files = page.locator('input[type="file"]');
	// The history is still opening.
	await files.setInputFiles(historyFile(30));
	await page.getByRole("button", { name: "Cancel import" }).click();
	await expect(page.getByText("Import cancelled", { exact: true })).toBeVisible({ timeout: 2_000 });
	await expect(page.getByRole("button", { name: "Choose files" })).toBeVisible();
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
});

test("a history dropped before Spotify says who you are is refused with a reason", async ({ page }) => {
	await mockSpotify(page);
	await page.route("https://api.spotify.com/v1/me", (route) => webApiError(route, 503, "Service unavailable"));
	await page.goto("/import");
	await expect(page.getByRole("button", { name: "Choose files" })).toBeDisabled();
	const files = await page.evaluateHandle(() => {
		const data = new DataTransfer();
		const record = {
			ts: "2025-05-01T10:00:00Z",
			ms_played: 200_000,
			master_metadata_track_name: "Song",
			master_metadata_album_artist_name: "Band",
		};
		data.items.add(
			new File([JSON.stringify([record])], "Streaming_History_Audio_2025.json", { type: "application/json" }),
		);
		return data;
	});
	await page.getByText("Drop your Spotify data here").dispatchEvent("drop", { dataTransfer: files });
	await expect(page.getByText("Statsify can't tell yet which account to add this to")).toBeVisible();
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
