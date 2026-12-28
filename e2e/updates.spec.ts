import { expect, test, type Page } from "@playwright/test";
import { fakeDesktop, type FakeDesktopOptions } from "./fake-desktop";
import { accountDataZip, extendedHistoryZip } from "./fake-export";
import { enterDemo, noSeriousA11y, settled, trackErrors, zipFile } from "./helpers";
import { mockSpotify } from "./mock-spotify";

/**
 * New versions of the desktop app, against the fake desktop (`release`): offered, downloaded,
 * installed, skipped, refused. What the shell does with a real one (the signature, the files it
 * replaces) is tested in src-tauri.
 */

const NEXT = {
	version: "1.7.0",
	newer: true,
	notes: "New features\n- Statsify updates itself\n- A <b>bold</b> new thing\n\nBug fixes\n- The clock is right",
	published: Date.parse("2027-01-12T09:00:00Z"),
	method: "install",
};
const LATEST = { ...NEXT, version: "1.0.0", newer: false };
const HOUR = 3_600_000;

async function open(page: Page, path = "/", options: FakeDesktopOptions = {}, { signedIn = true } = {}) {
	await page.clock.install();
	const desktop = await fakeDesktop(page, { release: NEXT, ...options });
	// Keeps mockSpotify from storing a sign-in.
	if (!signedIn) await page.addInitScript(() => sessionStorage.setItem("mock-seeded", "1"));
	await mockSpotify(page);
	await page.goto(path);
	await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
	const asked = async (cmd: string) => (await desktop.calls()).filter((c) => c.cmd === cmd).length;
	return { desktop, asked };
}

/** Until the app has looked for a new version by itself. */
async function firstCheck(page: Page) {
	await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
	await page.clock.runFor(11_000);
}

const link = (page: Page) => page.getByRole("link", { name: "Update to 1.7.0" });
const opened = (page: Page) =>
	page.evaluate(() =>
		(window as unknown as { __tauriCalls: { cmd: string; args: { url?: string } }[] }).__tauriCalls
			.filter((c) => c.cmd === "plugin:opener|open_url")
			.map((c) => c.args.url),
	);

test("a new version is offered once, then downloaded, installed and started [all sizes]", async ({ page }) => {
	const errors = trackErrors(page);
	const { desktop, asked } = await open(page);
	expect(await asked("update_check")).toBe(0);
	await firstCheck(page);
	await expect(page.getByText("Statsify 1.7.0 is out")).toBeVisible();
	// By the link rather than the toast, which goes too.
	await link(page).click();
	await expect(page.getByRole("button", { name: "See what's new" })).toHaveCount(0);

	await expect(page.getByRole("heading", { level: 1, name: "Statsify 1.7.0 is out" })).toBeVisible();
	await expect(page.getByText("You have 1.0.0. This one was released January 12, 2027.")).toBeVisible();
	await expect(page.getByRole("heading", { name: "Bug fixes" })).toBeVisible();
	await expect(page.getByText("A <b>bold</b> new thing")).toBeVisible();
	await expect(link(page)).toHaveCount(0);
	await settled(page);
	await noSeriousA11y(page, "a new version");

	await page.getByRole("button", { name: "Update and restart" }).click();
	await expect(page.getByRole("progressbar", { name: "Downloading the update" })).toHaveAttribute(
		"aria-valuenow",
		"25",
	);
	await expect(page.getByText("10 of 40 MB")).toBeVisible();
	await noSeriousA11y(page, "an update downloading");
	// From a server that doesn't say how long the file is.
	await desktop.emit("update-progress", { received: 20_000_000, total: null });
	await expect(page.getByText("20 MB so far")).toBeVisible();
	expect(await asked("update_install")).toBe(0);
	await desktop.endDownload();
	await expect(page.getByRole("heading", { name: "Installing Statsify 1.7.0" })).toBeFocused();
	await expect.poll(() => asked("update_install")).toBe(1);
	expect(await desktop.unknown()).toEqual([]);
	expect(errors).toEqual([]);

	await page.goto("/");
	await firstCheck(page);
	await expect(link(page)).toBeVisible();
	await expect(page.getByText("Statsify 1.7.0 is out")).toHaveCount(0);
});

