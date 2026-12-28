import { expect, test, type Page } from "@playwright/test";
import { fakeDesktop, type FakeDesktop } from "./fake-desktop";
import {
	chunkOf,
	coloursApplied,
	customiseBar,
	fullScreenPlayer,
	noSeriousA11y,
	openFullScreenPlayer,
	openPage,
	paintCanvas,
	seedColours,
	seedDemo,
	setVisible,
	sidewaysScroll,
	startCustomising,
	STRONG_TINTS,
	THEMES,
	trackErrors,
	visit,
	wakePlayerControls,
} from "./helpers";
import {
	backgroundFrames,
	clearBackgroundFrames,
	paintedAlpha,
	recordBackground,
	type BackgroundFrame,
} from "./pixels";

/**
 * The page's background in every window state. The page paints over the window's material, so a
 * see-through window must paint exactly the glass chosen, and hold it steady.
 */

const seeThrough = async (page: Page) => (await page.locator("html").getAttribute("data-transparent")) === "true";
const titleBar = (page: Page) => page.getByRole("button", { name: /^(Maximise|Restore)$/ });

/** The page is painted as see-through as `level` (percent) says, or solid (null). The browser rounds alphas. */
async function expectGlass(page: Page, level: number | null, message: string) {
	const alpha = await paintedAlpha(page);
	const expected = level === null ? 255 : 255 * (1 - level / 100);
	expect(Math.abs(alpha - expected), `${message}: painted alpha ${alpha}, expected ${expected}`).toBeLessThanOrEqual(1);
}

