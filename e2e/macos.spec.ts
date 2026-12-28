import { expect, test, type Page } from "@playwright/test";
import { fakeDesktop, type FakeDesktop } from "./fake-desktop";
import {
	box,
	customiseBar,
	noSeriousA11y,
	openFullScreenPlayer,
	paintCanvas,
	playerBar,
	seedDemo,
	seedStorage,
	sidewaysScroll,
	startCustomising,
	trackErrors,
	visit,
	widgetNames,
} from "./helpers";
import { mockSpotify } from "./mock-spotify";

/**
 * The macOS app, whose window keeps the system's frame (src-tauri/tauri.macos.conf.json). How that frame
 * looks needs a Mac.
 */

/** Where macOS draws the traffic lights, with room around them: 12 px in, three 14 px buttons 6 px apart. */
const LIGHTS = { width: 80, height: 36 };

async function openMac(page: Page, settings: Record<string, unknown> = {}, path = "/") {
	const desktop = await fakeDesktop(page, { os: "macos" });
	await seedDemo(page, settings);
	await visit(page, path);
	return desktop;
}

/** The title bar: the only drag region that takes its whole subtree. */
const macBar = (page: Page) => page.locator('[data-tauri-drag-region="deep"]');

/** Whatever could take a click or focus under the traffic lights, from the top of the stack down. */
const controlsUnderLights = (page: Page) =>
	page.evaluate(({ width, height }) => {
		const interactive =
			'a[href], button, input, select, textarea, summary, [tabindex]:not([tabindex="-1"]), [role="button"], [role="link"], [role="switch"], [role="menuitem"]';
		const found = new Set<string>();
		for (let x = 0; x < width; x += 4) {
			for (let y = 0; y < height; y += 4) {
				for (const el of document.elementsFromPoint(x, y)) {
					if (el.matches(interactive)) found.add(el.getAttribute("aria-label") ?? el.textContent?.trim() ?? el.tagName);
				}
			}
		}
		return [...found];
	}, LIGHTS);

/** Window commands the page sent, in order. */
const windowCalls = async (desktop: FakeDesktop, names: string[]) =>
	(await desktop.calls()).map((c) => c.cmd).filter((cmd) => names.some((n) => cmd === `plugin:window|${n}`));

/** macOS takes the window in or out of full screen itself (the green button, ⌃⌘F), then reports its new size. */
async function nativeFullscreen(desktop: FakeDesktop, on: boolean) {
	await desktop.setWindow({ fullscreen: on });
	await desktop.emit("tauri://resize", { width: 1366, height: 768 });
}

/** Signed out, with these settings: the landing page. */
async function openSignedOut(page: Page, settings: Record<string, unknown>) {
	const desktop = await fakeDesktop(page, { os: "macos" });
	await seedStorage(page, { "ss.settings": { state: { motion: "reduced", ...settings }, version: 2 } });
	await visit(page);
	return desktop;
}

