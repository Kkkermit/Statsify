import { expect, test, type Page } from "@playwright/test";
import { allDevices, fakeConnect, PHONE, THIS_PC, type ConnectOptions, type FakeConnect } from "./fake-connect";
import { argsOf, fakeDesktop, finishSignIn, openedUrls, type FakeDesktop, type LaunchBehaviour } from "./fake-desktop";
import { noSeriousA11y, openPage, playerBar, sidewaysScroll, storedJson, trackErrors, visit } from "./helpers";
import { mockSpotify, type Scenario } from "./mock-spotify";

/**
 * Starting Spotify hidden when there is nothing to play on, in the desktop app. The fake Spotify on this PC
 * comes online a few seconds after `spotify_launch_hidden`.
 */

interface SetupOptions {
	launch?: LaunchBehaviour;
	launchDelayMs?: number;
	connect?: ConnectOptions;
	scenario?: Scenario;
	path?: string;
	/** A clock that can be fast-forwarded. */
	clock?: boolean;
	/** false: the plain web build (no Tauri bridge). */
	desktop?: boolean;
}

interface Ctx {
	errors: string[];
	/** null in the web build (`desktop: false`). */
	desktop: FakeDesktop;
	connect: FakeConnect;
}

async function setup(page: Page, o: SetupOptions = {}): Promise<Ctx> {
	const errors = trackErrors(page);
	if (o.clock) await page.clock.install();
	const desktop = o.desktop === false ? null : await fakeDesktop(page, { launch: o.launch, launchDelayMs: o.launchDelayMs });
	await mockSpotify(page, { devices: allDevices(), ...o.scenario });
	const connect = await fakeConnect(page, desktop, o.connect);
	await visit(page, o.path);
	return { errors, desktop: desktop!, connect };
}

const playButton = (page: Page) => playerBar(page).getByRole("button", { name: "Play", exact: true });
const pauseButton = (page: Page) => playerBar(page).getByRole("button", { name: "Pause", exact: true });
const launchingStatus = (page: Page) => playerBar(page).getByRole("status").filter({ hasText: "Starting Spotify in the background" });
const banner = (page: Page) => playerBar(page).getByRole("alert");
const devicesButton = (page: Page) => playerBar(page).getByRole("button", { name: /^(Devices|Connect to a device|Playing on .+\. Change device)$/ });
const devicesDialog = (page: Page) => page.getByRole("dialog", { name: "Connect to a device" });
const startButton = (page: Page) => devicesDialog(page).getByRole("button", { name: "Start Spotify in the background" });

async function expectClean(ctx: Ctx) {
	expect(ctx.errors).toEqual([]);
	if (ctx.desktop) expect(await ctx.desktop.unknown()).toEqual([]);
}

const firstTransferAt = (connect: FakeConnect) => connect.requests.find((r) => r.method === "PUT" && r.path === "/me/player")?.at ?? null;

