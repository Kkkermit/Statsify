import { expect, test, type Page } from "@playwright/test";
import { fakeDesktop, type FakeDesktop } from "./fake-desktop";
import { noSeriousA11y, seedDemo, trackErrors, wakePlayerControls } from "./helpers";
import { backgroundFrames, clearBackgroundFrames, paintedAlpha, recordBackground, type BackgroundFrame } from "./pixels";

/**
 * The page's background in every window state: in a window, maximised, full screen (F11), the
 * full-screen player with and without the window full screen, focused or not, and through bursts
 * of resize, move and focus events. The page paints on top of the window's material, so a
 * see-through window must paint exactly the chosen level of glass and keep it steady, and a window
 * that can't be see-through (a full-screen desktop window) gets the background the user chose,
 * never a bare canvas. Desktop window states come from the fake Tauri bridge (fake-desktop.ts).
 */

const THEMES = ["midnight", "oled", "forest", "light", "contrast"] as const;

/**
 * 1.4.0's colours (`ss.colors`) at their strongest, beside the defaults: a tint of your own colour
 * (which tints the canvas too, without the album's glass) or the album's, and the album's accent.
 * They change the glass's colour, never how much of it there is or when.
 */
const COLOURS: { label: string; colours: Record<string, unknown> | null; ambient: boolean }[] = [
	{ label: "", colours: null, ambient: true },
	{
		label: ", with a pink tint and the album's accent",
		colours: { tint: "choice", tintColor: "#e64980", tintStrength: 3, accentFrom: "album" },
		ambient: false,
	},
	{
		label: ", with the album's tint and accent",
		colours: { tint: "album", tintStrength: 3, accentFrom: "album" },
		ambient: true,
	},
];

/** `ss.colors` as the app keeps it, seeded once per test. Call before page.goto(). */
async function seedColours(page: Page, colours: Record<string, unknown> | null) {
	if (!colours) return;
	await page.addInitScript((c) => {
		if (sessionStorage.getItem("colours-seeded")) return;
		sessionStorage.setItem("colours-seeded", "1");
		localStorage.setItem("ss.colors", JSON.stringify({ state: c, version: 1 }));
	}, colours);
}