test.describe("macOS window", () => {
	test("the traffic lights get the corner: no window buttons, nothing to click under them, the bar drags the window", async ({
		page,
	}) => {
		const errors = trackErrors(page);
		const desktop = await openMac(page, { transparency: true, transparencyLevel: 60 });
		const bar = macBar(page);
		await expect(bar).toBeVisible();
		for (const name of ["Minimise", "Maximise", "Restore", "Close", "Close to tray"]) {
			await expect(page.getByRole("button", { name, exact: true })).toHaveCount(0);
		}
		expect(await controlsUnderLights(page)).toEqual([]);
		const edges = await box(bar);
		expect(edges).toMatchObject({ x: 0, y: 0, height: 36 });
		const title = await box(bar.getByText("Statsify", { exact: true }));
		expect(Math.abs(title.x + title.width / 2 - edges.width / 2)).toBeLessThanOrEqual(2);
		// Window materials are for Windows, which asks at once.
		await page.waitForTimeout(300);
		expect(await desktop.materials()).toEqual([]);
		await paintCanvas(page);
		await noSeriousA11y(page, "macOS title bar");
		expect(await desktop.unknown()).toEqual([]);
		expect(errors).toEqual([]);
	});

	test("the bar fits a 380 px window with its title clear of the lights", async ({ page }) => {
		await page.setViewportSize({ width: 380, height: 640 });
		await openMac(page);
		const bar = macBar(page);
		await expect(bar).toBeVisible();
		expect((await bar.boundingBox())?.height).toBe(36);
		const title = bar.getByText("Statsify", { exact: true });
		expect((await box(title)).x).toBeGreaterThanOrEqual(LIGHTS.width);
		expect(await title.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
		expect(await controlsUnderLights(page)).toEqual([]);
		expect(await sidewaysScroll(page)).toBeLessThanOrEqual(0);
	});

	test("the lights' bar keeps its size on screen at any interface size, and ⌘ changes the size", async ({ page }) => {
		const desktop = await openMac(page);
		const bar = macBar(page);
		await expect(bar).toBeVisible();
		// Five times down is 75 %, where the WebView draws a CSS pixel at 0.75 pt. The lights don't zoom, so the
		// bar grows to stay 36 pt high with 80 pt clear.
		await page.locator("body").click({ position: { x: 600, y: 300 } });
		for (let i = 0; i < 5; i++) await page.keyboard.press("Meta+Minus");
		await expect.poll(async () => (await bar.boundingBox())?.height).toBeCloseTo(36 / 0.75, 1);
		const title = bar.getByText("Statsify", { exact: true });
		expect((await box(title)).x).toBeGreaterThanOrEqual(LIGHTS.width / 0.75 - 1);
		expect(await bar.evaluate((el) => parseFloat(getComputedStyle(el).paddingLeft))).toBeCloseTo(80 / 0.75, 1);
		const zooms = async () =>
			(await desktop.calls())
				.filter((c) => c.cmd === "plugin:webview|set_webview_zoom")
				.map((c) => (c.args as { value: number }).value);
		await expect.poll(async () => (await zooms()).at(-1)).toBeCloseTo(0.75);

		await page.locator("body").press("f");
		await expect
			.poll(() => desktop.calls().then((c) => c.some((x) => x.cmd === "plugin:window|set_fullscreen")))
			.toBe(true);
		await page
			.getByRole("dialog", { name: "Full-screen player" })
			.getByRole("button", { name: "Show the window frame" })
			.click();
		await expect(bar).toBeVisible();
		await expect
			.poll(async () => (await page.getByRole("dialog", { name: "Full-screen player" }).boundingBox())?.y)
			.toBeCloseTo(36 / 0.75, 1);
		await page.keyboard.press("Escape");

		await page.keyboard.press("Meta+0");
		await expect.poll(async () => (await bar.boundingBox())?.height).toBe(36);
		expect((await zooms()).at(-1)).toBe(1);
	});

	test("full screen is the system's: ⌃⌘F reaches the app menu, the bar goes while the window fills the screen, and Esc leaves it be", async ({
		page,
	}) => {
		const desktop = await openMac(page);
		const fullScreen = page.getByRole("button", { name: "Full screen", exact: true });
		await expect(fullScreen).toHaveAttribute("aria-keyshortcuts", "Control+Meta+F");

		// The page leaves ⌃⌘F to the app menu.
		await page.evaluate(() => {
			const w = window as unknown as { fullscreenKey?: boolean };
			window.addEventListener("keydown", (e) => {
				if (e.ctrlKey && e.metaKey && e.key.toLowerCase() === "f") w.fullscreenKey = e.defaultPrevented;
			});
		});
		await page.keyboard.press("Control+Meta+F");
		expect(await page.evaluate(() => (window as unknown as { fullscreenKey?: boolean }).fullscreenKey)).toBe(false);
		expect(await windowCalls(desktop, ["set_fullscreen"])).toEqual([]);

		await nativeFullscreen(desktop, true);
		await expect(macBar(page)).toHaveCount(0);
		await expect(fullScreen).toHaveAttribute("aria-pressed", "true");
		// Esc closes the full-screen player but leaves the window full screen.
		await page.locator("body").press("Escape");
		await page.waitForTimeout(300);
		expect(await windowCalls(desktop, ["set_fullscreen"])).toEqual([]);
		await expect(macBar(page)).toHaveCount(0);
		await openFullScreenPlayer(page);
		const player = page.getByRole("dialog", { name: "Full-screen player" });
		await page.keyboard.press("Escape");
		await expect(player).toHaveCount(0);
		expect(await windowCalls(desktop, ["set_fullscreen"])).toEqual([]);

		await nativeFullscreen(desktop, false);
		await expect(macBar(page)).toBeVisible();
		await expect(fullScreen).toHaveAttribute("aria-pressed", "false");

		await page.getByRole("button", { name: "Keyboard shortcuts" }).click();
		const row = page
			.getByRole("dialog", { name: "Keyboard shortcuts" })
			.getByText("Full-screen window (desktop app)")
			.locator("..");
		await expect(row.getByRole("definition")).toHaveText("⌃⌘F");
	});

	test("the Ctrl shortcuts are ⌘ shortcuts, and say so", async ({ page }) => {
		await openMac(page);
		const search = page
			.getByRole("searchbox")
			.or(page.getByRole("textbox", { name: /Search/ }))
			.first();
		await expect(search).toHaveAttribute("aria-keyshortcuts", "/ Meta+K");
		await page.locator("body").press("Meta+K");
		await expect(search).toBeFocused();
		await search.blur();

		await page.getByRole("button", { name: "Keyboard shortcuts" }).click();
		const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
		const keysFor = (what: string | RegExp) => dialog.getByText(what).locator("..").getByRole("definition");
		await expect(keysFor("Search")).toHaveText("/ or ⌘K");
		await expect(keysFor(/^Bigger or smaller interface/)).toHaveText("⌘+ / −");
		await expect(dialog.getByText(/⌘ 0 resets/)).toBeVisible();
		await expect(dialog).not.toContainText("Ctrl");
		await page.keyboard.press("Escape");
		await expect(dialog).toBeHidden();

		// The Mac's WebView has no keys for Back and Forward.
		await page.mouse.click(700, 400, { button: "right" });
		const menu = page.getByRole("menu");
		await expect(menu.getByRole("menuitem", { name: /Developer log/ })).toContainText("⇧⌘L");
		await expect(menu).not.toContainText("Ctrl");
		await expect(menu).not.toContainText("Alt");
		await page.keyboard.press("Escape");

		await page.goto("/settings");
		await expect(page.getByText("⌘+ and ⌘− work anywhere; ⌘0 resets.")).toBeVisible();
		await expect(page.getByRole("switch", { name: "Single-key shortcuts" })).toHaveAccessibleDescription(
			/⌘K and Esc keep working/,
		);
	});

	test("full screen is followed outside the app too: the landing and set-up pages", async ({ page }) => {
		const desktop = await openSignedOut(page, { transparency: true, transparencyLevel: 60 });
		const html = page.locator("html");
		await expect(macBar(page)).toBeVisible();
		await expect(html).toHaveAttribute("data-transparent", "true");
		await nativeFullscreen(desktop, true);
		await expect(macBar(page)).toHaveCount(0);
		await expect(html).toHaveAttribute("data-transparent", "false");

		await page.getByRole("button", { name: "Connect Spotify" }).click();
		await expect(page).toHaveURL(/\/setup$/);
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		await expect(macBar(page)).toHaveCount(0);
		await nativeFullscreen(desktop, false);
		await expect(macBar(page)).toBeVisible();
		await expect(html).toHaveAttribute("data-transparent", "true");
	});

	test("the red button hides the window while the app keeps running in the menu bar, and closes it otherwise", async ({
		page,
	}) => {
		// Signed out, the landing page answers it.
		const desktop = await openSignedOut(page, { closeToTray: true });
		const closes = () => windowCalls(desktop, ["set_fullscreen", "hide", "destroy", "close"]);
		await expect.poll(() => desktop.emit("tauri://close-requested", null)).toBeGreaterThan(0);
		await expect.poll(closes).toEqual(["plugin:window|hide"]);

		// From full screen the window hides only once it is out (the resize at the end, then a quiet moment),
		// and another press meanwhile changes nothing.
		await nativeFullscreen(desktop, true);
		await expect(macBar(page)).toHaveCount(0);
		await desktop.emit("tauri://close-requested", null);
		await expect.poll(closes).toEqual(["plugin:window|hide", "plugin:window|set_fullscreen"]);
		await desktop.emit("tauri://close-requested", null);
		await page.waitForTimeout(600);
		expect(await closes()).toEqual(["plugin:window|hide", "plugin:window|set_fullscreen"]);
		await desktop.emit("tauri://resize", { width: 1366, height: 768 });
		await expect.poll(closes).toEqual(["plugin:window|hide", "plugin:window|set_fullscreen", "plugin:window|hide"]);
		await expect(macBar(page)).toBeVisible();

		await page.getByRole("button", { name: "Try the demo" }).click();
		await page.goto("/settings");
		const keep = page.getByRole("switch", { name: "Keep running in the menu bar" });
		await expect(keep).toBeChecked();
		await expect(keep).toHaveAccessibleDescription(/the Dock icon or the menu bar icon brings it back/);
		await expect(page.getByRole("switch", { name: "Keep running in the tray" })).toHaveCount(0);
		await keep.click();
		await expect(keep).not.toBeChecked();
		// The record of commands started afresh with the page.
		await expect.poll(() => desktop.emit("tauri://close-requested", null)).toBeGreaterThan(0);
		await expect.poll(() => windowCalls(desktop, ["hide", "destroy", "close"])).toEqual(["plugin:window|destroy"]);
		expect(await desktop.unknown()).toEqual([]);
	});
});

test.describe("customise mode on a Mac", () => {
	test("the bar stays clear of the traffic lights, widgets move with Option and the arrows, and the keys say ⌥", async ({
		page,
	}) => {
		const errors = trackErrors(page);
		const desktop = await openMac(page, { transparency: true, transparencyLevel: 60 });
		await startCustomising(page);
		const bar = customiseBar(page);
		const below = async () => (await box(bar)).y;
		expect(await below()).toBeGreaterThanOrEqual(36);
		expect(await controlsUnderLights(page)).toEqual([]);
		await page.getByRole("main").evaluate((main) => main.scrollTo({ top: 600 }));
		await expect.poll(below).toBeGreaterThanOrEqual(36);
		expect(await controlsUnderLights(page)).toEqual([]);

		const options = page.getByRole("button", { name: "Options for Top artists" });
		await options.focus();
		await page.keyboard.press("Alt+ArrowUp");
		await expect
			.poll(() => widgetNames(page))
			.toEqual(["Now playing", "Key stats", "Top tracks", "Top artists", "Recently played", "Listening clock"]);
		await expect(options).toBeFocused();
		await options.hover();
		const tip = page.getByRole("tooltip", { includeHidden: true });
		await expect(tip.locator("kbd")).toHaveText(["⌥", "↑"]);
		await expect(bar).not.toContainText("Alt");
		await expect(page.getByRole("main")).not.toContainText("Alt with");
		await expect(page.getByRole("main")).toContainText("Option");
		await page.keyboard.press("Escape");
		await expect(bar).toHaveCount(0);
		expect(await windowCalls(desktop, ["set_fullscreen"])).toEqual([]);
		expect(await desktop.materials()).toEqual([]);
		expect(errors).toEqual([]);
	});
});

test("starting Spotify hidden talks about a Mac: no tray, no PC", async ({ page }) => {
	await mockSpotify(page, { devices: [] });
	const desktop = await fakeDesktop(page, {
		os: "macos",
		launch: "not_installed",
		faults: { spotify_launch_hidden: { delayMs: 1_500, times: 1 } },
	});
	await page.goto("/");
	const player = playerBar(page);
	await player.getByRole("button", { name: "Play", exact: true }).click();
	await expect(player.getByRole("status")).toHaveText("Starting Spotify in the background… Its window stays hidden.");
	await expect(player.getByRole("alert")).toContainText("Spotify isn't installed on this Mac, so there's nothing to play on.");
	await player.getByRole("button", { name: "Choose another device" }).click();
	const dialog = page.getByRole("dialog", { name: "Connect to a device" });
	await expect(dialog.getByText("No devices found. Open Spotify on your Mac, phone or speaker, then refresh.")).toBeVisible();
	await expect(dialog.getByText("Spotify isn't installed on this Mac.")).toBeVisible();
	expect(await desktop.unknown()).toEqual([]);

	await page.goto("/settings");
	await expect(page.getByRole("switch", { name: "Start Spotify in the background" })).toHaveAccessibleDescription(
		/nothing is playing on this Mac, Statsify starts the Spotify app hidden and plays there/,
	);
	await expect(page.getByRole("main")).not.toContainText(/\bPC\b|\btray\b/);
	await page.goto("/import");
	await expect(page.getByText("Saved on this Mac in", { exact: false })).toBeVisible();
});

test("the landing page says it runs on your Mac", async ({ page }) => {
	await fakeDesktop(page, { os: "macos" });
	await page.goto("/");
	await expect(page.getByText(/in one fast, private app on your Mac\./)).toBeVisible();
});
