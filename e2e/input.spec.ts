import { expect, test, type Locator } from "@playwright/test";
import { box, fullScreenPlayer, openFullScreenPlayer, openPage, playerBar, playlistCard, seedDemo, toastSaying, trackErrors, visit } from "./helpers";
import { mockSpotify } from "./mock-spotify";

/** Focus, keys and clicks at awkward moments: held, doubled, or pressed as something opens or closes. */

test("a menu open as another page opens keeps its focus, so Esc still closes it", async ({ page }) => {
	await seedDemo(page);
	await page.goto("/library");
	await page.getByRole("link", { name: "Focus Flow", exact: true }).click();
	await expect(page.getByRole("heading", { level: 1, name: "Focus Flow" })).toBeFocused();
	const account = page.getByRole("button", { name: "Account", exact: true });
	await account.click();
	const menu = page.getByRole("menu", { name: "Account" });
	await expect(menu).toBeVisible();
	await page.goBack();
	await expect(page.getByRole("heading", { level: 1, name: "Library" })).toBeVisible();
	// The page moves focus to its heading a moment after it opens.
	await page.waitForTimeout(400);
	expect(await menu.evaluate((m) => m.contains(document.activeElement))).toBe(true);
	await page.keyboard.press("Escape");
	await expect(menu).toHaveCount(0);
	await expect(account).toBeFocused();
});

test("Back closes a dialog over the page, rather than changing the page unseen behind it", async ({ page }) => {
	await seedDemo(page);
	await page.goto("/library");
	const heading = (name: string) => page.getByRole("heading", { level: 1, name });
	const player = playerBar(page);
	const dialogs = page.getByRole("dialog");
	const overStreams = async (open: () => Promise<void>) => {
		await openPage(page, "Streams");
		await expect(heading("Streams")).toBeFocused();
		await open();
		await expect(dialogs).toBeVisible();
		await page.goBack();
		await expect(heading("Library")).toBeFocused();
		await expect(dialogs).toHaveCount(0);
	};
	await expect(heading("Library")).toBeVisible();
	await overStreams(() => page.getByRole("main").getByRole("button", { name: /Show details$/ }).first().click());
	await overStreams(() => player.getByRole("button", { name: /Change device/ }).click());
});

test("a double-click on what closes a toast or a preview presses nothing behind it", async ({ page }) => {
	// On a phone's screen a toast covers the top bar's Account button, and a preview the songs.
	await page.setViewportSize({ width: 390, height: 844 });
	await seedDemo(page);
	await page.goto("/settings");
	await page.getByRole("button", { name: "Clear cache" }).click();
	await page.getByRole("button", { name: "Dismiss notification" }).dblclick();
	await expect(page.locator("[data-toast]")).toHaveCount(0);
	await expect(page.getByRole("menu")).toHaveCount(0);
	await expect(page.getByRole("main")).toBeFocused();

	await page.goto("/library?tab=liked");
	const player = playerBar(page);
	await expect(player).toContainText("Cherry Cola");
	// A menu opened while the songs still arrive closes.
	await expect(page.getByRole("status").filter({ hasText: /^\d+ songs$/ })).toBeVisible({ timeout: 20_000 });
	await page.getByRole("button", { name: /^More options for/ }).nth(3).click();
	await page.getByRole("menuitem", { name: "Play 30-second preview" }).click();
	const close = page.getByRole("button", { name: "Close preview" });
	await close.dblclick();
	await expect(close).toHaveCount(0);
	await expect(page.getByRole("menu")).toHaveCount(0);
	await expect(player).toContainText("Cherry Cola");
	await expect(page.getByRole("main")).toBeFocused();
	// The second press lands on the sheet that slides up, or on its scrim.
	await page.getByRole("button", { name: "More", exact: true }).dblclick();
	await expect(page.getByRole("dialog", { name: "More" })).toBeVisible();
});

