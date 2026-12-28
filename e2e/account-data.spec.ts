/** What else a Spotify export holds: offered on the Import page, kept part by part, and taken back. */
import { expect, test, type Page } from "@playwright/test";
import { fakeDesktop } from "./fake-desktop";
import { accountDataFiles, accountDataZip, SECRET, zipExport } from "./fake-export";
import { enterDemo, noSeriousA11y, trackErrors } from "./helpers";
import { mockSpotify } from "./mock-spotify";

const main = (page: Page) => page.getByRole("main");
const card = (page: Page, name: string | RegExp) => main(page).getByRole("region", { name });
const offer = (page: Page) => card(page, "Also in your export");
const kept = (page: Page) => card(page, "Kept from your export");
const parts = (page: Page) => kept(page).getByRole("button", { name: /^Remove (?!all)/ });
const go = (page: Page, name: string) =>
	page.getByRole("navigation", { name: "Main" }).getByRole("link", { name, exact: true }).click();

const zip = (bytes: Uint8Array<ArrayBuffer>) => ({
	name: "my_spotify_data.zip",
	mimeType: "application/zip",
	buffer: Buffer.from(bytes),
});
async function importZip(page: Page, bytes = accountDataZip()): Promise<void> {
	await expect(main(page).getByRole("button", { name: "Choose files" })).toBeEnabled();
	await page.locator('input[type="file"]').setInputFiles(zip(bytes));
}
/** The export's files without its plays. */
const withoutPlays = () =>
	Object.fromEntries(Object.entries(accountDataFiles()).filter(([name]) => !name.startsWith("StreamingHistory")));

const noSidewaysScroll = async (page: Page) =>
	expect(await main(page).evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);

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

	// The same export again: it says what it would replace, and what was left out can still be chosen.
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

	// The history and what was kept go one without the other.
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
	let arrive = () => undefined as void;
	const held = new Promise<void>((resolve) => (arrive = resolve));
	await page.route("**/import.worker-*.js", async (route) => {
		await held;
		return route.continue();
	});
	await page.goto("/import");
	await importZip(page);
	await expect(page.getByRole("status").filter({ hasText: "Reading your export…" })).toBeVisible();
	await go(page, "Overview");
	// Only once the Import page has gone: while it shows, the toast has no need of "Choose".
	await expect(page.getByRole("heading", { level: 1, name: /Test/ })).toBeVisible();
	arrive();
	await expect(page.getByText("Imported 2 plays", { exact: true })).toBeVisible();
	await page.getByRole("button", { name: "Choose", exact: true }).click();
	await expect(page).toHaveURL(/\/import$/);
	await offer(page).getByRole("checkbox", { name: "Searches" }).uncheck();

	await go(page, "Overview");
	await expect(page.getByRole("heading", { level: 1, name: /Test/ })).toBeVisible();
	await go(page, "Import history");
	// Its results were seen; the question is still open, as it was left.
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
	// Nothing about plays: there were none.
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
	// Another import still waiting for an answer when the account signs out.
	await importZip(page);
	await expect(offer(page)).toBeVisible();
	const signOutAndInAs = async (id: string) => {
		await page.getByRole("button", { name: "Account", exact: true }).click();
		await page.getByRole("menuitem", { name: "Sign out" }).click();
		await expect(page.getByRole("button", { name: "Explore the demo" })).toBeVisible();
		spotify.switchAccount(id);
		await page.evaluate((login) => {
			const tokens = { accessToken: login, refreshToken: login, expiresAt: Date.now() + 3_600_000, scope: "", login };
			localStorage.setItem("ss.auth", JSON.stringify(tokens));
		}, id);
		await page.goto("/import");
		await expect(main(page).getByRole("button", { name: "Choose files" })).toBeEnabled();
	};
	await signOutAndInAs("someone-else");
	await expect(kept(page)).toHaveCount(0);
	await expect(card(page, "In your export")).toHaveCount(0);

	await signOutAndInAs("me");
	await expect(parts(page)).toHaveCount(9);
	await go(page, "Settings");
	await main(page).getByRole("link", { name: "Manage" }).click();
	await expect(parts(page)).toHaveCount(9);
	await go(page, "Settings");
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
	await (await chooser).setFiles(zip(accountDataZip()));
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
	await kept(page).getByRole("button", { name: "Remove Playlists" }).focus();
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
	await noSidewaysScroll(page);
	await noSeriousA11y(page, "offer");
	await offer(page).getByRole("button", { name: "Keep all 9 parts" }).click();
	await expect(parts(page)).toHaveCount(9);
	await noSidewaysScroll(page);
	await noSeriousA11y(page, "kept");
	expect(errors).toEqual([]);
});

test("choosing and what was kept fit a 320 px phone", async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 568 });
	await mockSpotify(page, { empty: true });
	await page.goto("/import");
	await importZip(page);
	await expect(offer(page)).toBeVisible();
	await noSidewaysScroll(page);
	await offer(page).getByRole("button", { name: "Keep all 9 parts" }).click();
	await expect(parts(page)).toHaveCount(9);
	await noSidewaysScroll(page);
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
