import { expect, test, type Page } from "@playwright/test";
import { fakeDesktop } from "./fake-desktop";
import { accountDataFiles, accountDataZip, SECRET, zipExport } from "./fake-export";
import {
	enterDemo,
	holdAnswers,
	noSeriousA11y,
	openPage,
	sidewaysScroll,
	storeSignIn,
	trackErrors,
	zipFile,
} from "./helpers";
import { mockSpotify } from "./mock-spotify";

/** What else a Spotify export holds: offered on the Import page, kept part by part, and taken back. */

const main = (page: Page) => page.getByRole("main");
const card = (page: Page, name: string | RegExp) => main(page).getByRole("region", { name });
const offer = (page: Page) => card(page, "Also in your export");
const kept = (page: Page) => card(page, "Kept from your export");
const parts = (page: Page) => kept(page).getByRole("button", { name: /^Remove (?!all)/ });

async function importZip(page: Page, bytes = accountDataZip()): Promise<void> {
	await expect(main(page).getByRole("button", { name: "Choose files" })).toBeEnabled();
	await page.locator('input[type="file"]').setInputFiles(zipFile(bytes));
}
/** The export's files without its plays. */
const withoutPlays = () =>
	Object.fromEntries(Object.entries(accountDataFiles()).filter(([name]) => !name.startsWith("StreamingHistory")));

test("choose what to keep from an export: a subset, after a reload, removed, brought back and imported again", async ({
	page,
}) => {
	const errors = trackErrors(page);
	await mockSpotify(page, { empty: true });
	await page.goto("/import");
	await expect(kept(page)).toHaveCount(0);
	await importZip(page);
	await expect(card(page, "Import complete")).toContainText("StreamingHistory_music_0.json");
	await card(page, "Import complete").getByRole("button", { name: "Choose what to keep" }).click();
	await expect(offer(page)).toBeFocused();
	await expect(offer(page).getByRole("checkbox")).toHaveCount(9);
	await expect(offer(page).getByRole("checkbox", { name: "Saved library" })).toHaveAccessibleDescription(
		/^40 songs, 6 albums, 5 artists, 1 podcast, 1 episode, 1 hidden song, 1 hidden artist/,
	);
	await expect(offer(page)).toContainText("Left unopened: payments, messages,");
	await expect(offer(page)).not.toContainText("replaces what you kept before");
	expect(await page.content()).not.toContain(SECRET);

	for (const name of ["Searches", "Ad interests"]) await offer(page).getByRole("checkbox", { name }).uncheck();
	await offer(page).getByRole("button", { name: "Keep 7 parts" }).click();
	const done = card(page, "Kept 7 parts of your export");
	await expect(done).toBeFocused();
	await expect(done).toBeInViewport({ ratio: 1 });
	await expect(done.getByRole("link", { name: "See it in Insights" })).toHaveAttribute("href", "/insights?tab=export");

	await page.reload();
	await expect(parts(page)).toHaveCount(7);
	await expect(kept(page)).not.toContainText("Searches");
	await expect(offer(page)).toHaveCount(0);

	await kept(page).getByRole("button", { name: "Remove Playlists" }).click();
	await expect(parts(page)).toHaveCount(6);
	await expect(page.getByText("Removed Playlists")).toBeVisible();
	await page.getByRole("button", { name: "Undo" }).click();
	await expect(parts(page)).toHaveCount(7);
	await kept(page).getByRole("button", { name: "Remove Taste profile" }).click();
	await expect(parts(page)).toHaveCount(6);

	await importZip(page);
	await expect(offer(page)).toContainText(
		"Keeping Saved library or Playlists replaces what you kept before. If this export is the older one, untick them.",
	);
	await expect(offer(page).getByRole("checkbox", { name: "Playlists" })).toHaveAccessibleDescription(
		/Replaces what you kept on /,
	);
	await expect(offer(page).getByRole("checkbox", { name: "Searches" })).not.toHaveAccessibleDescription(/you kept on/);
	await offer(page).getByRole("button", { name: "Keep all 9 parts" }).click();
	await expect(parts(page)).toHaveCount(9);

	await main(page).getByRole("button", { name: "Delete history" }).click();
	const dialog = page.getByRole("dialog");
	await expect(dialog).toContainText("What you kept from your export stays");
	await dialog.getByRole("button", { name: "Delete", exact: true }).click();
	await expect(page.getByText("History deleted")).toBeVisible();
	await expect(parts(page)).toHaveCount(9);
	await kept(page).getByRole("button", { name: "Remove all" }).click();
	await dialog.getByRole("button", { name: "Remove all" }).click();
	await expect(kept(page)).toHaveCount(0);
	await page.reload();
	await expect(main(page).getByRole("button", { name: "Choose files" })).toBeEnabled();
	await expect(kept(page)).toHaveCount(0);
	expect(errors).toEqual([]);
});