test("a tab tapped right after More, where the sheet's Sign out now is, signs nobody out", async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await mockSpotify(page);
	await page.goto("/library");
	const nav = page.getByRole("navigation", { name: "Main" });
	const tab = await box(nav.getByRole("link", { name: "Top", exact: true }));
	const more = await box(nav.getByRole("button", { name: "More", exact: true }));
	await page.mouse.click(more.x + more.width / 2, more.y + more.height / 2);
	await page.mouse.click(tab.x + tab.width / 2, tab.y + tab.height / 2);
	const sheet = page.getByRole("dialog", { name: "More" });
	await expect(sheet.getByRole("button", { name: "Sign out" })).toBeVisible();
	// Meant this time.
	await page.waitForTimeout(600);
	await page.mouse.click(tab.x + tab.width / 2, tab.y + tab.height / 2);
	await expect(page.getByRole("button", { name: "Connect Spotify" }).first()).toBeVisible();
});

test("a double-click that closes a menu or a dialog presses nothing on the page behind it [all sizes]", async ({ page, hasTouch }) => {
	await seedDemo(page);
	await page.goto("/library");
	/** The page's links and buttons pressed since the last look, but for the ones that open the menu and the dialog. */
	const pressedBehind = () =>
		page.evaluate(() => {
			const w = window as { pressed?: string[] };
			if (!w.pressed) {
				w.pressed = [];
				document.addEventListener("click", (e) => {
					const control = (e.target as Element).closest("#main :is(a, button)");
					if (control) w.pressed!.push((control.getAttribute("aria-label") ?? control.textContent ?? "").trim());
				});
			}
			return w.pressed.splice(0).filter((name) => !/^(New folder|More for )/.test(name));
		});
	const twice = async (control: Locator) => {
		await control.click({ trial: true });
		if (!hasTouch) return control.dblclick();
		const { x, y, width, height } = await box(control);
		for (let i = 0; i < 2; i++) await page.touchscreen.tap(x + width / 2, y + height / 2);
	};
	const newFolder = page.getByRole("button", { name: "New folder" });
	const dialog = page.getByRole("dialog");
	await expect(playlistCard(page, "Focus Flow")).toBeVisible();
	expect(await pressedBehind()).toEqual([]);

	await newFolder.click();
	await twice(dialog.getByRole("button", { name: "Close" }));
	await expect(dialog).toHaveCount(0);
	await expect(newFolder).toBeFocused();
	expect(await pressedBehind()).toEqual([]);

	for (const name of ["Focus Flow", "Gym Rotation"]) {
		await playlistCard(page, name).getByRole("button", { name: /^More for / }).click();
		await twice(page.getByRole("menuitem", { name: "Pin to sidebar" }));
		await expect(page.getByRole("menu")).toHaveCount(0);
		expect(await pressedBehind()).toEqual([]);
	}
	await expect(page).toHaveURL(/\/library$/);
});

test("Enter pressed twice, or held, does what it's on once, and doesn't open the dialog or menu again", async ({ page }) => {
	await seedDemo(page);
	await page.goto("/library");
	const newFolder = page.getByRole("button", { name: "New folder" });
	const dialog = page.getByRole("dialog");
	await newFolder.click();
	await page.keyboard.type("Chill");
	for (let i = 0; i < 3; i++) await page.keyboard.press("Enter");
	await expect(toastSaying(page, "Created Chill")).toBeVisible();
	await expect(dialog).toHaveCount(0);
	await expect(newFolder).toBeFocused();

	const more = playlistCard(page, "Focus Flow").getByRole("button", { name: /^More for / });
	await more.focus();
	await page.waitForTimeout(600);
	await page.keyboard.press("Enter");
	await expect(page.getByRole("menuitem", { name: "Pin to sidebar" })).toBeFocused();
	for (let i = 0; i < 4; i++) await page.keyboard.down("Enter");
	await page.keyboard.up("Enter");
	await expect(more).toBeFocused();
	await expect(page.getByRole("menu")).toHaveCount(0);
	await expect(page.getByRole("list", { name: "Pinned" }).getByRole("link", { name: "Focus Flow" })).toBeVisible();

	// The dialog that stays open gives focus to the button to make another.
	await page.waitForTimeout(600);
	await page.keyboard.press("Enter");
	await page.getByRole("menuitem", { name: "Add to folder…" }).click();
	await dialog.getByRole("button", { name: "New folder" }).click();
	await page.keyboard.type("Loud");
	await page.keyboard.press("Enter");
	await expect(dialog.getByRole("checkbox", { name: /^Loud/ })).toBeChecked();
	await expect(dialog.getByRole("button", { name: "New folder" })).toBeFocused();
});

