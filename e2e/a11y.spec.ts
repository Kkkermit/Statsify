import { expect, test, type Locator, type Page } from "@playwright/test";
import {
	box,
	cssVar,
	customiseBar,
	EVERY_WIDGET,
	fullScreenPlayer,
	lastWidget,
	noSeriousA11y,
	openFullScreenPlayer,
	paintCanvas,
	playerBar,
	playlistCard,
	seedColours,
	seedDemo,
	seedLayout,
	seedStorage,
	settled,
	startCustomising,
	THEMES,
	trackErrors,
	visit,
	widget,
} from "./helpers";
import { mockSpotify } from "./mock-spotify";
import { colourAt, contrastOf } from "./pixels";
import { flatCover } from "./respond";

/**
 * WCAG 2.2 AA beyond the pages as they open (app.spec.ts): every theme with extreme accents and tints,
 * see-through, with menus, dialogs and sheets open; contrast axe can't see; and the keyboard.
 */

/** The focus ring stands out from the background and every panel, as the page has them now (WCAG 1.4.11). */
async function ringStandsOut(page: Page, label: string, drawn?: string) {
	const { token, surfaces } = await page.evaluate(() => {
		const root = getComputedStyle(document.documentElement);
		const get = (name: string) => root.getPropertyValue(name).trim();
		return { token: get("--accent-text"), surfaces: ["--bg", "--surface-1", "--surface-2", "--surface-3"].map(get) };
	});
	for (const surface of surfaces)
		expect(await contrastOf(page, drawn ?? token, surface), `${label}: focus ring on ${surface}`).toBeGreaterThanOrEqual(3);
}

test.describe("every theme, see-through or not, with any accent", () => {
	// The accents hardest to keep readable, and the most see-through the window gets.
	const looks: { name: string; settings: Record<string, unknown> }[] = [
		{ name: "opaque", settings: {} },
		{ name: "90 % see-through, Mono", settings: { transparency: true, transparencyLevel: 90, accent: "white" } },
		{ name: "custom yellow", settings: { accent: "custom", accentColor: "#ffff00" } },
		{ name: "custom black", settings: { accent: "custom", accentColor: "#000000" } },
	];
	for (const theme of THEMES) {
		for (const look of looks) {
			test(`${theme}, ${look.name}: pages pass axe and the focus ring stands out`, async ({ page }) => {
				const errors = trackErrors(page);
				await seedDemo(page, { theme, motion: "reduced", ...look.settings });
				for (const path of ["/", "/insights", "/settings"]) {
					await visit(page, path);
					await page.waitForLoadState("networkidle");
					await settled(page);
					if (look.settings.transparency) await paintCanvas(page);
					await noSeriousA11y(page, `${theme} ${look.name} ${path}`);
				}

				const radio = page.getByRole("radiogroup", { name: "Theme" }).locator('[aria-checked="true"]');
				await radio.focus();
				// The ring shows for focus given by the keyboard.
				await page.keyboard.press("Tab");
				await page.keyboard.press("Shift+Tab");
				await expect(radio).toBeFocused();
				const ring = await radio.evaluate((el) => {
					const { outlineStyle: style, outlineColor: color } = getComputedStyle(el);
					return { style, color };
				});
				expect(ring.style).toBe("solid");
				await ringStandsOut(page, `${theme} ${look.name}`, ring.color);
				expect(errors).toEqual([]);
			});
		}
	}
});