test.describe("Play with nothing to play on", () => {
	test("starts Spotify hidden, waits for it, moves playback there and plays [all sizes]", async ({ page }) => {
		const ctx = await setup(page);
		await playButton(page).click();
		await expect(launchingStatus(page)).toBeVisible();
		await expect(launchingStatus(page)).toHaveText("Starting Spotify in the background… It stays hidden in the tray.");
		await expect.poll(() => ctx.desktop.launches.length).toBe(1);
		expect(await sidewaysScroll(page)).toBeLessThanOrEqual(1);

		await expect(pauseButton(page)).toBeVisible({ timeout: 15_000 });
		await expect(launchingStatus(page)).toHaveCount(0);
		await expect(banner(page)).toHaveCount(0);
		expect(ctx.connect.transfers()).toEqual([{ device_ids: [THIS_PC.id], play: false }]);
		// The first had no device.
		const plays = ctx.connect.plays();
		expect(plays.map((p) => p.status)).toEqual([404, "mock"]);
		expect(plays[1].params.device_id).toBe(THIS_PC.id);
		// This PC is online about 3 s after the launch, and looked for once a second.
		const launchedAt = ctx.desktop.launches[0].at;
		const transferAt = firstTransferAt(ctx.connect)!;
		expect(transferAt - launchedAt).toBeGreaterThanOrEqual(2_900);
		expect(plays[1].at).toBeGreaterThanOrEqual(transferAt);
		const polls = ctx.connect.requests.filter((r) => r.path === "/me/player/devices" && r.at >= launchedAt && r.at <= transferAt).length;
		expect(polls).toBeGreaterThanOrEqual(3);
		expect(polls).toBeLessThanOrEqual(6);
		await expect(playerBar(page).getByText("Track 1", { exact: true }).filter({ visible: true })).toBeVisible();

		await pauseButton(page).click();
		await expect(playButton(page)).toBeVisible();
		await playButton(page).click();
		await expect(pauseButton(page)).toBeVisible();
		expect(ctx.desktop.launches.length).toBe(1);
		expect(ctx.connect.transfers().length).toBe(1);
		await expectClean(ctx);
	});

	test("when Spotify is already running on this PC, plays there without starting it", async ({ page }) => {
		const ctx = await setup(page, { connect: { online: [THIS_PC] } });
		await playButton(page).click();
		await expect(pauseButton(page)).toBeVisible();
		expect(ctx.desktop.launches).toEqual([]);
		expect(ctx.connect.transfers()).toEqual([{ device_ids: [THIS_PC.id], play: false }]);
		await expect(launchingStatus(page)).toHaveCount(0);
		await expectClean(ctx);
	});

	test("the Space key does the same", async ({ page }) => {
		const ctx = await setup(page);
		await page.keyboard.press("Space");
		await expect(launchingStatus(page)).toBeVisible();
		await expect(pauseButton(page)).toBeVisible({ timeout: 15_000 });
		expect(ctx.desktop.launches.length).toBe(1);
		expect(ctx.connect.transfers()).toEqual([{ device_ids: [THIS_PC.id], play: false }]);
		expect(ctx.connect.plays().at(-1)?.params.device_id).toBe(THIS_PC.id);
		await expectClean(ctx);
	});

	test("a song's play button does the same and plays that song", async ({ page }) => {
		const ctx = await setup(page, { path: "/top/tracks" });
		const song = playerBar(page).getByText("Track 2", { exact: true }).filter({ visible: true });
		await page.getByRole("button", { name: "Play Track 2", exact: true }).click();
		await expect(launchingStatus(page)).toBeVisible();
		// The song shows at once, before there is anything to play it on, and stays.
		await expect(song).toBeVisible();
		expect(ctx.connect.transfers()).toEqual([]);
		await expect(launchingStatus(page)).toBeHidden({ timeout: 15_000 });
		await expect(song).toBeVisible();
		await expect.poll(() => ctx.connect.plays().at(-1)?.params.device_id).toBe(THIS_PC.id);
		await expect(pauseButton(page)).toBeVisible();
		expect(ctx.desktop.launches.length).toBe(1);
		expect(ctx.connect.transfers()).toEqual([{ device_ids: [THIS_PC.id], play: false }]);
		const play = ctx.connect.plays().at(-1)!;
		expect(play.params.device_id).toBe(THIS_PC.id);
		expect((play.body as { offset: { uri: string } }).offset.uri).toBe("spotify:track:track1");
		expect((play.body as { uris: string[] }).uris).toContain("spotify:track:track1");
		await expectClean(ctx);
	});

	test("mashing Play five times starts Spotify once, then moves playback and plays once", async ({ page }) => {
		const ctx = await setup(page);
		for (let i = 0; i < 5; i++) await playButton(page).click();
		await expect(launchingStatus(page)).toBeVisible();
		await expect(pauseButton(page)).toBeVisible({ timeout: 15_000 });
		await page.waitForTimeout(1_500);
		expect(ctx.desktop.launches.length).toBe(1);
		expect({ transfers: ctx.connect.transfers().length, plays: ctx.connect.plays().filter((p) => p.status !== 404).length }).toEqual({ transfers: 1, plays: 1 });
		await expect(pauseButton(page)).toBeVisible();
		await expect(banner(page)).toHaveCount(0);
		await expectClean(ctx);
	});

	test("a slow launch command keeps the status up until Spotify is online", async ({ page }) => {
		const ctx = await setup(page, { launch: "slow", launchDelayMs: 2_000 });
		await playButton(page).click();
		await expect(launchingStatus(page)).toBeVisible();
		await expect(pauseButton(page)).toBeVisible({ timeout: 15_000 });
		await expect(launchingStatus(page)).toHaveCount(0);
		expect(ctx.desktop.launches.length).toBe(1);
		expect(ctx.connect.transfers()).toEqual([{ device_ids: [THIS_PC.id], play: false }]);
		await expectClean(ctx);
	});

	test("the tray's play/pause starts Spotify too, and then pauses it", async ({ page }) => {
		const ctx = await setup(page);
		await expect.poll(async () => (await argsOf<{ event: string }>(ctx.desktop, "plugin:event|listen")).map((a) => a.event)).toContain("tray-action");
		expect(await ctx.desktop.emit("tray-action", "play-pause")).toBe(1);
		await expect(launchingStatus(page)).toBeVisible();
		await expect(pauseButton(page)).toBeVisible({ timeout: 15_000 });
		expect(ctx.desktop.launches.length).toBe(1);
		await ctx.desktop.emit("tray-action", "play-pause");
		await expect(playButton(page)).toBeVisible();
		await expect.poll(() => ctx.connect.requests.some((r) => r.method === "PUT" && r.path === "/me/player/pause" && r.status === "mock")).toBe(true);
		await expect.poll(async () => (await argsOf<{ text: string }>(ctx.desktop, "set_tray_tooltip")).map((a) => a.text)).toContain("Track 1 · Artist 1");
		await expectClean(ctx);
	});

	test("keeps waiting while you move between pages", async ({ page }) => {
		const ctx = await setup(page, { connect: { pcOnlineAfterMs: 4_000 } });
		await playButton(page).click();
		await expect(launchingStatus(page)).toBeVisible();
		for (const name of ["Top charts", "Library", "Settings", "Overview"]) {
			await openPage(page, name);
			await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
		}
		await expect(pauseButton(page)).toBeVisible({ timeout: 15_000 });
		await expect(launchingStatus(page)).toHaveCount(0);
		expect(ctx.desktop.launches.length).toBe(1);
		expect(ctx.connect.transfers()).toEqual([{ device_ids: [THIS_PC.id], play: false }]);
		await expectClean(ctx);
	});

	test("signing out while it waits stops waiting and doesn't take over Spotify", async ({ page }) => {
		const ctx = await setup(page, { connect: { pcOnlineAfterMs: 2_500 } });
		await playButton(page).click();
		await expect(launchingStatus(page)).toBeVisible();
		await page.getByRole("button", { name: "Sign out" }).first().click();
		await expect(playerBar(page)).toHaveCount(0);
		await page.waitForTimeout(4_000);
		expect(ctx.connect.transfers()).toEqual([]);
		expect(ctx.connect.plays().filter((p) => p.status !== 404)).toEqual([]);
		expect(ctx.desktop.launches.length).toBe(1);
		await expectClean(ctx);
	});

	test("after signing out and back in during the wait, Play still works", async ({ page }) => {
		// The first session is still waiting for the 8 s answer when the second one presses Play. Joining
		// that cancelled wait would leave Play doing nothing.
		const ctx = await setup(page, { connect: { pcOnlineAfterMs: 7_000, slowDevicesAfterLaunch: { ms: 8_000, count: 1 } } });
		await playButton(page).click();
		await expect.poll(() => ctx.desktop.launches.length).toBe(1);
		await expect.poll(() => ctx.connect.requests.filter((r) => r.path === "/me/player/devices").length).toBe(2);
		await page.getByRole("button", { name: "Sign out" }).first().click();
		await page.getByRole("button", { name: "Connect Spotify" }).click();
		await expect.poll(() => openedUrls(ctx.desktop)).toHaveLength(1);
		await finishSignIn(ctx.desktop);
		await expect(playButton(page)).toBeVisible();
		await playButton(page).click();
		await expect(pauseButton(page)).toBeVisible({ timeout: 15_000 });
	});

	test("if Spotify quits soon after starting, Play starts it again", async ({ page }) => {
		// Without the 30 s between starts, which would leave Play waiting for an app that isn't running.
		const ctx = await setup(page);
		await playButton(page).click();
		await expect(pauseButton(page)).toBeVisible({ timeout: 15_000 });
		ctx.connect.setOnline(THIS_PC, false);
		await expect(playButton(page)).toBeVisible({ timeout: 10_000 });
		await playButton(page).click();
		await expect(launchingStatus(page)).toBeVisible();
		await expect.poll(() => ctx.desktop.launches.length, { timeout: 5_000 }).toBe(2);
	});
});