test("the keys that scroll work before anything has focus, in the app and on the pages outside it", async ({ page }) => {
	const scrolled = () => page.evaluate(() => Math.max(...[...document.querySelectorAll("main, :has(> main)")].map((el) => el.scrollTop)));
	await visit(page);
	await page.keyboard.press("PageDown");
	await expect.poll(scrolled).toBeGreaterThan(200);
	await page.getByRole("button", { name: "Connect Spotify" }).click();
	await expect(page.getByRole("heading", { name: "Connect to Spotify" })).toBeFocused();
	await page.getByRole("link", { name: "Back" }).click();
	await expect(page.getByRole("heading", { level: 1 })).toBeFocused();

	await seedDemo(page);
	await page.goto("/");
	await expect(page.getByRole("heading", { level: 1 })).toContainText("Demo");
	await expect(page.locator("body")).toBeFocused();
	await page.keyboard.press("PageDown");
	await expect.poll(scrolled).toBeGreaterThan(200);
});

test("a slow double-click on a song's title opens its stats and leaves them open", async ({ page }) => {
	// Wide enough for the titles to be beside the dialog, not under it.
	await page.setViewportSize({ width: 1920, height: 1080 });
	await seedDemo(page);
	await page.goto("/top/tracks");
	const title = page.getByRole("button", { name: "Paper Planes", exact: true }).first();
	await title.click({ trial: true });
	const at = await box(title);
	const press = async (clickCount: number) => {
		await page.mouse.move(at.x + 10, at.y + 10);
		await page.mouse.down({ clickCount });
		await page.mouse.up({ clickCount });
	};
	await press(1);
	const stats = page.getByRole("dialog", { name: "Paper Planes" });
	await expect(stats).toBeVisible();
	// The second click lands on the backdrop.
	await press(2);
	await page.waitForTimeout(300);
	await expect(stats).toBeVisible();
	await page.mouse.click(5, 300);
	await expect(stats).toBeHidden();
});

test("a preview left open hides nothing: the last song's menu, nor the phone's More sheet", async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await seedDemo(page);
	await page.goto("/library?tab=liked");
	await expect(page.getByRole("status").filter({ hasText: "420 songs" })).toBeVisible({ timeout: 20_000 });
	await page.getByRole("button", { name: /^More options for/ }).nth(3).click();
	await page.getByRole("menuitem", { name: "Play 30-second preview" }).click();
	const preview = page.getByRole("complementary", { name: /^Preview: / });
	await expect(preview).toBeVisible();

	await page.getByRole("main").focus();
	await page.keyboard.press("End");
	const last = page.getByRole("button", { name: /^More options for/ }).last();
	await expect(page.getByText("420", { exact: true })).toBeVisible();
	await expect.poll(async () => (await box(last)).y + (await box(last)).height).toBeLessThan((await box(preview)).y);
	await last.click();
	await expect(page.getByRole("menu")).toBeVisible();
	await page.keyboard.press("Escape");

	await page.getByRole("button", { name: "More", exact: true }).click();
	const sheet = page.getByRole("dialog", { name: "More" });
	await expect(sheet).toBeVisible();
	await page.keyboard.press("Escape");
	await expect(sheet).toHaveCount(0);
	await expect(preview).toBeVisible();
	await page.getByRole("button", { name: "More", exact: true }).click();
	await sheet.getByRole("link", { name: "Now playing" }).click();
	await expect(page).toHaveURL(/\/now-playing$/);
});