test.describe("overlays", () => {
	test("a toast from inside a dialog shows on top of it, is in it for screen readers, and can be dismissed there", async ({ page }) => {
		await seedDemo(page, { motion: "reduced" });
		await visit(page);
		await page.keyboard.press("Control+Shift+L");
		const dialog = page.getByRole("dialog", { name: "Developer log" });
		await dialog.getByRole("button", { name: "Developer tools" }).click();
		const toast = dialog.locator("[data-toast]").filter({ hasText: "Use your browser's developer tools" });
		await expect(toast).toBeVisible();
		await expect
			.poll(() =>
				toast.evaluate((el) => {
					const r = el.getBoundingClientRect();
					return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
				}),
			)
			.toBe(true);
		await toast.getByRole("button", { name: "Dismiss notification" }).click();
		await expect(toast).toHaveCount(0);
		await expect(dialog).toBeVisible();
	});

	for (const theme of ["midnight", "light"] as const) {
		test(`${theme}: dialogs, menus, sheets and the full-screen player pass axe`, async ({ page }) => {
			test.setTimeout(120_000);
			const errors = trackErrors(page);
			await seedDemo(page, { theme, motion: "reduced" });
			await visit(page, "/top/tracks");
			await settled(page);

			await page
				.getByRole("button", { name: /^More options for/ })
				.first()
				.click();
			await expect(page.getByRole("menu")).toBeVisible();
			await noSeriousA11y(page, "track menu");
			await page.keyboard.press("Escape");

			await page.getByRole("button", { name: "Account" }).click();
			await expect(page.getByRole("menu", { name: "Account" })).toBeVisible();
			await noSeriousA11y(page, "account menu");
			await page.keyboard.press("Escape");

			await page.mouse.click(700, 420, { button: "right" });
			await expect(page.getByRole("menu", { name: "Menu" })).toBeVisible();
			await noSeriousA11y(page, "right-click menu");
			await page.keyboard.press("Escape");

			await page.keyboard.press("Control+Shift+L");
			await expect(page.getByRole("dialog", { name: "Developer log" })).toBeVisible();
			await noSeriousA11y(page, "developer log");
			await page.keyboard.press("Control+Shift+L");
			await expect(page.getByRole("dialog", { name: "Developer log" })).toBeHidden();

			await page.locator("body").press("?");
			await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
			await noSeriousA11y(page, "shortcuts dialog");
			await page.keyboard.press("Escape");

			await page
				.getByRole("region", { name: "Player" })
				.getByRole("button", { name: /Change device|Connect to a device/ })
				.click();
			await expect(page.getByRole("dialog", { name: "Connect to a device" })).toBeVisible();
			await noSeriousA11y(page, "devices dialog");
			await page.keyboard.press("Escape");

			const song = page
				.locator("#main")
				.getByRole("button", { name: /^Play / })
				.first();
			await page
				.getByRole("button", { name: /^More options for/ })
				.first()
				.click();
			await page.getByRole("menuitem", { name: "Your listening stats" }).click();
			await expect(page.getByRole("dialog")).toBeVisible();
			await settled(page);
			await noSeriousA11y(page, "song sheet");
			await page.keyboard.press("Escape");
			await expect(page.getByRole("dialog")).toBeHidden();

			await page
				.getByRole("button", { name: /^More options for/ })
				.first()
				.click();
			await page.getByRole("menuitem", { name: "Play 30-second preview" }).click();
			await expect(page.getByRole("complementary", { name: /preview/i })).toBeVisible();
			await noSeriousA11y(page, "preview dock");
			await page.keyboard.press("Escape");

			await page
				.getByRole("button", { name: /^More options for/ })
				.first()
				.click();
			await page.getByRole("menuitem", { name: "Copy link" }).click();
			await expect(page.getByText(/Link copied|Couldn't copy/)).toBeVisible();
			await noSeriousA11y(page, "toast");

			await song.hover();
			await playerBar(page).getByRole("button", { name: "Full-screen player" }).click();
			for (const [key, name] of [
				["c", "Full-screen player"],
				["l", "Full-screen lyrics"],
				["b", "Full-screen player and lyrics"],
			] as const) {
				await page.keyboard.press(key);
				await expect(page.getByRole("dialog", { name })).toBeVisible();
				await noSeriousA11y(page, name);
			}
			await page.keyboard.press("Escape");

			await page.goto("/library");
			await page.getByRole("button", { name: "New folder" }).click();
			await expect(page.getByRole("dialog")).toBeVisible();
			await noSeriousA11y(page, "folder dialog");
			await page.keyboard.press("Escape");

			await page.goto("/settings");
			await page.getByRole("radio", { name: "Custom colour" }).click();
			await expect(page.getByRole("slider", { name: "Hue" })).toBeVisible();
			await noSeriousA11y(page, "custom accent");
			expect(errors).toEqual([]);
		});
	}

	test("the phone's More sheet and mini player pass axe [all sizes]", async ({ page, isMobile }) => {
		test.skip(!isMobile, "The More sheet is the phone's navigation");
		await seedDemo(page, { motion: "reduced" });
		await visit(page);
		const more = page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "More" });
		await more.click();
		const sheet = page.getByRole("dialog", { name: "More" });
		await expect(sheet).toBeVisible();
		await noSeriousA11y(page, "More sheet");
		await page.keyboard.press("Escape");
		await expect(sheet).toBeHidden();
		await expect(more).toBeFocused();
	});
});