test("a download can be cancelled, and one that fails says why and can be tried again", async ({ page }) => {
	const { desktop, asked } = await open(page, "/updates");
	const update = page.getByRole("button", { name: "Update and restart" });
	await update.click();
	await page.getByRole("button", { name: "Cancel" }).click();
	await expect(update).toBeVisible();
	await expect(page.getByRole("alert")).toHaveCount(0);
	await expect(page.getByRole("heading", { name: "Statsify 1.7.0 is out" })).toBeFocused();

	const refusal = "The download isn't signed by Statsify's maker, so it wasn't installed.";
	await update.click();
	await desktop.endDownload(refusal);
	await expect(page.getByRole("alert")).toHaveText(refusal);
	await noSeriousA11y(page, "an update that failed");
	expect(await asked("update_install")).toBe(0);
	await page.getByRole("button", { name: "Download it yourself" }).click();
	await expect.poll(() => opened(page)).toEqual(["https://github.com/Kkkermit/Statsify/releases/tag/v1.7.0"]);

	const failure = "Statsify couldn't replace its own files (access denied).";
	await desktop.setFault("update_install", { error: failure, times: 1 });
	await update.click();
	await desktop.endDownload();
	await expect(page.getByRole("alert")).toHaveText(failure);
	await expect(update).toBeEnabled();
});

test("Cancel counts before the shell has started the download, and never leads to an install", async ({ page }) => {
	const { desktop, asked } = await open(page, "/updates");
	await desktop.setFault("update_download", { delayMs: 2_000 });
	await page.getByRole("button", { name: "Update and restart" }).click();
	await page.getByRole("button", { name: "Cancel" }).dblclick();
	expect(await asked("update_cancel")).toBe(0);
	await page.clock.runFor(2_100);
	await expect(page.getByRole("button", { name: "Update and restart" })).toBeVisible();
	expect(await asked("update_cancel")).toBeGreaterThan(0);
	expect(await asked("update_install")).toBe(0);
});

test("an update that fails while another page is open says so there", async ({ page }) => {
	const { desktop } = await open(page, "/updates");
	await page.getByRole("button", { name: "Update and restart" }).click();
	await expect(page.getByRole("progressbar")).toBeVisible();
	await page
		.getByRole("banner")
		.or(page.getByRole("navigation"))
		.getByRole("link", { name: "Settings" })
		.first()
		.click();
	await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
	await desktop.endDownload("The download was cut short. Check your connection and try again.");
	await expect(page.getByText("Statsify wasn't updated")).toBeVisible();
	await expect(page.getByText("The download was cut short.")).toBeVisible();
});

test("what the app has yet to save is saved before it closes to update", async ({ page }) => {
	const { desktop, asked } = await open(page, "/updates");
	await desktop.setFault("state_save", { delayMs: 300 });
	await page.getByRole("button", { name: "Update and restart" }).click();
	await expect(page.getByRole("progressbar")).toBeVisible();
	await page.keyboard.press("Control+=");
	await desktop.endDownload();
	await expect
		.poll(async () => {
			await page.clock.runFor(200);
			return asked("update_install");
		})
		.toBe(1);
	const saves = (await desktop.calls())
		.map((c) => c.cmd)
		.filter((cmd) => ["state_save", "update_install"].includes(cmd));
	expect(saves.at(-1)).toBe("update_install");
	expect(desktop.savedState.get("ss.settings")).toContain('"uiScale":1.05');
});