/** Wait for the tint and the album's accent, when they're on, so nothing changes colour mid-measurement. */
async function coloursApplied(page: Page, colours: Record<string, unknown> | null) {
	if (!colours) return;
	const cssVar = (name: string) =>
		page.evaluate((n) => document.documentElement.style.getPropertyValue(n).trim(), name);
	await expect.poll(() => cssVar("--surface-1")).toMatch(/^#[0-9a-f]{6}$/);
	await expect.poll(() => cssVar("--accent")).not.toMatch(/^(#7ed957|)$/);
}

const seeThrough = async (page: Page) => (await page.locator("html").getAttribute("data-transparent")) === "true";
const titleBar = (page: Page) => page.getByRole("button", { name: /^(Maximise|Restore)$/ });
const player = (page: Page) => page.getByRole("dialog", { name: /^Full-screen/ });

/**
 * How opaque the page paints its barest glass: 1 - the transparency level (transparencyVars in
 * settings/apply.ts), or solid. The browser rounds half an alpha step either way.
 */
async function expectGlass(page: Page, level: number | null, message: string) {
	const { min } = await paintedAlpha(page);
	const expected = level === null ? 255 : 255 * (1 - level / 100);
	expect(Math.abs(min - expected), `${message}: painted alpha ${min}, expected ${expected}`).toBeLessThanOrEqual(1);
}

/** Neither the page nor its scrolling area scrolls sideways. */
const noSidewaysScroll = (page: Page) =>
	page.evaluate(() =>
		[document.documentElement, document.querySelector("#main")].every(
			(el) => !el || el.scrollWidth <= el.clientWidth + 1,
		),
	);

/** Change settings the way a restart with them saved would. The fake window starts over too. */
async function restartWith(page: Page, desktop: FakeDesktop, settings: Record<string, unknown>) {
	const saved = JSON.stringify({ state: { motion: "reduced", ...settings }, version: 2 });
	await page.evaluate((s) => localStorage.setItem("ss.settings", s), saved);
	// And in the shell's copy, which the app takes over the WebView's storage on start-up.
	desktop.savedState.set("ss.settings", saved);
	await page.reload();
	await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

/** The page hidden and shown again, as the WebView does while other windows cover the window. */
const coverAndUncover = (page: Page) =>
	page.evaluate(() => {
		for (const hidden of [true, false]) {
			Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
			Object.defineProperty(document, "visibilityState", {
				configurable: true,
				get: () => (hidden ? "hidden" : "visible"),
			});
			document.dispatchEvent(new Event("visibilitychange"));
		}
	});

/**
 * What dragging the window around, resizing it, covering it and clicking in and out of it sends
 * the page, spread over many frames, ending with another window active.
 */
async function moveResizeAndClickAway(page: Page, desktop: FakeDesktop) {
	for (let i = 0; i < 15; i++) {
		await desktop.emit("tauri://blur", null);
		await desktop.emit("tauri://move", { x: 40 + i * 9, y: 30 + i * 4 });
		await desktop.emit("tauri://resize", { width: 1366 - i * 3, height: 768 - i });
		await desktop.emit("tauri://focus", null);
	}
	await desktop.emit("tauri://scale-change", { scaleFactor: 1.5, size: { width: 2049, height: 1152 } });
	await coverAndUncover(page);
	await desktop.emit("tauri://blur", null);
}

test("a see-through window is glass from its very first frame, not a solid slab until the app is ready [all sizes]", async ({
	page,
}) => {
	await recordBackground(page);
	await seedDemo(page, { transparency: true, transparencyLevel: 40, ambient: true });
	await page.goto("/");
	await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
	await expect(page.getByTestId("album-backdrop")).toHaveAttribute("data-tint", "album");
	const frames = await backgroundFrames(page);
	// From the first frame the page paints (before the app's code has run) to the album tint: 40 % shows through.
	expect(frames.length).toBeGreaterThan(0);
	expect(
		frames.filter((f) => f.coverage !== 0.6),
		frames.map((f) => `${f.coverage} ${f.sig}`).join("\n"),
	).toEqual([]);
});

for (const { label, colours, ambient } of COLOURS.filter((c) => c.colours)) {
	test(`a see-through window is glass from its very first frame${label}, after a reload too`, async ({ page }) => {
		await recordBackground(page);
		await seedDemo(page, { transparency: true, transparencyLevel: 40, ambient });
		await seedColours(page, colours);
		// The first load works the colours out; the second starts from the ones it kept (index.html).
		for (const load of ["first", "second"]) {
			if (load === "first") await page.goto("/");
			else await page.reload();
			await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
			await coloursApplied(page, colours);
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

for (const { label, colours, ambient } of COLOURS) {
	test(`the background holds still and looks the same with another window active, through moves, resizes and focus changes, in every window state${label}`, async ({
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
		await seedColours(page, colours);
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		if (ambient) await expect(page.getByTestId("album-backdrop")).toHaveAttribute("data-tint", "album");
		await coloursApplied(page, colours);
		// Colours from the album: what they settle on after the start (SETTLE_MS in settings/apply.ts).
		if (colours) await page.waitForTimeout(1_600);

		// Keys and plain clicks only: the pointer never moves, so nothing is hovered and the
		// screenshots can be compared pixel for pixel.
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
					await page.locator("body").press("f");
					await expect(player(page)).toBeVisible();
					await page.keyboard.press("b");
					await expect(player(page)).toHaveAttribute("aria-label", "Full-screen player and lyrics");
				},
			],
			[
				"the full-screen player in a window",
				async () => {
					await page.keyboard.press("F11");
					await expect(titleBar(page)).toBeVisible();
					await expect(player(page)).toHaveCSS("top", "36px");
				},
			],
		];
		for (const [label, enter] of states) {
			await enter();
			// The player's controls fade once it's left alone: compare it faded both times.
			if (await player(page).count()) await expect(player(page)).toHaveAttribute("data-idle", "true");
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
			expect(await noSidewaysScroll(page), `${label}: scrolls sideways`).toBe(true);
		}
		// The controls come back on movement; then the player is checked as people see it.
		await page.mouse.move(20, 300);
		await expect(player(page)).toHaveAttribute("data-idle", "false");
		// Without the album's glass, the browser paints its own canvas colour behind the page (dark for
		// a dark theme), where axe would assume white: give the page that colour (as a11y.spec.ts does).
		if (!ambient) await page.addStyleTag({ content: "html { background-color: Canvas !important; }" });
		await noSeriousA11y(page, `full-screen player in a see-through window${label}`);
		expect(errors).toEqual([]);
		expect(await desktop.unknown()).toEqual([]);
		// Colours are the page's own business: the window's material was set once, whatever they did.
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
	await page.goto("/");
	await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
	await expect(page.getByTestId("album-backdrop")).toHaveAttribute("data-tint", "album");
	await expect.poll(() => desktop.materials()).toEqual(["acrylic"]);
	await clearBackgroundFrames(page);

	// In, a widget moved with the keys and one added from the gallery (a modal dialog), Reset, Done.
	const bar = page.getByRole("region", { name: "Customising Overview" });
	await page.getByRole("button", { name: "Customise", exact: true }).first().click();
	await expect(bar).toBeVisible();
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
	await page.goto("/");
	await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
	const backdrop = page.getByTestId("album-backdrop");
	await expectGlass(page, 40, "in a window");

	await page.keyboard.press("F11");
	await expect(titleBar(page)).toHaveCount(0);
	await desktop.emit("tauri://blur", null);
	if (await seeThrough(page)) {
		await expectGlass(page, 40, "full screen, still see-through");
	} else {
		// Solid: "Album colour background: In full screen" applies, as with transparency off.
		await expect(backdrop.locator("[data-renderer]")).toBeVisible();
		await expect(backdrop).toHaveCSS("opacity", "1");
		await expectGlass(page, null, "full screen, solid");
		// axe can't see the waves (a canvas that ignores the pointer) and would assume white behind
		// the text. backgrounds.spec.ts measures the text over the waves' real pixels, drawn the same
		// way in a window ("Always"); give axe the theme's canvas.
		const canvas = await page.addStyleTag({ content: "html { background-color: Canvas !important; }" });
		await noSeriousA11y(page, "full screen over the album background");
		await canvas.evaluate((el) => (el as HTMLStyleElement).remove());
	}
	await desktop.emit("tauri://focus", null);
	await page.keyboard.press("Escape");
	await expect(titleBar(page)).toBeVisible();
	await expectGlass(page, 40, "back in a window");

	// "Off" means off, even with album colours on for the see-through glass.
	await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Settings" }).click();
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
	// Chunks are named after their module plus a hash: /assets/Immersive-a1b2c3d4.js.
	const fetched: string[] = [];
	page.on("request", (request) => {
		const chunk = /\/assets\/([\w.-]+?)-[\w-]{8}\.js$/.exec(request.url())?.[1];
		if (chunk) fetched.push(chunk);
	});
	await seedDemo(page, {
		transparency: true,
		transparencyLevel: 40,
		desktopEffect: "acrylic",
		ambient: true,
		motion: "reduced",
	});
	await page.goto("/");
	await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
	await expect(page.getByTestId("album-backdrop")).toHaveAttribute("data-tint", "album");
	const fullScreen = async (on: boolean) => {
		await page.keyboard.press(on ? "F11" : "Escape");
		await expect(titleBar(page)).toHaveCount(on ? 0 : 1);
		await page.waitForTimeout(250);
	};
	// Full screen, then another window becomes active; another window first, then full screen;
	// leaving full screen and resizing while another window is active; quick focus changes.
	await fullScreen(true);
	await desktop.emit("tauri://blur", null);
	await fullScreen(false);
	await fullScreen(true);
	await desktop.emit("tauri://focus", null);
	for (let i = 0; i < 10; i++) await desktop.emit(i % 2 ? "tauri://focus" : "tauri://blur", null);
	await fullScreen(false);
	for (let i = 0; i < 10; i++) await desktop.emit("tauri://resize", { width: 1200 + i * 10, height: 700 });
	// The player's code is here before the first F (fetched once the window has loaded): otherwise
	// the window turns solid for full screen before the player can draw anything.
	await expect.poll(() => fetched, { timeout: 15_000 }).toContain("Immersive");
	await page.locator("body").press("f");
	await expect(player(page)).toBeVisible();
	await page.waitForTimeout(250);
	await page.keyboard.press("Escape");
	await expect(player(page)).toHaveCount(0);
	await desktop.emit("tauri://focus", null);
	await page.waitForTimeout(250);
	await expectGlass(page, 40, "back in a window");
	// Every frame painted either the glass (60 % covered) or, full screen, a solid window in the
	// album colours ("In full screen"; the player's own waves while it's open): no glass on glass,
	// no frame of nothing at all, and no bare canvas, near black in Midnight, in between.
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
	await page.goto("/");
	await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
	await expect(page.getByTestId("album-backdrop").locator("[data-renderer]")).toBeVisible();
	for (const time of ["first", "second"]) {
		await clearBackgroundFrames(page);
		await page.locator("body").press("f");
		await expect(player(page).locator("[data-renderer]")).toBeVisible();
		await page.waitForTimeout(400);
		await page.keyboard.press("Escape");
		await expect(player(page)).toHaveCount(0);
		await page.waitForTimeout(300);
		// The app behind is hidden at once, and the player fades in: over the album colours, which
		// stay (still) under it, never over the bare canvas.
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
	await page.goto("/");
	await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
	await expectGlass(page, null, "in a window");
	// The player below the title bar: the album colours show only in the strip above it.
	await page.locator("body").press("f");
	await expect(player(page).locator("[data-renderer]")).toBeVisible();
	await page.keyboard.press("F11");
	await expect(player(page)).toHaveCSS("top", "36px");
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
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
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
				// In a window the page is see-through exactly when transparency is on. Full screen may
				// be solid (Windows can't keep it see-through), but never see-through with it off.
				if (level === null || windowed) expect(glass, `${level}% ${where}: see-through`).toBe(level !== null);
				await expectGlass(page, glass ? level : null, `${level}% ${where}`);
				expect(await noSidewaysScroll(page), `${level}% ${where}: scrolls sideways`).toBe(true);
			};
			await check("in a window", true);
			await titleBar(page).click();
			await expect(page.getByRole("button", { name: "Restore" })).toBeVisible();
			await check("maximised", true);
			await page.keyboard.press("F11");
			await expect(titleBar(page)).toHaveCount(0);
			await check("full screen", false);
			await page.locator("body").press("f");
			await expect(player(page)).toBeVisible();
			await expect(player(page)).toHaveCSS("top", "0px");
			await check("full screen, full-screen player", false);
			await page.keyboard.press("Escape");
			await expect(player(page)).toHaveCount(0);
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
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		expect((await titleBar(page).boundingBox())?.y, size).toBe(0);
		await expectGlass(page, 40, `${size}: glass edge to edge`);
		expect(await noSidewaysScroll(page), size).toBe(true);
		await page.locator("body").press("f");
		await expect(player(page)).toBeVisible();
		await page.keyboard.press("b");
		await expect(player(page)).toHaveAttribute("aria-label", "Full-screen player and lyrics");
		await expect.poll(() => player(page).boundingBox(), size).toEqual({ x: 0, y: 0, width, height });
		await page.keyboard.press("F11");
		// Below the title bar, which stays usable, down to the bottom of the window.
		await expect.poll(() => player(page).boundingBox(), size).toEqual({ x: 0, y: 36, width, height: height - 36 });
		expect(
			await player(page).evaluate((el) => el.scrollWidth <= el.clientWidth),
			`${size}: the player scrolls sideways`,
		).toBe(true);
		await expectGlass(page, 40, `${size}: the player is the same glass`);
		await page.keyboard.press("Escape");
		await expect(player(page)).toHaveCount(0);
	}
	expect(errors).toEqual([]);
});

test("the full-screen player and lyrics sit on the same glass as the app, at every size [all sizes]", async ({
	page,
}) => {
	const errors = trackErrors(page);
	await seedDemo(page, { transparency: true, transparencyLevel: 40, ambient: true, motion: "reduced" });
	await page.goto("/");
	await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
	await expectGlass(page, 40, "Overview");
	await page.goto("/lyrics");
	await expect(page.locator(".lyric-line").first()).toBeVisible();
	await expectGlass(page, 40, "the Lyrics page");
	await page.getByRole("button", { name: "Full-screen lyrics" }).click();
	await expect(player(page)).toBeVisible();
	const { width, height } = page.viewportSize()!;
	await expect.poll(() => player(page).boundingBox()).toEqual({ x: 0, y: 0, width, height });
	for (const view of ["Lyrics", "Both", "Cover"]) {
		// Measuring the glass can take as long as the controls stay up.
		await wakePlayerControls(page);
		await player(page).getByRole("radio", { name: view }).click();
		await expect(player(page).getByRole("radio", { name: view })).toHaveAttribute("aria-checked", "true");
		await expectGlass(page, 40, view);
		expect(await player(page).evaluate((el) => el.scrollWidth <= el.clientWidth), `${view}: scrolls sideways`).toBe(
			true,
		);
	}
	expect(errors).toEqual([]);
});