test("closing a toast over the full-screen player leaves the keyboard in the player", async ({ page }) => {
	await mockSpotify(page, { fail: { "/me/player/next": 500 } });
	await page.goto("/now-playing");
	await expect(playerBar(page)).toContainText("Track 1");
	await page.locator("body").press("f");
	const player = page.getByRole("dialog", { name: "Full-screen player" });
	await expect(player).toBeVisible();
	await page.keyboard.press("Shift+ArrowRight");
	await page.getByRole("button", { name: "Dismiss notification" }).click();
	await expect(player).toBeFocused();
});

test("pressing F quickly never leaves the window full screen with the player closed", async ({ page }) => {
	const errors = trackErrors(page);
	await seedDemo(page);
	await visit(page);
	const windowFullscreen = () => page.evaluate(() => document.fullscreenElement !== null);
	const player = fullScreenPlayer(page);
	// Open and close before the window has finished going full screen.
	await page.locator("body").press("f");
	await page.keyboard.press("f");
	await expect(player).toHaveCount(0);
	await expect.poll(windowFullscreen).toBe(false);
	// Open, then close and open again quickly: open, and full screen.
	await page.keyboard.press("f");
	await expect(player).toBeVisible();
	await expect.poll(windowFullscreen).toBe(true);
	await page.keyboard.press("f");
	await page.keyboard.press("f");
	await expect(player).toBeVisible();
	await page.waitForTimeout(500);
	expect(await windowFullscreen()).toBe(true);
	await page.keyboard.press("Escape");
	await expect(player).toHaveCount(0);
	await expect.poll(windowFullscreen).toBe(false);
	expect(errors).toEqual([]);
});