test.describe("when Spotify can't be started", () => {
	test("not installed: explains, offers Get Spotify and another device, and transfers nothing [all sizes]", async ({ page }) => {
		const ctx = await setup(page, { launch: "not_installed" });
		await playButton(page).click();
		const alert = banner(page);
		await expect(alert).toContainText("Spotify isn't installed on this PC, so there's nothing to play on.");
		await expect(launchingStatus(page)).toHaveCount(0);
		expect(ctx.desktop.launches.length).toBe(1);
		expect(ctx.connect.transfers()).toEqual([]);
		expect(await sidewaysScroll(page)).toBeLessThanOrEqual(1);
		await noSeriousA11y(page, "not installed banner");

		await alert.getByRole("button", { name: "Get Spotify" }).click();
		await expect.poll(() => openedUrls(ctx.desktop)).toEqual(["https://www.spotify.com/download/"]);
		await alert.getByRole("button", { name: "Choose another device" }).click();
		await expect(devicesDialog(page)).toBeVisible();
		await expect(devicesDialog(page).getByText(/no devices found/i)).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(devicesDialog(page)).toBeHidden();

		// A failed start can be tried again at once.
		await alert.getByRole("button", { name: "Dismiss" }).click();
		await expect(banner(page)).toHaveCount(0);
		await playButton(page).click();
		await expect(banner(page)).toContainText("Spotify isn't installed");
		expect(ctx.desktop.launches.length).toBe(2);
		expect(ctx.connect.transfers()).toEqual([]);
		await expectClean(ctx);
	});

	test("another launch error shows the no-device banner and transfers nothing", async ({ page }) => {
		const ctx = await setup(page, { launch: "error" });
		await playButton(page).click();
		const alert = banner(page);
		await expect(alert).toContainText("No active Spotify device.");
		await expect(alert.getByRole("button", { name: "Open Spotify" })).toBeVisible();
		await expect(alert.getByRole("button", { name: "Choose a device" })).toBeVisible();
		expect(ctx.desktop.launches.length).toBe(1);
		expect(ctx.connect.transfers()).toEqual([]);
		await expectClean(ctx);
	});

	test("never comes online: after the wait, says so and offers Open Spotify / Choose a device", async ({ page }) => {
		const ctx = await setup(page, { clock: true, connect: { pcOnlineAfterMs: null } });
		await playButton(page).click();
		await expect(launchingStatus(page)).toBeVisible();
		await expect.poll(() => ctx.desktop.launches.length).toBe(1);
		await page.clock.fastForward(10_000);
		await expect(launchingStatus(page)).toBeVisible();
		await page.clock.fastForward(16_000);
		const alert = banner(page);
		await expect(alert).toContainText("Spotify started but hasn't come online. If it's asking you to sign in, open it once.");
		await expect(launchingStatus(page)).toHaveCount(0);
		expect(ctx.connect.transfers()).toEqual([]);
		await noSeriousA11y(page, "hasn't come online banner");

		await alert.getByRole("button", { name: "Choose a device" }).click();
		await expect(devicesDialog(page)).toBeVisible();
		await page.keyboard.press("Escape");
		await alert.getByRole("button", { name: "Open Spotify" }).click();
		await expect.poll(() => openedUrls(ctx.desktop)).toEqual(["spotify:"]);
		ctx.connect.setOnline(THIS_PC, true);
		await expect.poll(() => ctx.connect.transfers(), { timeout: 15_000 }).toEqual([{ device_ids: [THIS_PC.id], play: false }]);
		expect(ctx.desktop.launches.length).toBe(1);
		await expectClean(ctx);
	});

	test("Play again within 30 s waits again without a second launch; later it launches again", async ({ page }) => {
		const ctx = await setup(page, { clock: true, connect: { pcOnlineAfterMs: null } });
		await playButton(page).click();
		await expect.poll(() => ctx.desktop.launches.length).toBe(1);
		await page.clock.fastForward(26_000);
		await expect(banner(page)).toContainText("hasn't come online");
		await playButton(page).click();
		await expect(launchingStatus(page)).toBeVisible();
		expect(ctx.desktop.launches.length).toBe(1);
		await page.clock.fastForward(26_000);
		await expect(banner(page)).toContainText("hasn't come online");
		await playButton(page).click();
		await expect.poll(() => ctx.desktop.launches.length).toBe(2);
		await expectClean(ctx);
	});

	test("the wait gives up after 25 s even if a devices request hangs", async ({ page }) => {
		const ctx = await setup(page, { clock: true, connect: { pcOnlineAfterMs: null, slowDevicesAfterLaunch: { ms: 120_000, count: 1 } } });
		await playButton(page).click();
		await expect.poll(() => ctx.desktop.launches.length).toBe(1);
		await expect.poll(() => ctx.connect.requests.filter((r) => r.path === "/me/player/devices").length).toBe(2);
		await page.clock.fastForward(30_000);
		await expect(launchingStatus(page)).toHaveCount(0, { timeout: 5_000 });
		await expect(banner(page)).toContainText("hasn't come online");
	});
});