test("a part goes once however it's clicked, and the page no longer says it was kept", async ({ page }) => {
	const errors = trackErrors(page);
	await mockSpotify(page, { empty: true });
	await page.goto("/import");
	await importZip(page);
	await offer(page).getByRole("button", { name: "Keep all 9 parts" }).click();
	await expect(parts(page)).toHaveCount(9);
	await kept(page).getByRole("button", { name: "Remove Playlists" }).dblclick({ delay: 30 });
	await expect(card(page, "Kept 8 parts of your export")).toBeVisible();
	await expect(page.getByText("Removed Playlists")).toHaveCount(1);
	// Held down, Enter removes the part it was pressed on, not those that take its place.
	await kept(page).getByRole("button", { name: "Remove Saved library" }).focus();
	for (let i = 0; i < 3; i++) await page.keyboard.down("Enter");
	await page.keyboard.up("Enter");
	await expect(page.getByText("Removed Saved library")).toHaveCount(1);
	await expect(kept(page).getByRole("button", { name: "Remove Searches" })).toBeFocused();
	// Any sooner, it would count as Enter pressed twice.
	await page.waitForTimeout(600);
	for (let i = 0; i < 3; i++) await page.keyboard.down("Enter");
	await page.keyboard.up("Enter");
	await expect(parts(page)).toHaveCount(6);
	await expect(card(page, "Kept 6 parts of your export")).not.toContainText("Playlists");
	await kept(page).getByRole("button", { name: "Remove all" }).click();
	await page.getByRole("dialog").getByRole("button", { name: "Remove all" }).click();
	await expect(kept(page)).toHaveCount(0);
	await expect(card(page, /^Kept \d/)).toHaveCount(0);
	expect(errors).toEqual([]);
});

test("the demo keeps an export's parts with its sample", async ({ page }) => {
	const errors = trackErrors(page);
	await enterDemo(page, "/import");
	await expect(parts(page)).toHaveCount(9);
	await importZip(page);
	await offer(page).getByRole("button", { name: "Untick all" }).click();
	await expect(offer(page).getByRole("button", { name: "Keep 0 parts" })).toBeDisabled();
	await offer(page).getByRole("checkbox", { name: "Saved library" }).check();
	await offer(page).getByRole("button", { name: "Keep 1 part" }).click();
	await expect(card(page, "Kept 1 part of your export")).toBeFocused();
	await page.reload();
	await expect(parts(page)).toHaveCount(9);
	await expect(kept(page).getByRole("listitem").filter({ hasText: "Saved library" })).toContainText(
		"40 songs, 6 albums",
	);
	expect(errors).toEqual([]);
});

test("an offer waits on every page until it's answered, and a toast leads back to it", async ({ page }) => {
	await mockSpotify(page, { empty: true });
	const arrive = await holdAnswers(page, "**/import.worker-*.js");
	await page.goto("/import");
	await importZip(page);
	await expect(page.getByRole("status").filter({ hasText: "Reading your export…" })).toBeVisible();
	await openPage(page, "Overview");
	// The toast has "Choose" only once the Import page has gone.
	await expect(page.getByRole("heading", { level: 1, name: /Test/ })).toBeVisible();
	arrive();
	await expect(page.getByText("Imported 2 plays", { exact: true })).toBeVisible();
	await page.getByRole("button", { name: "Choose", exact: true }).click();
	await expect(page).toHaveURL(/\/import$/);
	await offer(page).getByRole("checkbox", { name: "Searches" }).uncheck();

	await openPage(page, "Overview");
	await expect(page.getByRole("heading", { level: 1, name: /Test/ })).toBeVisible();
	await openPage(page, "Import history");
	const waiting = card(page, "In your export");
	await expect(waiting.getByRole("checkbox", { name: "Searches" })).not.toBeChecked();
	await expect(card(page, "Import complete")).toHaveCount(0);

	await waiting.getByRole("button", { name: "Not now" }).click();
	await expect(waiting).toHaveCount(0);
	await expect(kept(page)).toHaveCount(0);
	await page.getByRole("button", { name: "Undo" }).click();
	await expect(waiting.getByRole("button", { name: "Keep 8 parts" })).toBeVisible();
});