test("holding a shortcut key acts once, not on every repeat", async ({ page }) => {
	const errors = trackErrors(page);
	await seedDemo(page);
	await visit(page);
	const bar = playerBar(page);
	const shuffle = bar.getByRole("button", { name: "Shuffle" });
	await expect(shuffle).toHaveAttribute("aria-pressed", "false");
	// Playwright sends the repeats of a held key as further `down`s. An even number of them would undo a toggle.
	await page.locator("body").focus();
	for (let i = 0; i < 4; i++) await page.keyboard.down("s");
	await page.keyboard.up("s");
	await expect(shuffle).toHaveAttribute("aria-pressed", "true");
	await page.waitForTimeout(700);
	await expect(shuffle).toHaveAttribute("aria-pressed", "true");

	for (let i = 0; i < 4; i++) await page.keyboard.down(" ");
	await page.keyboard.up(" ");
	await expect(bar.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
	await page.waitForTimeout(700);
	await expect(bar.getByRole("button", { name: "Pause", exact: true })).toBeVisible();

	for (let i = 0; i < 4; i++) await page.keyboard.down("f");
	await page.keyboard.up("f");
	const player = fullScreenPlayer(page);
	await expect(player).toBeVisible();
	await page.waitForTimeout(500);
	await expect(player).toBeVisible();
	for (let i = 0; i < 4; i++) await page.keyboard.down("f");
	await page.keyboard.up("f");
	await page.waitForTimeout(500);
	await expect(player).toHaveCount(0);
	expect(errors).toEqual([]);
});

test("Space plays and pauses after a click on a button, and presses one reached with the keyboard", async ({ page }) => {
	await seedDemo(page);
	await page.goto("/top/tracks");
	const bar = playerBar(page);
	const shuffle = bar.getByRole("button", { name: "Shuffle" });
	await shuffle.click();
	await expect(shuffle).toHaveAttribute("aria-pressed", "true");
	await page.keyboard.press("Space");
	await expect(bar.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
	await expect(shuffle).toHaveAttribute("aria-pressed", "true");
	// The menu gives focus back to its button.
	const more = page.getByRole("button", { name: /^More options for/ }).first();
	await more.click();
	await page.getByRole("menuitem", { name: "Add to queue" }).click();
	await expect(more).toBeFocused();
	await page.keyboard.press("Space");
	await expect(bar.getByRole("button", { name: "Play", exact: true })).toBeVisible();
	await expect(page.getByRole("menu")).toHaveCount(0);

	await bar.getByRole("button", { name: "Previous", exact: true }).focus();
	await page.keyboard.press("Shift+Tab");
	await expect(shuffle).toBeFocused();
	await page.keyboard.press("Space");
	await expect(shuffle).toHaveAttribute("aria-pressed", "false");
	await expect(bar.getByRole("button", { name: "Play", exact: true })).toBeVisible();
});

test("a seek set without a pointer or keys (as a screen reader does) is sent, and the bar keeps moving", async ({ page }) => {
	await seedDemo(page);
	await page.goto("/now-playing");
	const main = page.locator("#main");
	const seek = main.getByRole("slider", { name: "Seek" });
	await expect(seek).toBeVisible();
	// fill() fires input and change, but no pointer or key events.
	await seek.fill("100000");
	await main.getByRole("button", { name: "Play", exact: true }).click();
	await expect(main.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
	await expect.poll(async () => Number(await seek.inputValue()), { timeout: 8_000 }).toBeGreaterThan(101_000);
	expect(Number(await seek.inputValue())).toBeLessThan(110_000);
});

test.describe("by touch", () => {
	test.use({ hasTouch: true });

	test("a swipe that scrolls the page from a slider leaves the slider alone; a swipe along it moves it", async ({ page }) => {
		await seedDemo(page);
		await page.setViewportSize({ width: 390, height: 500 });
		const cdp = await page.context().newCDPSession(page);
		const touch = (type: "touchStart" | "touchMove" | "touchEnd", at?: { x: number; y: number }) =>
			cdp.send("Input.dispatchTouchEvent", { type, touchPoints: at ? [at] : [] });
		const swipe = async (slider: Locator, dx: number, dy: number) => {
			await slider.scrollIntoViewIfNeeded();
			const on = await box(slider);
			const from = { x: on.x + on.width * 0.6, y: on.y + on.height / 2 };
			await touch("touchStart", from);
			for (let i = 1; i <= 8; i++) await touch("touchMove", { x: from.x + (dx * i) / 8, y: from.y + (dy * i) / 8 });
			await touch("touchEnd");
		};
		const main = page.getByRole("main");
		const scrolled = () => main.evaluate((el) => el.scrollTop);
		const stays = async (slider: Locator) => {
			await slider.scrollIntoViewIfNeeded();
			const [value, top] = [await slider.inputValue(), await scrolled()];
			await swipe(slider, 0, -150);
			await expect.poll(scrolled).toBeGreaterThan(top + 50);
			await expect(slider).toHaveValue(value);
		};

		await page.goto("/now-playing");
		const seek = main.getByRole("slider", { name: "Seek" });
		await stays(seek);
		await stays(main.getByRole("slider", { name: "Volume" }));
		await main.getByRole("button", { name: "Play", exact: true }).click();
		const at = Number(await seek.inputValue());
		await expect.poll(async () => Number(await seek.inputValue()), { message: "the time goes on" }).toBeGreaterThan(at);
		expect(Number(await seek.inputValue())).toBeLessThan(at + 10_000);

		await page.goto("/settings");
		const size = page.getByRole("slider", { name: "Interface size" });
		await stays(size);
		await swipe(size, 60, 0);
		await expect(size).not.toHaveValue("100");
		await page.getByRole("radio", { name: "Custom colour" }).first().click();
		await stays(page.getByRole("slider", { name: "Hue" }));
	});
});

test("after a click on the seek bar the time goes on, and a click elsewhere leaves the song where it is", async ({ page }) => {
	await seedDemo(page);
	await page.goto("/now-playing");
	const player = playerBar(page);
	const seek = player.getByRole("slider", { name: "Seek" });
	await player.getByRole("button", { name: "Play", exact: true }).click();
	await expect(player.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
	const at = async () => Number(await seek.inputValue());
	const box = (await seek.boundingBox())!;
	for (const part of [0.6, 0.3]) {
		await page.mouse.move(box.x + box.width * part, box.y + box.height / 2);
		await page.mouse.down();
		const pressed = await at();
		await page.mouse.up();
		await expect.poll(at, { message: "the time goes on after the click" }).toBeGreaterThanOrEqual(pressed + 2_000);
		// Moves focus off the seek bar.
		await page.getByRole("heading", { level: 1 }).click();
		const left = await at();
		expect(left).toBeGreaterThanOrEqual(pressed + 2_000);
		await expect.poll(at).toBeGreaterThan(left);
	}
});

test("search opened while the next page is still downloading keeps the focus", async ({ page }) => {
	await seedDemo(page);
	await page.route(/\/assets\/Top-[\w-]+\.js$/, async (route) => {
		await page.waitForTimeout(1_500);
		await route.fallback();
	});
	await visit(page);
	await page.locator("body").press("g");
	await page.locator("body").press("t");
	await page.locator("body").press("/");
	await expect(page.locator("#global-search")).toBeFocused();
	await expect(page.getByRole("heading", { level: 1, name: "Your top tracks" })).toBeVisible();
	await page.keyboard.type("dream");
	await expect(page.locator("#global-search")).toBeFocused();
	await expect(page.locator("#global-search")).toHaveValue("dream");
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
	await openPage(page, "Search");
	await expect(field).toHaveValue("");
	await expect(field).toBeFocused();
	await expect(page).toHaveURL(/\/search$/);
});

test.describe("a phone turned mid-task", () => {
	const upright = { width: 390, height: 844 };
	const sideways = { width: 844, height: 390 };

	test("a menu whose button leaves the screen closes and gives it the focus back", async ({ page }) => {
		await page.setViewportSize(upright);
		await seedDemo(page);
		await visit(page, "/top/tracks");
		const more = page.getByRole("button", { name: /^More options for/ }).nth(8);
		// Low enough to be well off the turned screen. By keyboard: a click that Playwright tries again can
		// scroll it to the top first.
		await more.evaluate((el) => el.scrollIntoView({ block: "end" }));
		await more.press("Enter");
		await expect(page.getByRole("menuitem").first()).toBeFocused();
		await page.setViewportSize({ width: 568, height: 320 });
		await expect(page.getByRole("menu")).toHaveCount(0);
		await expect(more).toBeFocused();
	});

	test("the More sheet closes where the sidebar takes over, and stays closed on the way back", async ({ page }) => {
		await page.setViewportSize(upright);
		await seedDemo(page);
		await visit(page);
		await page.getByRole("button", { name: "More", exact: true }).click();
		const sheet = page.locator("#more-sheet");
		await expect(sheet.getByRole("button", { name: "Close" })).toBeFocused();
		await page.setViewportSize(sideways);
		await expect(sheet).toHaveCount(0);
		await expect(page.getByRole("main")).toBeFocused();
		await page.setViewportSize(upright);
		await expect(page.getByRole("button", { name: "More", exact: true })).toHaveAttribute("aria-expanded", "false");
	});

	test("Android's Back closes the More sheet and the full-screen player, and stays on the page", async ({ page }) => {
		// Back is a close request to the browser, as Esc is once the page has done nothing with it: here it never hears it.
		await page.addInitScript(() =>
			window.addEventListener("keydown", (e) => e.key === "Escape" && e.stopImmediatePropagation(), true),
		);
		const back = () => page.keyboard.press("Escape");
		await page.setViewportSize(upright);
		await seedDemo(page);
		await visit(page, "/top/tracks");
		const entries = () => page.evaluate(() => history.length);
		const before = await entries();
		const more = page.getByRole("button", { name: "More", exact: true });
		await more.click();
		await expect(page.getByRole("dialog", { name: "More" })).toBeVisible();
		await back();
		await expect(page.getByRole("dialog", { name: "More" })).toHaveCount(0);
		await expect(more).toBeFocused();

		await openFullScreenPlayer(page);
		await back();
		await expect(fullScreenPlayer(page)).toHaveCount(0);
		await expect(page).toHaveURL(/\/top\/tracks$/);
		expect(await entries()).toBe(before);
	});
});
