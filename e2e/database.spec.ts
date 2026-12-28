import { expect, test, type Page } from "@playwright/test";
import { argsOf, fakeDesktop, type FakeDesktop } from "./fake-desktop";
import type { PlayRow } from "./fake-history";
import { jsonFile, openPage, setVisible, trackErrors } from "./helpers";
import { mockSpotify } from "./mock-spotify";

/**
 * The listening-history database slow, failing, hanging or answering garbage, and reloads part-way
 * through a save. The history afterwards is always the one before plus the plays added.
 */

const HOUR = 3_600_000;
const FLAG_ESTIMATED = 16;

/** `n` plays saved before the test, one an hour from New Year's Day 2024. */
function saved(n: number): PlayRow[] {
	return Array.from({ length: n }, (_, i): PlayRow => [
		Date.UTC(2024, 0, 1) + i * HOUR,
		200_000,
		`Saved song ${i % 40}`,
		`Saved artist ${i % 9}`,
		"Saved album",
		`spotify:track:saved${i % 40}`,
		32,
		"windows",
		"GB",
		null,
		200_000,
	]);
}

/** An Extended streaming history file with `n` plays, one a minute from New Year's Day 2019. */
function exportFile(n: number) {
	const plays = Array.from({ length: n }, (_, i) => ({
		ts: new Date(Date.UTC(2019, 0, 1) + i * 60_000).toISOString(),
		ms_played: 150_000,
		master_metadata_track_name: `Imported song ${i % 300}`,
		master_metadata_album_artist_name: `Imported artist ${i % 50}`,
		master_metadata_album_album_name: "Imported album",
		spotify_track_uri: `spotify:track:imported${i % 300}`,
		platform: "Windows 10",
		conn_country: "SE",
		reason_end: "trackdone",
		skipped: null,
		shuffle: false,
		offline: false,
	}));
	return jsonFile("Streaming_History_Audio_2019.json", plays);
}

const key = (r: PlayRow) =>
	[Math.trunc(r[0]), Math.trunc(r[1]), r[5] ?? "", r[2], r[3], r[4], r[6], r[7] ?? "", r[8] ?? ""].join("|");

/** `plays` without one of each play in `others`, and the `others` it doesn't hold. */
function without(plays: PlayRow[], others: PlayRow[]) {
	const counts = new Map<string, number>();
	for (const r of others) counts.set(key(r), (counts.get(key(r)) ?? 0) + 1);
	const rest = plays.filter((r) => {
		const n = counts.get(key(r)) ?? 0;
		counts.set(key(r), n - 1);
		return n <= 0;
	});
	return { rest, missing: [...counts].filter(([, n]) => n > 0).map(([k]) => k) };
}

/** What `after` holds beyond `before`; fails if a play of `before` is missing. */
function added(before: PlayRow[], after: PlayRow[]): PlayRow[] {
	const { rest, missing } = without(after, before);
	expect(missing, "plays lost").toEqual([]);
	return rest;
}

/** Plays the app saved from Spotify's "recently played" (an estimated length, in the last hours). */
const synced = (r: PlayRow) => (r[6] & FLAG_ESTIMATED) !== 0 && r[0] > Date.now() - 12 * HOUR;
const imported = (r: PlayRow) => r[2].startsWith("Imported song");

/** The database's plays for the test account. */
const stored = (desktop: FakeDesktop) => desktop.history.plays("me") ?? [];

/** How many saves the page has asked for since it loaded. */
const saves = async (desktop: FakeDesktop) => (await argsOf(desktop, "history_apply")).length;

/** What pages say when there is no history: wrong while it hasn't opened. */
const NO_HISTORY = [
	/No listening history yet/,
	/Unlock the full picture/,
	/Want lifetime minutes\?/,
	/All time comes from your listening history/,
	/So far these are only the plays/,
];

async function expectNoClaimOfNoHistory(page: Page) {
	for (const text of NO_HISTORY) await expect(page.getByText(text)).toHaveCount(0);
}

/** The Import page shows the play count of the database, in both places. */
async function expectShowsStored(page: Page, desktop: FakeDesktop) {
	await openPage(page, "Import history");
	const plays = stored(desktop).length.toLocaleString("en-US");
	await expect(
		page
			.getByRole("definition")
			.filter({ hasText: new RegExp(`^${plays}$`) })
			.first(),
	).toBeVisible();
	await expect(page.getByText(/^Saved on this PC in/)).toContainText(`· ${plays} plays ·`);
}