test.describe("keyboard", () => {
	test("Tab out of a menu goes on to the next control, not off the page", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/top/tracks");
		const button = page.getByRole("button", { name: /^More options for/ }).first();
		await button.focus();
		await page.keyboard.press("Enter");
		await expect(page.getByRole("menu")).toBeVisible();
		await page.keyboard.press("Tab");
		await expect(page.getByRole("menu")).toBeHidden();
		const after = await page.evaluate(
			() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.tagName,
		);
		expect(after).not.toBe("BODY");
		await page.keyboard.press("Shift+Tab");
		await expect(button).toBeFocused();
	});

	test("Add to folder, opened from a playlist card's menu, gives focus back to it when it closes", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/library");
		const more = page.getByRole("button", { name: "More for Focus Flow" });
		const dialog = page.getByRole("dialog", { name: "Add to folder" });
		for (const close of ["Escape", "Enter"]) {
			await more.focus();
			await page.keyboard.press("Enter");
			await page.getByRole("menuitem", { name: "Add to folder…" }).press("Enter");
			await expect(dialog).toBeVisible();
			if (close === "Enter") await dialog.getByRole("button", { name: "Close" }).focus();
			await page.keyboard.press(close);
			await expect(dialog).toBeHidden();
			await expect(more).toBeFocused();
		}
	});

	test("focus is always visible: cards, menu items and text fields", async ({ page }) => {
		await seedDemo(page, { theme: "light" });
		await page.goto("/library");
		const card = playlistCard(page, "Focus Flow");
		await page.getByRole("link", { name: "Focus Flow", exact: true }).focus();
		await page.keyboard.press("Shift+Tab");
		await page.keyboard.press("Tab");
		const ring = await card.evaluate((el) => ({
			style: getComputedStyle(el).outlineStyle,
			width: parseFloat(getComputedStyle(el).outlineWidth),
			color: getComputedStyle(el).outlineColor,
		}));
		expect(ring.style).toBe("solid");
		expect(ring.width).toBeGreaterThanOrEqual(2);
		expect(await contrastOf(page, ring.color, "#ffffff")).toBeGreaterThanOrEqual(3);

		await page.getByRole("button", { name: "Account" }).focus();
		await page.keyboard.press("Enter");
		const item = page.getByRole("menu", { name: "Account" }).getByRole("menuitem").first();
		await expect(item).toBeFocused();
		expect(await item.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("solid");
		await page.keyboard.press("Escape");

		await page.locator("#global-search").focus();
		const field = await page
			.locator("#global-search")
			.evaluate((el) => getComputedStyle(el.closest("label")!).borderColor);
		expect(await contrastOf(page, field, "#f3f5f1")).toBeGreaterThanOrEqual(3);
	});

	test("an artist link cut off by a narrow row slides into view when focused [all sizes]", async ({
		page,
		isMobile,
	}) => {
		test.skip(!isMobile, "Rows are only this narrow on phones");
		await seedDemo(page);
		await page.goto("/top/tracks");
		await expect(page.locator('#main [role="row"] a[href^="/artist/"]').first()).toBeVisible();
		// A link whose end (or all of it) is past the "…" of its truncated line.
		const found = await page.evaluate(() => {
			const links = Array.from(document.querySelectorAll<HTMLElement>('#main [role="row"] a[href^="/artist/"]'));
			const hidden = links.find((a) => {
				const line = a.closest<HTMLElement>(".truncate")!;
				return a.getBoundingClientRect().right > line.getBoundingClientRect().right + 1;
			});
			hidden?.setAttribute("data-cut-off", "");
			return Boolean(hidden);
		});
		expect(found).toBe(true);
		const link = page.locator("[data-cut-off]");
		await link.focus();
		const seen = await link.evaluate((a) => {
			const line = a.closest<HTMLElement>(".truncate")!;
			const r = a.getBoundingClientRect();
			const box = line.getBoundingClientRect();
			return {
				inside: r.left >= box.left - 1 && r.right <= box.right + 1,
				overflow: getComputedStyle(line).textOverflow,
			};
		});
		expect(seen).toEqual({ inside: true, overflow: "clip" });
		await page.keyboard.press("Tab");
		expect(await link.evaluate((a) => a.closest<HTMLElement>(".truncate")!.scrollLeft)).toBe(0);

		// On the narrowest phone the name is wider than its line, so focus shows where it starts.
		await page.setViewportSize({ width: 320, height: 640 });
		await link.focus();
		const start = await link.evaluate((a) => {
			const r = a.getBoundingClientRect();
			const box = a.closest<HTMLElement>(".truncate")!.getBoundingClientRect();
			return { wider: r.width > box.width, startShows: Math.abs(r.left - box.left) <= 1 };
		});
		expect(start).toEqual({ wider: true, startShows: true });
	});

	test("a playlist that can't load still has its one h1: the error", async ({ page }) => {
		await mockSpotify(page, { fail: { "/playlists/": 500 } });
		await page.goto("/playlist/broken");
		const alert = page.getByRole("alert").filter({ hasText: /spotify had a problem/i });
		await expect(alert).toBeVisible({ timeout: 20_000 });
		await expect(alert.getByRole("heading", { level: 1 })).toBeVisible();
		await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
		await noSeriousA11y(page, "playlist error");
	});

	test("a wrong Client ID in Settings is explained next to the field", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/settings");
		const field = page.getByLabel("Spotify Client ID");
		await field.fill("nope");
		await page.getByRole("button", { name: "Save", exact: true }).click();
		await expect(field).toBeFocused();
		await expect(field).toHaveAttribute("aria-invalid", "true");
		await expect(field).toHaveAccessibleDescription(/doesn't look right/);
		await field.fill("0123456789abcdef0123456789abcdef");
		await page.getByRole("button", { name: "Save", exact: true }).click();
		await expect(field).not.toHaveAttribute("aria-invalid", "true");
	});

	test("the theme picker is one tab stop that arrow keys move through", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/settings");
		const group = page.getByRole("radiogroup", { name: "Theme" });
		await expect(group.locator('[tabindex="0"]')).toHaveCount(1);
		await group.getByRole("radio", { name: /^Midnight/ }).focus();
		await page.keyboard.press("ArrowRight");
		await expect(group.getByRole("radio", { name: /^OLED/ })).toBeFocused();
		await expect(group.getByRole("radio", { name: /^OLED/ })).toHaveAttribute("aria-checked", "true");
		await expect(page.locator("html")).toHaveAttribute("data-theme", "oled");
	});

	test("single-key shortcuts can be turned off; Shift and Ctrl ones keep working", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/settings");
		const toggle = page.getByRole("switch", { name: "Single-key shortcuts" });
		await expect(toggle).toHaveAttribute("aria-checked", "true");
		await toggle.click();
		await expect(toggle).toHaveAttribute("aria-checked", "false");
		await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

		for (const key of ["?", "g", "t", "f", "["]) await page.locator("body").press(key);
		await expect(page).toHaveURL(/\/settings$/);
		await expect(page.getByRole("dialog")).toHaveCount(0);
		await page.locator("body").press("Control+k");
		await expect(page.locator("#global-search")).toBeFocused();

		await toggle.click();
		await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
		await page.locator("body").press("?");
		await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
	});
});