test("a full disk is said beside the button, and the choices are still there for another try", async ({ page }) => {
	await mockSpotify(page, { empty: true });
	await page.goto("/import");
	await importZip(page, zipExport(withoutPlays()));
	const found = card(page, "In your export");
	await expect(found).toBeInViewport();
	await expect(page.getByText("Found Saved library, Playlists and 7 more")).toBeVisible();
	await expect(main(page).getByRole("table")).toHaveCount(0);
	await found.getByRole("checkbox", { name: "Searches" }).uncheck();
	await page.evaluate(() => {
		const put = IDBObjectStore.prototype.put;
		IDBObjectStore.prototype.put = function (...args) {
			IDBObjectStore.prototype.put = put;
			throw new DOMException(`Not enough room for ${args.length}`, "QuotaExceededError");
		};
	});
	await found.getByRole("button", { name: "Keep 8 parts" }).click();
	await expect(found.getByRole("alert")).toContainText("Nothing was kept. Your browser has no room left");
	await expect(found.getByRole("checkbox", { name: "Searches" })).not.toBeChecked();
	await found.getByRole("button", { name: "Try again" }).click();
	await expect(card(page, "Kept 8 parts of your export")).toBeFocused();
	await expect(parts(page)).toHaveCount(8);
});

test("another account sees none of it, and erasing data on sign-out takes it too", async ({ page }) => {
	const spotify = await mockSpotify(page, { empty: true });
	await page.goto("/import");
	await importZip(page);
	await offer(page).getByRole("button", { name: "Keep all 9 parts" }).click();
	await expect(parts(page)).toHaveCount(9);
	// Still waiting for an answer when the account signs out.
	await importZip(page);
	await expect(offer(page)).toBeVisible();
	const signOutAndInAs = async (id: string) => {
		await page.getByRole("button", { name: "Account", exact: true }).click();
		await page.getByRole("menuitem", { name: "Sign out" }).click();
		await expect(page.getByRole("button", { name: "Explore the demo" })).toBeVisible();
		spotify.switchAccount(id);
		await storeSignIn(page, id);
		await page.goto("/import");
		await expect(main(page).getByRole("button", { name: "Choose files" })).toBeEnabled();
	};
	await signOutAndInAs("someone-else");
	await expect(kept(page)).toHaveCount(0);
	await expect(card(page, "In your export")).toHaveCount(0);

	await signOutAndInAs("me");
	await expect(parts(page)).toHaveCount(9);
	await openPage(page, "Settings");
	await main(page).getByRole("link", { name: "Manage" }).click();
	await expect(parts(page)).toHaveCount(9);
	await openPage(page, "Settings");
	await main(page).getByRole("button", { name: "Sign out and erase data" }).click();
	await page.getByRole("dialog").getByRole("button", { name: "Erase and sign out" }).click();
	await expect(page.getByRole("button", { name: "Explore the demo" })).toBeVisible();
	const left = await page.evaluate(
		() =>
			new Promise<unknown[]>((resolve) => {
				const open = indexedDB.open("ss.account-data");
				open.onsuccess = () => {
					const all = open.result.transaction("accounts").objectStore("accounts").getAllKeys();
					all.onsuccess = () => resolve(all.result);
				};
			}),
	);
	expect(left).toEqual([]);
});