test("saves that never finish hold an update up for a while, not for good", async ({ page }) => {
	const { desktop, asked } = await open(page, "/updates");
	await desktop.setFault("state_save", { hang: true });
	await page.getByRole("button", { name: "Update and restart" }).click();
	await expect(page.getByRole("progressbar")).toBeVisible();
	await page.keyboard.press("Control+=");
	await desktop.endDownload();
	await expect(page.getByRole("heading", { name: "Installing Statsify 1.7.0" })).toBeVisible();
	await page.clock.runFor(31_000);
	await expect.poll(() => asked("update_install")).toBe(1);
});

test("an import under way isn't cut off, nor what's left to choose of an export forgotten unsaid", async ({ page }) => {
	const { desktop, asked } = await open(page, "/import");
	const files = page.locator('input[type="file"]');
	await desktop.setFault("history_apply", { hang: true });
	await files.setInputFiles(zipFile(extendedHistoryZip()));
	await expect.poll(() => asked("history_apply")).toBe(1);
	await firstCheck(page);
	await link(page).click();
	await page.getByRole("button", { name: "Update and restart" }).click();
	await expect(page.getByRole("progressbar")).toBeVisible();
	await desktop.endDownload();
	await expect(page.getByRole("heading", { name: "Installing Statsify 1.7.0" })).toBeVisible();
	await page.clock.runFor(31_000);
	await expect(page.getByRole("alert").filter({ hasText: "Your export is still being imported." })).toBeVisible();
	expect(await asked("update_install")).toBe(0);

	await desktop.setFault("history_apply", null);
	await page.goto("/import");
	await files.setInputFiles(zipFile(accountDataZip()));
	await expect(page.getByRole("button", { name: /^Keep / })).toBeVisible();
	await firstCheck(page);
	await link(page).click();
	await page.getByRole("link", { name: "Choose now" }).click();
	await page.getByRole("button", { name: /^Keep / }).click();
	await expect(page.getByText(/^Kept /).first()).toBeVisible();
	await link(page).click();
	await expect(page.getByRole("button", { name: "Update and restart" })).toBeVisible();
	await expect(page.getByRole("link", { name: "Choose now" })).toHaveCount(0);
});

test("a version can be skipped, for good, until the next one", async ({ page }) => {
	await open(page, "/updates");
	await page.getByRole("button", { name: "Skip this version" }).click();
	await expect(page.getByText("Skipped: you'll hear about the version after it.")).toBeVisible();
	await page.goto("/");
	await firstCheck(page);
	await expect(link(page)).toHaveCount(0);
	await page.goto("/updates");
	await page.getByRole("button", { name: "Offer it again" }).click();
	await page.goBack();
	await firstCheck(page);
	await expect(link(page)).toBeVisible();
});

test("copies that can't replace themselves lead to the download", async ({ page }) => {
	await open(page, "/updates", { os: "linux", release: { ...NEXT, method: "download" } });
	await expect(page.getByRole("button", { name: "Update and restart" })).toHaveCount(0);
	await page.getByRole("button", { name: "Download 1.7.0" }).click();
	await expect.poll(() => opened(page)).toEqual(["https://github.com/Kkkermit/Statsify/releases/tag/v1.7.0"]);
});

test("a Mac running from the disk image is told to move the app first", async ({ page }) => {
	await open(page, "/updates", { os: "macos", release: { ...NEXT, method: "move" } });
	await expect(page.getByText(/Drag it to your Applications folder/)).toBeVisible();
	await expect(page.getByRole("button", { name: "Update and restart" })).toHaveCount(0);
	await noSeriousA11y(page, "an app on its disk image");
});