test.describe("below the fold", () => {
	test("ranking rows: each name holds all the words its row shows, and the whole row shows focus [all sizes]", async ({ page }) => {
		await seedDemo(page, { motion: "reduced" });
		// axe judges only what is on screen, so make the window as tall as the list.
		await page.setViewportSize({ width: page.viewportSize()!.width, height: 3000 });
		await page.goto("/streams");
		const list = page.getByRole("list", { name: /^Your songs/ });
		await expect(list).toBeVisible();
		await settled(page);
		await noSeriousA11y(page, "streams rankings");

		const row = list.getByRole("listitem").first();
		const open = row.getByRole("button", { name: /\. Show details$/ });
		await expect(open).toHaveAccessibleName(/: \d+ streams?, .+, first listened .+, last listened .+\. Show details$/);
		await open.focus();
		expect(await open.evaluate((b) => b.matches(":focus-visible"))).toBe(true);
		expect(await row.evaluate((li) => getComputedStyle(li.firstElementChild!).outlineStyle)).toBe("solid");
		// A click on the row's figures opens the details too.
		const r = await box(row);
		await page.mouse.click(r.x + r.width - 12, r.y + r.height / 2);
		await expect(page.getByRole("dialog")).toBeVisible();
	});
});

test.describe("customising, New releases and colours, in every theme", () => {
	for (const theme of THEMES) {
		test(`${theme}: widgets, customise mode, View options, New releases and Settings pass axe, plain, tinted and see-through`, async ({
			page,
		}) => {
			test.setTimeout(150_000);
			const errors = trackErrors(page);
			await seedDemo(page, { theme, motion: "reduced" });
			await seedLayout(page, { overview: EVERY_WIDGET });
			await page.goto("/");
			await expect(lastWidget(page)).toBeVisible();
			// As tall as the page: axe judges only what is on screen.
			await page.setViewportSize({ width: 1366, height: 4200 });
			await settled(page);
			await noSeriousA11y(page, `${theme}: Overview with every widget`);

			await startCustomising(page);
			await noSeriousA11y(page, `${theme}: customise mode`);
			await page.getByRole("button", { name: "Options for Top tracks" }).click();
			await expect(page.getByRole("menu", { name: "Options for Top tracks" })).toBeVisible();
			await noSeriousA11y(page, `${theme}: a widget's menu`);
			await page.keyboard.press("Escape");
			await customiseBar(page).getByRole("button", { name: "Add widget" }).click();
			await expect(page.getByRole("dialog", { name: "Add widget" })).toBeVisible();
			await noSeriousA11y(page, `${theme}: widget gallery`);
			await page.keyboard.press("Escape");
			await customiseBar(page).getByRole("button", { name: "Done" }).click();
			await page.setViewportSize({ width: 1366, height: 768 });

			for (const path of ["/top/tracks", "/library"]) {
				await page.goto(path);
				await page.getByRole("button", { name: "View options", exact: true }).click();
				await expect(page.getByRole("menu", { name: "View options" })).toBeVisible();
				await noSeriousA11y(page, `${theme}: View options on ${path}`);
				await page.keyboard.press("Escape");
			}

			await page.goto("/releases");
			await expect(page.locator("#main time").first()).toBeVisible();
			await settled(page);
			await noSeriousA11y(page, `${theme}: New releases`);

			await page.goto("/insights");
			await expect(page.getByRole("heading", { level: 1, name: "Insights" })).toBeVisible();
			await startCustomising(page);
			await page.getByRole("button", { name: "Options for Records" }).click();
			await page.getByRole("menuitem", { name: "Hide" }).click();
			await expect(page.getByRole("button", { name: "Show Records" })).toBeVisible();
			await settled(page);
			await noSeriousA11y(page, `${theme}: Insights in customise mode, a section hidden`);
			await page.getByRole("button", { name: "Show Records" }).click();
			await page.keyboard.press("Escape");

			await page.goto("/settings");
			await page.setViewportSize({ width: 1366, height: 3200 });
			await page
				.getByRole("radiogroup", { name: "Background tint" })
				.getByRole("radio", { name: "Your colour" })
				.click();
			await page.getByRole("radiogroup", { name: "Tint colour" }).getByRole("radio", { name: "Purple" }).click();
			await page.getByRole("radiogroup", { name: "Tint strength" }).getByRole("radio", { name: "Strong" }).click();
			await page.getByRole("radiogroup", { name: "Chart colour" }).getByRole("radio", { name: "Your colour" }).click();
			await page.getByRole("radiogroup", { name: "Your chart colour" }).getByRole("radio", { name: "Yellow" }).click();
			await settled(page);
			await noSeriousA11y(page, `${theme}: Settings › Colours and Layout, tinted`);
			await ringStandsOut(page, `${theme} tinted`);
			await page.goto("/");
			await expect(lastWidget(page)).toBeVisible();
			await page.setViewportSize({ width: 1366, height: 4200 });
			await settled(page);
			await noSeriousA11y(page, `${theme}: Overview with every widget, tinted`);

			await page.evaluate(() => {
				const saved = JSON.parse(localStorage.getItem("ss.settings")!);
				saved.state = { ...saved.state, transparency: true, transparencyLevel: 90 };
				localStorage.setItem("ss.settings", JSON.stringify(saved));
			});
			await page.reload();
			await expect(lastWidget(page)).toBeVisible();
			await settled(page);
			await paintCanvas(page);
			await noSeriousA11y(page, `${theme}: Overview with every widget, tinted, 90 % see-through`);
			await ringStandsOut(page, `${theme} tinted, see-through`);
			expect(errors).toEqual([]);
		});
	}
});