test.describe("the history database on the desktop", () => {
	test("opening slowly: pages say it is loading, never that there is none, and nothing is saved until it opens", async ({
		page,
	}) => {
		const errors = trackErrors(page);
		const before = saved(300);
		const desktop = await fakeDesktop(page, {
			history: { me: before },
			faults: { history_load: { delayMs: 12_000, times: 1 } },
		});
		await mockSpotify(page);
		await page.goto("/streams");
		const loading = page.getByRole("status", { name: "Loading your history" });
		await expect(loading).toBeVisible();
		const until = Date.now() + 8_000;
		for (const name of ["Insights", "Overview", "Top charts", "Streams"]) {
			await openPage(page, name);
			if (name === "Top charts") await page.getByRole("radio", { name: "All time" }).click();
			await expectNoClaimOfNoHistory(page);
		}
		while (Date.now() < until) {
			await expectNoClaimOfNoHistory(page);
			await page.waitForTimeout(500);
		}
		// Not even Spotify's recently played, fetched meanwhile.
		expect(await saves(desktop)).toBe(0);
		await expect(loading).toHaveCount(0, { timeout: 10_000 });
		await expect.poll(() => added(before, stored(desktop)).length).toBeGreaterThan(0);
		expect(added(before, stored(desktop)).every(synced)).toBe(true);
		await expectShowsStored(page, desktop);
		expect(errors).toEqual([]);
	});

	for (const [why, refusal] of [
		["in use by another program", "The history database is in use by another program (database is locked)."],
		[
			"from a newer Statsify",
			"This history file is from a newer version of Statsify (schema 4). Update Statsify to use it.",
		],
	]) {
		test(`failing to open (${why}): every history page says so, nothing is saved, and Try again opens it`, async ({
			page,
		}) => {
			const before = saved(120);
			const desktop = await fakeDesktop(page, {
				history: { me: before },
				faults: { history_load: { error: refusal, times: 1 } },
			});
			await mockSpotify(page);
			await page.goto("/streams");
			const unavailable = page.getByRole("alert").filter({ hasText: "couldn't be opened" });
			await expect(unavailable).toContainText(refusal);
			await expectNoClaimOfNoHistory(page);
			for (const name of ["Insights", "Top charts", "Overview"]) {
				await openPage(page, name);
				if (name === "Top charts") await page.getByRole("radio", { name: "All time" }).click();
				if (name !== "Overview") await expect(unavailable).toBeVisible();
				await expectNoClaimOfNoHistory(page);
			}
			await openPage(page, "Streams");
			expect(await saves(desktop)).toBe(0);
			await page.getByRole("button", { name: "Try again" }).click();
			await expect(unavailable).toHaveCount(0);
			await page.getByRole("button", { name: "Save new plays now" }).click();
			await expect.poll(() => added(before, stored(desktop)).length).toBeGreaterThan(0);
			expect(added(before, stored(desktop)).every(synced)).toBe(true);
			await expectShowsStored(page, desktop);
		});
	}

	test("a save that went through although its answer was lost is not made twice", async ({ page }) => {
		const before = saved(60);
		const desktop = await fakeDesktop(page, { history: { me: before } });
		desktop.history.lostAnswers = 1;
		await mockSpotify(page);
		await page.goto("/streams");
		await expect(page.getByText(/^Couldn't save new plays: The history task failed/)).toBeVisible();
		expect(added(before, stored(desktop))).toHaveLength(50);
		// The database refuses a second save on the same history, so the app reads what it holds first.
		await page.getByRole("button", { name: "Save new plays now" }).click();
		await expect(page.getByText("You're up to date")).toBeVisible();
		expect(added(before, stored(desktop))).toHaveLength(50);
		await expectShowsStored(page, desktop);
	});

	test("never answering: the rest of the app works, history pages say what is happening, and nothing is saved", async ({
		page,
	}) => {
		const errors = trackErrors(page);
		const before = saved(50);
		const desktop = await fakeDesktop(page, { history: { me: before }, faults: { history_load: { hang: true } } });
		await mockSpotify(page);
		await page.goto("/streams");
		await expect(page.getByRole("status", { name: "Loading your history" })).toBeVisible();
		await expect(page.getByText(/taking longer than usual/i)).toBeVisible({ timeout: 20_000 });
		await expectNoClaimOfNoHistory(page);
		await openPage(page, "Library");
		await expect(page.getByRole("heading", { level: 1, name: "Library" })).toBeVisible();
		await openPage(page, "Top charts");
		await expect(page.getByRole("heading", { level: 1, name: /Your top tracks/ })).toBeVisible();
		expect(await saves(desktop)).toBe(0);
		expect(stored(desktop)).toEqual(before);
		expect(errors).toEqual([]);
	});

	test("answering garbage: the history isn't taken for empty or overwritten, and opens once the answer is right", async ({
		page,
	}) => {
		const before = saved(80);
		const desktop = await fakeDesktop(page, { history: { me: before } });
		desktop.history.setCorrupt("me", true);
		await mockSpotify(page);
		await page.goto("/streams");
		await expect(page.getByRole("alert").filter({ hasText: "couldn't be opened" })).toContainText("incomplete history");
		await expectNoClaimOfNoHistory(page);
		// Recently played isn't saved at start-up either.
		await page.waitForTimeout(1_000);
		expect(await saves(desktop)).toBe(0);
		desktop.history.setCorrupt("me", false);
		await page.getByRole("button", { name: "Try again" }).click();
		await expect(page.getByRole("alert").filter({ hasText: "couldn't be opened" })).toHaveCount(0);
		await page.getByRole("button", { name: "Save new plays now" }).click();
		await expect.poll(() => added(before, stored(desktop)).length).toBeGreaterThan(0);
		await expectShowsStored(page, desktop);
	});

	test("a save of new plays that fails is made by the next one, once", async ({ page }) => {
		const before = saved(60);
		const desktop = await fakeDesktop(page, {
			history: { me: before },
			faults: { history_apply: { error: "The disk is full (database or disk is full).", times: 1 } },
		});
		await mockSpotify(page);
		await page.goto("/streams");
		await expect.poll(() => saves(desktop)).toBe(1);
		expect(stored(desktop)).toEqual(before);
		await expect(page.getByText(/^Couldn't save new plays: The disk is full/)).toBeVisible();
		await page.getByRole("button", { name: "Save new plays now" }).click();
		await expect.poll(() => added(before, stored(desktop)).length).toBe(50);
		expect(added(before, stored(desktop)).every(synced)).toBe(true);
		await expectShowsStored(page, desktop);
	});

	test("a slow save of new plays: asked again meanwhile, the plays are saved once", async ({ page }) => {
		const before = saved(60);
		const desktop = await fakeDesktop(page, {
			history: { me: before },
			faults: { history_apply: { delayMs: 6_000, times: 1 } },
		});
		await mockSpotify(page);
		await page.goto("/streams");
		await expect(page.getByRole("status").filter({ hasText: "Saving new plays…" })).toBeVisible();
		await openPage(page, "Import history");
		await expect(page.getByRole("button", { name: "Save new plays now" })).toBeDisabled();
		await expect.poll(() => added(before, stored(desktop)).length, { timeout: 15_000 }).toBe(50);
		await page.getByRole("button", { name: "Save new plays now" }).click();
		await expect(page.getByText("You're up to date")).toBeVisible();
		expect(added(before, stored(desktop)).length).toBe(50);
		await expectShowsStored(page, desktop);
	});

	test("an import whose save fails changes nothing, and importing again works", async ({ page }) => {
		const before = saved(40);
		const desktop = await fakeDesktop(page, { history: { me: before } });
		await mockSpotify(page);
		await page.goto("/import");
		await expect.poll(() => added(before, stored(desktop)).length).toBe(50);
		const withSynced = stored(desktop);
		await desktop.setFault("history_apply", {
			error: "The history database file can't be written to (attempt to write a readonly database).",
			times: 1,
		});
		await page.locator('input[type="file"]').setInputFiles(exportFile(500));
		await expect(page.getByRole("alert")).toContainText("can't be written to");
		expect(stored(desktop)).toEqual(withSynced);
		await page.locator('input[type="file"]').setInputFiles(exportFile(500));
		await expect(page.getByRole("heading", { name: "Import complete" })).toBeVisible();
		const fresh = added(withSynced, stored(desktop));
		expect(fresh).toHaveLength(500);
		expect(fresh.every(imported)).toBe(true);
		await expectShowsStored(page, desktop);
	});

	test("a slow import save finishes, and the plays synced meanwhile are kept too", async ({ page }) => {
		const before = saved(40);
		const desktop = await fakeDesktop(page, { history: { me: before } });
		await mockSpotify(page);
		await page.goto("/import");
		await expect.poll(() => added(before, stored(desktop)).length).toBe(50);
		await desktop.setFault("history_apply", { delayMs: 6_000, times: 1 });
		await page.locator('input[type="file"]').setInputFiles(exportFile(500));
		await expect(page.getByText("Reading your export…")).toBeVisible();
		await page.getByRole("button", { name: "Save new plays now" }).click();
		await expect(page.getByRole("heading", { name: "Import complete" })).toBeVisible({ timeout: 15_000 });
		const fresh = added(before, stored(desktop));
		expect(fresh.filter(imported)).toHaveLength(500);
		expect(fresh.filter((r) => !imported(r)).every(synced)).toBe(true);
		await expectShowsStored(page, desktop);
	});

	test("reloading while new plays are being saved: the history is the one before or after, whole", async ({ page }) => {
		const before = saved(60);
		const desktop = await fakeDesktop(page, {
			history: { me: before },
			faults: { history_apply: { delayMs: 4_000, times: 1 } },
		});
		await mockSpotify(page);
		await page.goto("/streams");
		await expect(page.getByRole("status").filter({ hasText: "Saving new plays…" })).toBeVisible();
		await page.reload();
		await expect.poll(() => added(before, stored(desktop)).length).toBe(50);
		expect(added(before, stored(desktop)).every(synced)).toBe(true);
		await expectShowsStored(page, desktop);
	});

	test("reloading part-way through saving a large import in parts leaves the history as it was, and importing again saves all of it", async ({
		page,
	}) => {
		test.setTimeout(120_000);
		// Only an account's first history is saved in parts.
		const desktop = await fakeDesktop(page);
		await mockSpotify(page, { empty: true });
		await page.goto("/import");
		await desktop.setFault("history_stage", { delayMs: 3_000 });
		const big = exportFile(120_000);
		await page.locator('input[type="file"]').setInputFiles(big);
		await expect
			.poll(async () => (await argsOf(desktop, "history_stage")).length, { timeout: 60_000 })
			.toBeGreaterThanOrEqual(2);
		await page.reload();
		await expect(page.getByRole("heading", { level: 1, name: "Import your listening history" })).toBeVisible();
		await page.waitForTimeout(4_000);
		expect(desktop.history.plays("me")).toBeNull();
		await desktop.setFault("history_stage", null);
		await page.locator('input[type="file"]').setInputFiles(big);
		await expect(page.getByRole("heading", { name: "Import complete" })).toBeVisible({ timeout: 60_000 });
		expect(stored(desktop)).toHaveLength(120_000);
		expect(stored(desktop).every(imported)).toBe(true);
		await expectShowsStored(page, desktop);
	});

	test("erasing everything while new plays arrive leaves none of them behind", async ({ page }) => {
		const desktop = await fakeDesktop(page, {
			history: { me: saved(50) },
			// What was kept of an export takes its time to go.
			faults: { account_data_delete: { delayMs: 1_500 } },
		});
		const spotify = await mockSpotify(page);
		await page.goto("/settings");
		await expect.poll(() => stored(desktop).length).toBeGreaterThan(50);
		await page.getByRole("button", { name: "Sign out and erase data" }).click();
		await page.getByRole("dialog").getByRole("button", { name: "Erase and sign out" }).click();
		await expect.poll(async () => (await argsOf(desktop, "account_data_delete")).length).toBe(1);
		// Back at the window, Statsify asks for the latest plays.
		const syncs = () => spotify.requests.filter((r) => r.path.startsWith("/me/player/recently-played")).length;
		const before = syncs();
		await setVisible(page, false);
		await setVisible(page, true);
		await expect.poll(syncs).toBeGreaterThan(before);
		await expect(page.getByRole("button", { name: "Explore the demo" })).toBeVisible();
		expect(stored(desktop)).toEqual([]);
	});
});