test("nothing new, and GitHub out of reach, are said on the page only", async ({ page }) => {
	const unreachable = "Couldn't reach GitHub. Check your connection and try again.";
	const { desktop, asked } = await open(page, "/", {
		release: LATEST,
		faults: { update_check: { error: unreachable, times: 1 } },
	});
	await firstCheck(page);
	await expect.poll(() => asked("update_check")).toBe(1);
	await expect(page.getByText(unreachable)).toHaveCount(0);
	await expect(page.getByRole("link", { name: /^Update/ })).toHaveCount(0);

	await desktop.setFault("update_check", { error: unreachable, times: 1 });
	await page.goto("/updates");
	await expect(page.getByRole("alert")).toHaveText(unreachable);
	await page.getByRole("button", { name: "Try again" }).click();
	await expect(page.getByRole("heading", { name: "Statsify is up to date" })).toBeVisible();
	await expect(page.getByText("You have 1.0.0 · just checked")).toBeVisible();
	await expect(page.getByRole("heading", { name: "What's new in 1.0.0" })).toBeVisible();
	await noSeriousA11y(page, "an app that is up to date");
});

test("the automatic check comes back every few hours, and stops when it's turned off", async ({ page }) => {
	const { asked } = await open(page, "/settings", { release: LATEST });
	await firstCheck(page);
	await expect.poll(() => asked("update_check")).toBe(1);
	await page.clock.runFor(5 * HOUR);
	expect(await asked("update_check")).toBe(1);
	await page.clock.runFor(1.5 * HOUR);
	await expect.poll(() => asked("update_check")).toBe(2);
	const setting = page.getByRole("switch", { name: "Check for updates" });
	await setting.click();
	await expect(setting).not.toBeChecked();
	await page.clock.runFor(7 * HOUR);
	expect(await asked("update_check")).toBe(2);
});

test("an automatic check that couldn't reach GitHub is made again within minutes", async ({ page }) => {
	const { asked } = await open(page, "/settings", {
		faults: { update_check: { error: "Couldn't reach GitHub.", times: 2 } },
	});
	await firstCheck(page);
	await expect.poll(() => asked("update_check")).toBe(1);
	await page.clock.runFor(HOUR / 5);
	await expect.poll(() => asked("update_check")).toBe(2);
	await expect(link(page)).toHaveCount(0);
	await page.clock.runFor(HOUR / 5);
	await expect(link(page)).toBeVisible();
	await page.clock.runFor(5 * HOUR);
	expect(await asked("update_check")).toBe(3);
});

test("after an update, the app says which version it is now", async ({ page }) => {
	await page.addInitScript(() => localStorage.setItem("ss.updates", JSON.stringify({ ran: "0.9.0" })));
	await open(page, "/", { release: LATEST });
	await firstCheck(page);
	await expect(page.getByText("Statsify is now 1.0.0")).toBeVisible();
	await page.getByRole("button", { name: "See what's new" }).click();
	await expect(page.getByRole("heading", { name: "What's new in 1.0.0" })).toBeVisible();
});

test("signed out, a new version can still be installed [all sizes]", async ({ page }) => {
	const { desktop, asked } = await open(page, "/", {}, { signedIn: false });
	await firstCheck(page);
	await link(page).click();
	await expect(page.getByRole("heading", { level: 1, name: "Statsify 1.7.0 is out" })).toBeFocused();
	await noSeriousA11y(page, "updating while signed out");
	await page.getByRole("button", { name: "Update and restart" }).click();
	await desktop.endDownload();
	await expect.poll(() => asked("update_install")).toBe(1);
	await page.getByRole("link", { name: "Back" }).click();
	await expect(page.getByRole("button", { name: "Connect Spotify" })).toBeVisible();
});

test("the demo never checks by itself", async ({ page }) => {
	await page.clock.install();
	const desktop = await fakeDesktop(page, { release: NEXT });
	await enterDemo(page);
	await firstCheck(page);
	await page.clock.runFor(HOUR);
	expect((await desktop.calls()).filter((c) => c.cmd === "update_check")).toEqual([]);
});

test("the web version has nothing to install", async ({ page }) => {
	await enterDemo(page, "/updates");
	await expect(page.getByText("The web version has nothing to install")).toBeVisible();
	await expect(page.getByRole("button", { name: "Get the desktop app" })).toBeVisible();
	await noSeriousA11y(page, "updates on the web");
});