test.describe("album colours from extreme covers", () => {
	/** One flat colour for each album that Next comes to (it steps 13 songs). A cover without colour leaves your accent. */
	const COVERS = [
		{ album: "album13", fill: "#ffff00", name: "yellow", colourful: true },
		{ album: "album26", fill: "#ffffff", name: "white", colourful: false },
		{ album: "album39", fill: "#1a0033", name: "near-black purple", colourful: true },
		{ album: "album52", fill: "#000000", name: "black", colourful: false },
		{ album: "album65", fill: "#ccffcc", name: "pale green", colourful: true },
		{ album: "album78", fill: "#808080", name: "grey", colourful: false },
	];
	for (const theme of THEMES) {
		test(`${theme}: the accent and a strong tint from the brightest, darkest and colourless covers pass axe, and the focus ring stands out`, async ({
			page,
		}) => {
			test.setTimeout(120_000);
			const errors = trackErrors(page);
			await mockSpotify(page, { settings: { theme, motion: "reduced", accent: "blue" } });
			await page.route("https://i.scdn.co/**", (route) => {
				const cover = COVERS.find((c) => route.request().url().endsWith(`/${c.album}-64`));
				return cover ? flatCover(route, cover.fill) : route.fallback();
			});
			await seedColours(page, { accentFrom: "album", tint: "album", tintStrength: 3 });
			await page.goto("/");
			const player = playerBar(page);
			const song = player.locator('a[href^="/album/"]');
			await expect(song).toHaveText("Track 1");
			const accent = () => cssVar(page, "--accent");
			// The first song has no cover.
			await expect.poll(accent).toMatch(/^#[0-9a-f]{6}$/);
			const own = await accent();
			let before = own;
			for (const [i, cover] of COVERS.entries()) {
				// Colours wait for a pause between quick skips.
				await page.waitForTimeout(1_600);
				await player.getByRole("button", { name: "Next", exact: true }).click();
				await expect(song).toHaveText(`Track ${14 + 13 * i}`);
				// High contrast keeps your own accent.
				if (theme === "contrast" || !cover.colourful) await expect.poll(accent, { message: cover.name }).toBe(own);
				else await expect.poll(accent, { message: cover.name }).not.toBe(before);
				before = await accent();
				await settled(page);
				await noSeriousA11y(page, `${theme}, ${cover.name} cover`);
				await ringStandsOut(page, `${theme}, ${cover.name} cover`);
			}
			expect(errors).toEqual([]);
		});
	}
});

test.describe("phones and 200 % zoom", () => {
	for (const size of [
		{ width: 320, height: 640, name: "a 320 px phone" },
		{ width: 640, height: 360, name: "200 % zoom" },
	])
		test(`on ${size.name}, customise mode, the gallery, View options, New releases and the Layout settings fit the window`, async ({
			page,
		}) => {
			test.setTimeout(90_000);
			await page.setViewportSize(size);
			await seedDemo(page, { motion: "reduced" });
			await visit(page);
			/** Nothing reaches past the window's right edge, and open menus and dialogs are inside it. */
			const fits = async (label: string) => {
				const report = await page.evaluate(() => {
					const main = document.getElementById("main");
					const sideways = Math.max(
						document.documentElement.scrollWidth - window.innerWidth,
						main ? main.scrollWidth - main.clientWidth : 0,
					);
					const outside = Array.from(
						document.querySelectorAll<HTMLElement>('[role="menu"], [role="dialog"], dialog[open]'),
					)
						.filter((el) => el.checkVisibility())
						.map((el) => ({ el, r: el.getBoundingClientRect() }))
						.filter(
							({ r }) =>
								r.left < 0 || r.top < 0 || r.right > window.innerWidth + 0.5 || r.bottom > window.innerHeight + 0.5,
						)
						.map(({ el }) => el.getAttribute("aria-label") ?? el.tagName);
					return { sideways, outside };
				});
				expect(report, label).toEqual({ sideways: 0, outside: [] });
			};
			await startCustomising(page);
			await fits("customise mode");
			await page.getByRole("button", { name: "Options for Top tracks" }).click();
			await expect(page.getByRole("menu", { name: "Options for Top tracks" })).toBeVisible();
			await fits("a widget's menu");
			await page.getByRole("menu").getByRole("menuitem", { name: "Move to bottom" }).click();
			await customiseBar(page).getByRole("button", { name: "Add widget" }).click();
			await expect(page.getByRole("dialog", { name: "Add widget" })).toBeVisible();
			await fits("the widget gallery");
			await noSeriousA11y(page, `${size.name}: the widget gallery`);
			await page.keyboard.press("Escape");
			await customiseBar(page).getByRole("button", { name: "Done" }).click();

			await page.goto("/library");
			await page.getByRole("button", { name: "View options", exact: true }).click();
			await expect(page.getByRole("menu", { name: "View options" })).toBeVisible();
			await fits("View options");
			await page.keyboard.press("Escape");
			await page.goto("/releases");
			await expect(page.locator("#main time").first()).toBeVisible();
			await fits("New releases");
			await page.goto("/settings#layout");
			await expect(page.getByRole("region", { name: "Layout" }).getByRole("heading", { name: "Layout" })).toBeFocused();
			await fits("Settings › Layout");
			await page.getByRole("list", { name: "Music pages" }).getByRole("button", { name: "Options for Search" }).click();
			await expect(page.getByRole("menu", { name: "Options for Search" })).toBeVisible();
			await fits("a Settings row's menu");
			await noSeriousA11y(page, `${size.name}: Settings › Layout with a row's menu open`);
		});
});

test.describe("Windows contrast themes", () => {
	test("switches show whether they're on, and the New releases dot shows on the icons-only sidebar", async ({
		page,
	}) => {
		await page.emulateMedia({ forcedColors: "active", colorScheme: "dark" });
		await seedDemo(page, { motion: "reduced" });
		await seedLayout(page, { overview: [widget("new-releases")] });
		await seedStorage(page, { "ss.releases-seen": { demo: Date.now() - 5 * 86_400_000 } });
		await page.goto("/settings");
		/** The colours a switch is painted in: its track, and its knob. */
		const paint = (name: string) =>
			page.getByRole("switch", { name }).evaluate((el) => ({
				track: getComputedStyle(el).backgroundColor,
				knob: getComputedStyle(el.querySelector("span")!).backgroundColor,
			}));
		await page.getByRole("switch", { name: "Show Streams" }).click();
		const off = await paint("Show Streams");
		const on = await paint("Show Insights");
		const shared = await paint("Single-key shortcuts");
		for (const look of [off, on, shared]) expect(look.knob).not.toBe(look.track);
		expect(on.track).not.toBe(off.track);
		expect(shared).toEqual(on);

		// At a tablet's width the sidebar shows only icons, and a dot for the count.
		await page.setViewportSize({ width: 820, height: 1000 });
		await page.goto("/");
		const link = page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /^New releases ?, 2 new$/ });
		await expect(link).toBeVisible();
		const colours = await link.evaluate((a) => ({
			dot: getComputedStyle(a.querySelector("span.rounded-full")!).backgroundColor,
			behind: getComputedStyle(a.closest("aside, nav")!).backgroundColor,
		}));
		expect(colours.dot).not.toBe(colours.behind);
		expect(colours.dot).not.toBe("rgba(0, 0, 0, 0)");
	});

	for (const colorScheme of ["dark", "light"] as const)
		test(`${colorScheme}: what is chosen, sliders, charts and heatmaps stand out from the page`, async ({ page }) => {
			await page.emulateMedia({ forcedColors: "active", colorScheme });
			await seedDemo(page, { motion: "reduced" });
			await visit(page, "/insights");
			await settled(page);
			const main = page.getByRole("main");
			const canvas = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
			const fill = (part: Locator) => part.evaluate((el) => getComputedStyle(el).backgroundColor);
			const standsOut = (what: string, part: Locator, least = 3) =>
				expect.poll(async () => contrastOf(page, await fill(part), canvas), what).toBeGreaterThanOrEqual(least);

			const tabs = main.getByRole("radiogroup").first();
			await standsOut("the tab chosen", tabs.getByRole("radio", { checked: true }));
			await standsOut("where the sidebar says you are", page.locator('nav [aria-current="page"] .bg-accent').first());
			await standsOut("Play", playerBar(page).getByRole("button", { name: /^(Play|Pause)$/ }));
			const busiest = main.locator("[data-cell]").and(page.locator('[style*="--heat-5"]')).first();
			await standsOut("the busiest hour", busiest);
			await standsOut("the quietest hour", main.locator('[data-cell][style*="--heat-1"]').first(), 1.3);

			// A slider's track isn't a style to read: its pixels, in the played part, the rest and just above.
			const seek = await box(playerBar(page).getByRole("slider", { name: "Seek" }));
			const lightness = async (share: number, dy = -2) => {
				const [r, g, b] = await colourAt(page, seek.x + seek.width * share, seek.y + seek.height / 2 + dy);
				return Math.abs(r + g + b - (colorScheme === "dark" ? 0 : 765)) / 765;
			};
			const [played, rest, above] = [await lightness(0.05), await lightness(0.9), await lightness(0.9, -12)];
			expect(above).toBe(0);
			expect(rest, "the seek bar").toBeGreaterThan(0.1);
			expect(played, "how far it is").toBeGreaterThan(rest * 1.8);

			await visit(page, "/top/genres");
			await settled(page);
			await standsOut("a bar", main.locator("ol .bg-chart").first());
			await standsOut("a column", main.locator('[role="img"] .bg-chart').first());
			await visit(page, "/settings");
			await expect(main.getByRole("radio", { name: "Blue" })).toBeVisible();
			expect(await fill(main.getByRole("radio", { name: "Blue" }).locator("span"))).toBe("rgb(77, 171, 247)");

			// No album colours behind the full-screen player's text and controls.
			await openFullScreenPlayer(page);
			await expect(fullScreenPlayer(page).locator("[data-palette]")).toBeHidden();
		});
});