test("the whole of it with the keyboard alone", async ({ page }) => {
	await mockSpotify(page, { empty: true });
	await page.goto("/import");
	const choose = main(page).getByRole("button", { name: "Choose files" });
	await expect(choose).toBeEnabled();
	const chooser = page.waitForEvent("filechooser");
	await choose.focus();
	await page.keyboard.press("Enter");
	await (await chooser).setFiles(zipFile(accountDataZip()));
	await expect(card(page, "Import complete")).toBeFocused();
	await page.keyboard.press("Tab");
	await expect(page.getByRole("link", { name: "See your insights" })).toBeFocused();
	await page.keyboard.press("Tab");
	await page.keyboard.press("Enter");
	await expect(offer(page)).toBeFocused();
	await page.keyboard.press("Tab");
	await expect(offer(page).getByRole("button", { name: "Untick all" })).toBeFocused();
	await page.keyboard.press("Tab");
	await page.keyboard.press("Space");
	await expect(offer(page).getByRole("checkbox", { name: "Saved library" })).not.toBeChecked();
	for (let i = 0; i < 9; i++) await page.keyboard.press("Tab");
	await expect(offer(page).getByRole("button", { name: "Keep 8 parts" })).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(card(page, "Kept 8 parts of your export")).toBeFocused();
	const remove = kept(page).getByRole("button", { name: "Remove Playlists" });
	while (!(await remove.evaluate((el) => el === document.activeElement))) await page.keyboard.press("Tab");
	await page.keyboard.press("Enter");
	await expect(kept(page).getByRole("button", { name: "Remove Searches" })).toBeFocused();
});

test("choosing and what was kept read well at every size [all sizes]", async ({ page }) => {
	const errors = trackErrors(page);
	await mockSpotify(page, { empty: true });
	await page.goto("/import");
	const files: Record<string, unknown> = { ...accountDataFiles(), "Playlist2.json": '{"playlists": [' };
	await importZip(page, zipExport(files));
	await expect(offer(page)).toContainText("Playlist2.json: Damaged or incomplete file");
	expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
	await noSeriousA11y(page, "offer");
	await offer(page).getByRole("button", { name: "Keep all 9 parts" }).click();
	await expect(parts(page)).toHaveCount(9);
	expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
	await noSeriousA11y(page, "kept");
	expect(errors).toEqual([]);
});

test("choosing and what was kept fit a 320 px phone", async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 568 });
	await mockSpotify(page, { empty: true });
	await page.goto("/import");
	await importZip(page);
	await expect(offer(page)).toBeVisible();
	expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
	await offer(page).getByRole("button", { name: "Keep all 9 parts" }).click();
	await expect(parts(page)).toHaveCount(9);
	expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
	await kept(page).getByRole("button", { name: "Remove all" }).click();
	const dialog = page.getByRole("dialog");
	expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
});

test("the desktop app keeps parts in its database, and says when it can't save or open them", async ({ page }) => {
	const errors = trackErrors(page);
	const desktop = await fakeDesktop(page);
	await mockSpotify(page, { empty: true });
	await page.goto("/import");
	await importZip(page);
	await desktop.setFault("account_data_save", { error: "The disk is full.", times: 1 });
	await offer(page).getByRole("button", { name: "Keep all 9 parts" }).click();
	await expect(offer(page).getByRole("alert")).toHaveText("Nothing was kept. The disk is full.");
	expect(desktop.accountData.size).toBe(0);
	await offer(page).getByRole("button", { name: "Try again" }).click();
	await expect(parts(page)).toHaveCount(9);
	const saved = JSON.parse(desktop.accountData.get("me")!) as { parts: Record<string, unknown> };
	expect(Object.keys(saved.parts)).toHaveLength(9);
	await page.reload();
	await expect(parts(page)).toHaveCount(9);

	await desktop.setFault("account_data_load", { error: "The database is locked by another program.", times: 1 });
	await page.reload();
	const alert = main(page).getByRole("alert").filter({ hasText: "What you kept from your export couldn't be opened." });
	await expect(alert).toContainText("The database is locked by another program.");
	await alert.getByRole("button", { name: "Try again" }).click();
	await expect(parts(page)).toHaveCount(9);
	await kept(page).getByRole("button", { name: "Remove all" }).click();
	await page.getByRole("dialog").getByRole("button", { name: "Remove all" }).click();
	await expect(kept(page)).toHaveCount(0);
	await expect.poll(() => desktop.accountData.size).toBe(0);
	expect(desktop.history.plays("me")).toHaveLength(2);
	expect(await desktop.unknown()).toEqual([]);
	expect(errors).toEqual([]);
});