test.describe("a phone is online but no computer", () => {
	test("Spotify is still started on this PC and plays there", async ({ page }) => {
		const ctx = await setup(page, { connect: { online: [PHONE] } });
		await playButton(page).click();
		await expect(launchingStatus(page)).toBeVisible();
		await expect(pauseButton(page)).toBeVisible({ timeout: 15_000 });
		expect(ctx.desktop.launches.length).toBe(1);
		expect(ctx.connect.transfers()).toEqual([{ device_ids: [THIS_PC.id], play: false }]);
		expect(ctx.connect.plays().at(-1)?.params.device_id).toBe(THIS_PC.id);
		await expectClean(ctx);
	});

	test("if Spotify isn't installed, it falls back to the phone without a banner", async ({ page }) => {
		const ctx = await setup(page, { launch: "not_installed", connect: { online: [PHONE] } });
		await playButton(page).click();
		await expect(pauseButton(page)).toBeVisible();
		expect(ctx.desktop.launches.length).toBe(1);
		expect(ctx.connect.transfers()).toEqual([{ device_ids: [PHONE.id], play: false }]);
		expect(ctx.connect.plays().at(-1)?.params.device_id).toBe(PHONE.id);
		await expect(banner(page)).toHaveCount(0);
		await expectClean(ctx);
	});

	test("if Spotify never comes online, it falls back to the phone after the wait", async ({ page }) => {
		const ctx = await setup(page, { clock: true, connect: { online: [PHONE], pcOnlineAfterMs: null } });
		await playButton(page).click();
		await expect.poll(() => ctx.desktop.launches.length).toBe(1);
		expect(ctx.connect.transfers()).toEqual([]);
		await page.clock.fastForward(26_000);
		await expect(pauseButton(page)).toBeVisible();
		expect(ctx.connect.transfers()).toEqual([{ device_ids: [PHONE.id], play: false }]);
		await expect(banner(page)).toHaveCount(0);
		await expectClean(ctx);
	});
});