/** Change settings the way a restart with them saved would. The fake window starts over too. */
async function restartWith(page: Page, desktop: FakeDesktop, settings: Record<string, unknown>) {
	const saved = JSON.stringify({ state: { motion: "reduced", ...settings }, version: 2 });
	await page.evaluate((s) => localStorage.setItem("ss.settings", s), saved);
	// The app takes the shell's copy over the WebView's storage on start-up.
	desktop.savedState.set("ss.settings", saved);
	await page.reload();
	await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

/** What moving, resizing and covering the window and clicking in and out of it send, ending on another window. */
async function moveResizeAndClickAway(page: Page, desktop: FakeDesktop) {
	for (let i = 0; i < 15; i++) {
		await desktop.emit("tauri://blur", null);
		await desktop.emit("tauri://move", { x: 40 + i * 9, y: 30 + i * 4 });
		await desktop.emit("tauri://resize", { width: 1366 - i * 3, height: 768 - i });
		await desktop.emit("tauri://focus", null);
	}
	await desktop.emit("tauri://scale-change", { scaleFactor: 1.5, size: { width: 2049, height: 1152 } });
	await setVisible(page, false);
	await setVisible(page, true);
	await desktop.emit("tauri://blur", null);
}

test("a see-through window is glass from its very first frame, not a solid slab until the app is ready [all sizes]", async ({
	page,
}) => {
	await recordBackground(page);
	await seedDemo(page, { transparency: true, transparencyLevel: 40, ambient: true });
	await visit(page);
	await expect(page.getByTestId("album-backdrop")).toHaveAttribute("data-tint", "album");
	const frames = await backgroundFrames(page);
	// 40 % shows through in every frame, those before the app's code has run too.
	expect(frames.length).toBeGreaterThan(0);
	expect(
		frames.filter((f) => f.coverage !== 0.6),
		frames.map((f) => `${f.coverage} ${f.sig}`).join("\n"),
	).toEqual([]);
});

for (const { label, colours, ambient } of STRONG_TINTS) {
	test(`a see-through window is glass from its very first frame with ${label}, after a reload too`, async ({ page }) => {
		await recordBackground(page);
		await seedDemo(page, { transparency: true, transparencyLevel: 40, ambient });
		await seedColours(page, colours);
		// The second load starts from the colours the first one kept (index.html).
		for (const load of ["first", "second"]) {
			if (load === "first") await page.goto("/");
			else await page.reload();
			await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
			await coloursApplied(page);
			if (ambient) await expect(page.getByTestId("album-backdrop")).toHaveAttribute("data-tint", "album");
			await page.waitForTimeout(400);
			const frames = await backgroundFrames(page);
			expect(frames.length).toBeGreaterThan(0);
			expect(
				frames.filter((f) => f.coverage !== 0.6),
				`${load} load:\n${frames.map((f) => `${f.coverage} ${f.sig}`).join("\n")}`,
			).toEqual([]);
			await expectGlass(page, 40, `${load} load`);
		}
	});
}

for (const { label, colours, ambient } of [{ label: "the default colours", colours: null, ambient: true }, ...STRONG_TINTS]) {
	test(`with ${label}, the background holds still and looks the same with another window active, through moves, resizes and focus changes, in every window state`, async ({
		page,
	}) => {
		const errors = trackErrors(page);
		const desktop = await fakeDesktop(page);
		await recordBackground(page);
		await seedDemo(page, {
			transparency: true,
			transparencyLevel: 40,
			desktopEffect: "acrylic",
			ambient,
			motion: "reduced",
		});
		if (colours) await seedColours(page, colours);
		await visit(page);
		if (ambient) await expect(page.getByTestId("album-backdrop")).toHaveAttribute("data-tint", "album");
		if (colours) await coloursApplied(page);
		// Album colours settle after SETTLE_MS (settings/applyColors.ts).
		if (colours) await page.waitForTimeout(1_600);

		// The pointer never moves, so nothing is hovered and the screenshots compare pixel for pixel.
		const states: [string, () => Promise<void>][] = [
			["in a window", async () => {}],
			[
				"maximised",
				async () => {
					await titleBar(page).dispatchEvent("click");
					await expect(page.getByRole("button", { name: "Restore" })).toBeVisible();
				},
			],
			[
				"full screen",
				async () => {
					await page.keyboard.press("F11");
					await expect(titleBar(page)).toHaveCount(0);
				},
			],
			[
				"the full-screen player in full screen",
				async () => {
					await openFullScreenPlayer(page);
					await page.keyboard.press("b");
					await expect(fullScreenPlayer(page)).toHaveAttribute("aria-label", "Full-screen player and lyrics");
				},
			],
			[
				"the full-screen player in a window",
				async () => {
					await page.keyboard.press("F11");
					await expect(titleBar(page)).toBeVisible();
					await expect(fullScreenPlayer(page)).toHaveCSS("top", "36px");
				},
			],
		];
		for (const [label, enter] of states) {
			await enter();
			// The player's controls fade once it's left alone.
			if (await fullScreenPlayer(page).count()) await expect(fullScreenPlayer(page)).toHaveAttribute("data-idle", "true");
			await page.waitForTimeout(300);
			const focused = await page.screenshot({ animations: "disabled" });
			await expectGlass(page, (await seeThrough(page)) ? 40 : null, label);
			await clearBackgroundFrames(page);
			await moveResizeAndClickAway(page, desktop);
			await page.waitForTimeout(400);
			expect(await backgroundFrames(page), `${label}: the background changed`).toEqual([]);
			expect(
				Buffer.compare(focused, await page.screenshot({ animations: "disabled" })) === 0,
				`${label}: looks different while another window is active`,
			).toBe(true);
			await desktop.emit("tauri://focus", null);
			expect(await sidewaysScroll(page), `${label}: scrolls sideways`).toBeLessThanOrEqual(1);
		}
		await page.mouse.move(20, 300);
		await expect(fullScreenPlayer(page)).toHaveAttribute("data-idle", "false");
		if (!ambient) await paintCanvas(page);
		await noSeriousA11y(page, `full-screen player in a see-through window with ${label}`);
		expect(errors).toEqual([]);
		expect(await desktop.unknown()).toEqual([]);
		expect((await desktop.materials()).filter((m) => !m.startsWith("reassert"))).toEqual(["acrylic"]);
	});
}

test("customise mode is the page's business: the glass holds still and the window's material is never asked for again", async ({
	page,
}) => {
	const errors = trackErrors(page);
	const desktop = await fakeDesktop(page);
	await recordBackground(page);
	await seedDemo(page, {
		transparency: true,
		transparencyLevel: 40,
		desktopEffect: "acrylic",
		ambient: true,
		motion: "reduced",
	});
	await visit(page);
	await expect(page.getByTestId("album-backdrop")).toHaveAttribute("data-tint", "album");
	await expect.poll(() => desktop.materials()).toEqual(["acrylic"]);
	await clearBackgroundFrames(page);

	await startCustomising(page);
	const bar = customiseBar(page);
	await page.getByRole("button", { name: "Options for Top artists" }).focus();
	await page.keyboard.press("Alt+ArrowUp");
	await bar.getByRole("button", { name: "Add widget" }).click();
	const gallery = page.getByRole("dialog", { name: "Add widget" });
	await gallery.getByRole("button", { name: "Quick links", exact: true }).click();
	await expect(gallery).toBeHidden();
	await expectGlass(page, 40, "customising");
	await bar.getByRole("button", { name: "Reset to default" }).click();
	await bar.getByRole("button", { name: "Done" }).click();
	await expect(bar).toHaveCount(0);
	await page.waitForTimeout(400);
	await expectGlass(page, 40, "after customising");
	expect(await backgroundFrames(page), "the background changed").toEqual([]);
	expect(await desktop.materials()).toEqual(["acrylic"]);
	expect(await desktop.unknown()).toEqual([]);
	expect(errors).toEqual([]);
});

test("a full-screen window that can't be see-through shows the album background you chose, never a bare canvas", async ({
	page,
}) => {
	const errors = trackErrors(page);
	const desktop = await fakeDesktop(page);
	await seedDemo(page, {
		transparency: true,
		transparencyLevel: 40,
		desktopEffect: "acrylic",
		ambient: false,
		albumBackground: "fullscreen",
		motion: "reduced",
	});
	await visit(page);
	const backdrop = page.getByTestId("album-backdrop");
	await expectGlass(page, 40, "in a window");

	await page.keyboard.press("F11");
	await expect(titleBar(page)).toHaveCount(0);
	await desktop.emit("tauri://blur", null);
	if (await seeThrough(page)) {
		await expectGlass(page, 40, "full screen, still see-through");
	} else {
		await expect(backdrop.locator("[data-renderer]")).toBeVisible();
		await expect(backdrop).toHaveCSS("opacity", "1");
		await expectGlass(page, null, "full screen, solid");
		// axe can't see the waves; backgrounds.spec.ts measures the text over them.
		const canvas = await paintCanvas(page);
		await noSeriousA11y(page, "full screen over the album background");
		await canvas.evaluate((el) => (el as HTMLStyleElement).remove());
	}
	await desktop.emit("tauri://focus", null);
	await page.keyboard.press("Escape");
	await expect(titleBar(page)).toBeVisible();
	await expectGlass(page, 40, "back in a window");

	// Off, even with album colours on for the see-through glass.
	await openPage(page, "Settings");
	await page.getByRole("switch", { name: "Album colours when see-through" }).click();
	await page.getByRole("radiogroup", { name: "Album colour background" }).getByRole("radio", { name: "Off" }).click();
	await expect(backdrop).toBeVisible();
	await page.keyboard.press("F11");
	await expect(titleBar(page)).toHaveCount(0);
	if (!(await seeThrough(page))) await expect(backdrop).toHaveCount(0);
	expect(errors).toEqual([]);
});

test("going in and out of full screen with another window active never shows a frame of anything but the two backgrounds", async ({
	page,
}) => {
	const errors = trackErrors(page);
	const desktop = await fakeDesktop(page);
	await recordBackground(page);
	const fetched: (string | undefined)[] = [];
	page.on("request", (request) => fetched.push(chunkOf(request.url())));
	await seedDemo(page, {
		transparency: true,
		transparencyLevel: 40,
		desktopEffect: "acrylic",
		ambient: true,
		motion: "reduced",
	});
	await visit(page);
	await expect(page.getByTestId("album-backdrop")).toHaveAttribute("data-tint", "album");
	const fullScreen = async (on: boolean) => {
		await page.keyboard.press(on ? "F11" : "Escape");
		await expect(titleBar(page)).toHaveCount(on ? 0 : 1);
		await page.waitForTimeout(250);
	};
	await fullScreen(true);
	await desktop.emit("tauri://blur", null);
	await fullScreen(false);
	await fullScreen(true);
	await desktop.emit("tauri://focus", null);
	for (let i = 0; i < 10; i++) await desktop.emit(i % 2 ? "tauri://focus" : "tauri://blur", null);
	await fullScreen(false);
	for (let i = 0; i < 10; i++) await desktop.emit("tauri://resize", { width: 1200 + i * 10, height: 700 });
	// Without the player's code, the window would turn solid before the player can draw.
	await expect.poll(() => fetched, { timeout: 15_000 }).toContain("Immersive");
	await openFullScreenPlayer(page);
	await page.waitForTimeout(250);
	await page.keyboard.press("Escape");
	await expect(fullScreenPlayer(page)).toHaveCount(0);
	await desktop.emit("tauri://focus", null);
	await page.waitForTimeout(250);
	await expectGlass(page, 40, "back in a window");
	// Every frame is either the glass (60 % covered) or solid album colours: the backdrop's or the player's.
	const frames = await backgroundFrames(page);
	const playerWaves = (f: BackgroundFrame) => f.sig.endsWith(",1.00");
	const colours = (f: BackgroundFrame) => f.sig.includes("backdrop=album") || playerWaves(f);
	expect(
		frames.filter((f) => f.coverage !== 0.6 && !(f.coverage === 1 && colours(f))),
		frames.map((f) => `${f.coverage} ${f.sig}`).join("\n"),
	).toEqual([]);
	expect(errors).toEqual([]);
});

test("the full-screen player opens and closes over the album background, never a bare canvas [all sizes]", async ({
	page,
}) => {
	const errors = trackErrors(page);
	await recordBackground(page);
	await seedDemo(page, { albumBackground: "always", motion: "full" });
	await visit(page);
	await expect(page.getByTestId("album-backdrop").locator("[data-renderer]")).toBeVisible();
	for (const time of ["first", "second"]) {
		await clearBackgroundFrames(page);
		await page.locator("body").press("f");
		await expect(fullScreenPlayer(page).locator("[data-renderer]")).toBeVisible();
		await page.waitForTimeout(400);
		await page.keyboard.press("Escape");
		await expect(fullScreenPlayer(page)).toHaveCount(0);
		await page.waitForTimeout(300);
		// The app is hidden at once while the player fades in, so the album colours stay under it.
		const frames = await backgroundFrames(page);
		expect(
			frames.filter((f) => !f.sig.includes("backdrop=album")),
			`${time} time:\n${frames.map((f) => `${f.coverage} ${f.sig}`).join("\n")}`,
		).toEqual([]);
	}
	expect(errors).toEqual([]);
});

test("a solid window has no holes through to the desktop where the waves are partly covered", async ({ page }) => {
	await fakeDesktop(page);
	await seedDemo(page, { albumBackground: "always", motion: "reduced" });
	await visit(page);
	await expectGlass(page, null, "in a window");
	// With the player below the title bar, the album colours show only in the strip above it.
	await page.locator("body").press("f");
	await expect(fullScreenPlayer(page).locator("[data-renderer]")).toBeVisible();
	await page.keyboard.press("F11");
	await expect(fullScreenPlayer(page)).toHaveCSS("top", "36px");
	await page.waitForTimeout(400);
	await expectGlass(page, null, "the full-screen player in a window");
});

for (const theme of THEMES) {
	test(`${theme}: every transparency level paints the right glass in a window, maximised, full screen and the full-screen player`, async ({
		page,
	}) => {
		const errors = trackErrors(page);
		const desktop = await fakeDesktop(page);
		await seedDemo(page, { theme, motion: "reduced" });
		await visit(page);
		const variants: { level: number | null; settings: Record<string, unknown> }[] = [
			{ level: null, settings: { transparency: false } },
			{ level: 10, settings: { transparency: true, transparencyLevel: 10, ambient: false, desktopEffect: "mica" } },
			{ level: 50, settings: { transparency: true, transparencyLevel: 50, ambient: true, desktopEffect: "acrylic" } },
			{
				level: 90,
				settings: {
					transparency: true,
					transparencyLevel: 90,
					ambient: true,
					desktopEffect: "none",
					performance: true,
				},
			},
		];
		for (const { level, settings } of variants) {
			await restartWith(page, desktop, { theme, ...settings });
			const check = async (where: string, windowed: boolean) => {
				const glass = await seeThrough(page);
				// Windows can't keep a full-screen window see-through.
				if (level === null || windowed) expect(glass, `${level}% ${where}: see-through`).toBe(level !== null);
				await expectGlass(page, glass ? level : null, `${level}% ${where}`);
				expect(await sidewaysScroll(page), `${level}% ${where}: scrolls sideways`).toBeLessThanOrEqual(1);
			};
			await check("in a window", true);
			await titleBar(page).click();
			await expect(page.getByRole("button", { name: "Restore" })).toBeVisible();
			await check("maximised", true);
			await page.keyboard.press("F11");
			await expect(titleBar(page)).toHaveCount(0);
			await check("full screen", false);
			await openFullScreenPlayer(page);
			await expect(fullScreenPlayer(page)).toHaveCSS("top", "0px");
			await check("full screen, full-screen player", false);
			await page.keyboard.press("Escape");
			await expect(fullScreenPlayer(page)).toHaveCount(0);
			if (settings.performance) {
				const effects = await page.evaluate(() => ({
					glow: getComputedStyle(document.documentElement).getPropertyValue("--accent-glow").trim(),
					blur: getComputedStyle(document.querySelector("#main .card")!).backdropFilter,
				}));
				expect(effects, `${level}% performance mode`).toEqual({ glow: "transparent", blur: "none" });
				for (const waves of await page.locator("[data-renderer]").all())
					await expect(waves).toHaveAttribute("data-motion", "still");
			}
		}
		expect(errors).toEqual([]);
	});
}

test("the title bar, the full-screen player and the glass fit every window size", async ({ page }) => {
	const errors = trackErrors(page);
	await fakeDesktop(page);
	await seedDemo(page, { transparency: true, transparencyLevel: 40, ambient: true, motion: "reduced" });
	for (const [width, height] of [
		[800, 600],
		[1280, 800],
		[1920, 1080],
		[2560, 1440],
		[3840, 1080],
	]) {
		const size = `${width}×${height}`;
		await page.setViewportSize({ width, height });
		await visit(page);
		expect((await titleBar(page).boundingBox())?.y, size).toBe(0);
		await expectGlass(page, 40, `${size}: glass edge to edge`);
		expect(await sidewaysScroll(page), size).toBeLessThanOrEqual(1);
		await openFullScreenPlayer(page);
		await page.keyboard.press("b");
		await expect(fullScreenPlayer(page)).toHaveAttribute("aria-label", "Full-screen player and lyrics");
		await expect.poll(() => fullScreenPlayer(page).boundingBox(), size).toEqual({ x: 0, y: 0, width, height });
		await page.keyboard.press("F11");
		await expect.poll(() => fullScreenPlayer(page).boundingBox(), size).toEqual({ x: 0, y: 36, width, height: height - 36 });
		expect(
			await fullScreenPlayer(page).evaluate((el) => el.scrollWidth <= el.clientWidth),
			`${size}: the player scrolls sideways`,
		).toBe(true);
		await expectGlass(page, 40, `${size}: the player is the same glass`);
		await page.keyboard.press("Escape");
		await expect(fullScreenPlayer(page)).toHaveCount(0);
	}
	expect(errors).toEqual([]);
});

test("the full-screen player and lyrics sit on the same glass as the app, at every size [all sizes]", async ({
	page,
}) => {
	const errors = trackErrors(page);
	await seedDemo(page, { transparency: true, transparencyLevel: 40, ambient: true, motion: "reduced" });
	await visit(page);
	await expectGlass(page, 40, "Overview");
	await page.goto("/lyrics");
	await expect(page.locator(".lyric-line").first()).toBeVisible();
	await expectGlass(page, 40, "the Lyrics page");
	await page.getByRole("button", { name: "Full-screen lyrics" }).click();
	await expect(fullScreenPlayer(page)).toBeVisible();
	const { width, height } = page.viewportSize()!;
	await expect.poll(() => fullScreenPlayer(page).boundingBox()).toEqual({ x: 0, y: 0, width, height });
	for (const view of ["Lyrics", "Both", "Cover"]) {
		await wakePlayerControls(page);
		await fullScreenPlayer(page).getByRole("radio", { name: view }).click();
		await expect(fullScreenPlayer(page).getByRole("radio", { name: view })).toHaveAttribute("aria-checked", "true");
		await expectGlass(page, 40, view);
		expect(await fullScreenPlayer(page).evaluate((el) => el.scrollWidth <= el.clientWidth), `${view}: scrolls sideways`).toBe(
			true,
		);
	}
	expect(errors).toEqual([]);
});