test.describe("devices dialog", () => {
	test("Start Spotify in the background launches, moves playback without playing, and closes [all sizes]", async ({ page }) => {
		const ctx = await setup(page);
		await devicesButton(page).click();
		const dialog = devicesDialog(page);
		await expect(dialog).toBeVisible();
		await expect(dialog.getByText("No devices found. Start Spotify on this PC in the background, or open it on your phone or speaker and refresh.")).toBeVisible();
		await expect(dialog.getByRole("button", { name: "Play in this browser" })).toHaveCount(0);
		await startButton(page).click();
		const busy = dialog.getByRole("button", { name: "Starting Spotify…" });
		await expect(busy).toBeDisabled();
		await noSeriousA11y(page, "devices dialog while starting");
		await expect(dialog).toBeHidden({ timeout: 15_000 });
		expect(ctx.desktop.launches.length).toBe(1);
		expect(ctx.connect.transfers()).toEqual([{ device_ids: [THIS_PC.id], play: false }]);
		expect(ctx.connect.plays()).toEqual([]);
		await expect(playButton(page)).toBeVisible();
		await expect(launchingStatus(page)).toHaveCount(0);
		await expect(banner(page)).toHaveCount(0);
		await expectClean(ctx);
	});

	test("while Play is starting Spotify, the dialog's button shows it's busy and shares the launch", async ({ page }) => {
		const ctx = await setup(page, { connect: { pcOnlineAfterMs: 3_000 } });
		await playButton(page).click();
		await expect(launchingStatus(page)).toBeVisible();
		await devicesButton(page).click();
		await expect(devicesDialog(page).getByRole("button", { name: "Starting Spotify…" })).toBeDisabled();
		await expect(pauseButton(page)).toBeAttached({ timeout: 15_000 });
		expect(ctx.desktop.launches.length).toBe(1);
		await expectClean(ctx);
	});

	test("if Spotify isn't installed, the dialog itself says so", async ({ page }) => {
		// The dialog covers the banner.
		await setup(page, { launch: "not_installed" });
		await devicesButton(page).click();
		await startButton(page).click();
		await expect(devicesDialog(page).getByText(/isn't installed/i)).toBeVisible({ timeout: 3_000 });
		await expect(devicesDialog(page).getByRole("button", { name: "Starting Spotify…" })).toHaveCount(0);
		await expect(startButton(page)).toHaveCount(0);
		await expect(devicesDialog(page).getByText(/no devices found/i)).not.toContainText("in the background");
	});

	test("with Spotify already online on this PC, the button doesn't start it a second time", async ({ page }) => {
		// A second Spotify.exe can bring the first one's window to the front on Windows.
		const ctx = await setup(page, { connect: { online: [THIS_PC] } });
		await devicesButton(page).click();
		const pc = devicesDialog(page).getByRole("button", { name: new RegExp(THIS_PC.name) });
		await expect(pc).toBeVisible();
		if (await startButton(page).isVisible()) await startButton(page).click();
		else await pc.click();
		await expect(devicesDialog(page)).toBeHidden({ timeout: 10_000 });
		await expect.poll(() => ctx.connect.transfers().map((t) => t.device_ids[0])).toEqual([THIS_PC.id]);
		expect(ctx.desktop.launches).toEqual([]);
	});
});

test.describe("setting", () => {
	test("is on by default in Settings; off, Play says there is no device", async ({ page }) => {
		const ctx = await setup(page, { path: "/settings" });
		const toggle = page.getByRole("switch", { name: "Start Spotify in the background" });
		await expect(toggle).toHaveAttribute("aria-checked", "true");
		await expect(toggle).toHaveAccessibleDescription(
			"When you press Play and nothing is playing on this PC, Statsify starts the Spotify app hidden in the tray and plays there. You never need to open Spotify's window. Spotify must be installed and signed in.",
		);
		await toggle.click();
		await expect(toggle).toHaveAttribute("aria-checked", "false");
		expect((await storedJson(page, "ss.settings")).state.startSpotifyHidden).toBe(false);

		await openPage(page, "Overview");
		await playButton(page).click();
		const alert = banner(page);
		await expect(alert).toContainText("No active Spotify device.");
		await expect(alert.getByRole("button", { name: "Open Spotify" })).toBeVisible();
		await expect(alert.getByRole("button", { name: "Choose a device" })).toBeVisible();
		await expect(launchingStatus(page)).toHaveCount(0);
		await alert.getByRole("button", { name: "Choose a device" }).click();
		await expect(devicesDialog(page)).toBeVisible();
		await expect(startButton(page)).toHaveCount(0);
		await expect(devicesDialog(page).getByRole("button", { name: "Open the Spotify app" })).toBeVisible();
		await page.keyboard.press("Escape");

		await page.goto("/settings");
		await expect(toggle).toHaveAttribute("aria-checked", "false");
		await toggle.click();
		await openPage(page, "Overview");
		await playButton(page).click();
		await expect(pauseButton(page)).toBeVisible({ timeout: 15_000 });
		expect(ctx.desktop.launches.length).toBe(1);
		await expectClean(ctx);
	});

	test("off: Play never starts Spotify", async ({ page }) => {
		const ctx = await setup(page, { scenario: { settings: { startSpotifyHidden: false } } });
		await playButton(page).click();
		await expect(banner(page)).toContainText("No active Spotify device.");
		await page.waitForTimeout(1_500);
		expect(ctx.desktop.launches).toEqual([]);
		expect(ctx.connect.transfers()).toEqual([]);
		await expectClean(ctx);
	});

	test("off: the empty devices dialog doesn't point to a button it doesn't show", async ({ page }) => {
		await setup(page, { scenario: { settings: { startSpotifyHidden: false } } });
		await devicesButton(page).click();
		await expect(startButton(page)).toHaveCount(0);
		await expect(devicesDialog(page).getByText(/no devices found/i)).not.toContainText("in the background");
	});
});

test.describe("web build (no desktop bridge)", () => {
	test("never starts Spotify; the dialog offers Play in this browser instead [all sizes]", async ({ page }) => {
		const ctx = await setup(page, { desktop: false });
		// IS_DESKTOP is read once, so a bridge that shows up later isn't used either.
		await page.evaluate(() => {
			const w = window as unknown as Record<string, unknown>;
			const calls: string[] = [];
			w.__lateCalls = calls;
			w.__TAURI_INTERNALS__ = {
				invoke: (cmd: string) => {
					calls.push(cmd);
					return Promise.reject(new Error("no"));
				},
				transformCallback: () => 0,
				metadata: { currentWindow: { label: "main" }, currentWebview: { windowLabel: "main", label: "main" } },
			};
		});
		await playButton(page).click();
		const alert = banner(page);
		await expect(alert).toContainText("No active Spotify device.");
		await expect(launchingStatus(page)).toHaveCount(0);
		expect(ctx.connect.transfers()).toEqual([]);

		await alert.getByRole("button", { name: "Choose a device" }).click();
		const dialog = devicesDialog(page);
		await expect(dialog.getByText("No devices found. Open Spotify on your PC, phone or speaker, then refresh.")).toBeVisible();
		await expect(dialog.getByRole("button", { name: "Play in this browser" })).toBeVisible();
		await expect(startButton(page)).toHaveCount(0);
		await page.keyboard.press("Escape");
		expect(await page.evaluate(() => (window as unknown as { __lateCalls: string[] }).__lateCalls)).toEqual([]);

		await page.goto("/settings");
		await expect(page.getByRole("switch", { name: "Resume songs where they stopped" })).toBeVisible();
		await expect(page.getByRole("switch", { name: "Start Spotify in the background" })).toHaveCount(0);
		expect(ctx.errors).toEqual([]);
	});
});

test.describe("accessibility", () => {
	test("the starting status is a polite status, announced, and passes axe [all sizes]", async ({ page }) => {
		const ctx = await setup(page, { connect: { pcOnlineAfterMs: null } });
		await playButton(page).click();
		const status = launchingStatus(page);
		await expect(status).toBeVisible();
		await expect(page.locator('[aria-live="polite"][aria-atomic="true"]')).toHaveText("Starting Spotify in the background");
		await noSeriousA11y(page, "starting status");
		await expect(banner(page)).toHaveCount(0);
		await expectClean(ctx);
	});
});
