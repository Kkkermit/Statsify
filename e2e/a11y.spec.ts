import { expect, test, type Page } from "@playwright/test";
import { noSeriousA11y, seedDemo, settled, trackErrors } from "./helpers";
import { mockSpotify } from "./mock-spotify";

/**
 * WCAG 2.2 AA beyond the plain pages (app.spec.ts covers those): every theme with transparency and
 * extreme accent colours, open dialogs, menus, sheets and the full-screen player, and the
 * keyboard and pointer behaviour axe can't see (focus order and visibility, dragging alternatives,
 * single-key shortcuts, tooltips). Demo mode.
 *
 * From 1.4.0 (the end of the file): the Overview with every widget, customise mode, the widget
 * gallery, View options, New releases and Settings › Layout and Colours in every theme, plain, with
 * a strong tint and see-through; album colours from the brightest, darkest and colourless covers;
 * the focus ring on tinted panels; moving things (focus kept and in sight, clear of the customise
 * bar, announced, Esc, the menus and hints, nothing on touch, no motion); focus where controls go
 * away; the New releases badge, shortcut and dates; the start page; phones and 200 % zoom.
 */

const THEMES = ["midnight", "oled", "forest", "light", "contrast"] as const;

/** WCAG contrast ratio of two CSS colours (any format the browser parses), measured in the page. */
async function contrastOf(page: Page, a: string, b: string): Promise<number> {
	return page.evaluate(
		([x, y]) => {
			const canvas = document.createElement("canvas");
			canvas.width = canvas.height = 1;
			const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
			const lum = (color: string) => {
				ctx.clearRect(0, 0, 1, 1);
				ctx.fillStyle = color;
				ctx.fillRect(0, 0, 1, 1);
				const [r, g, b] = Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)).map((v) => {
					const c = v / 255;
					return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
				});
				return 0.2126 * r + 0.7152 * g + 0.0722 * b;
			};
			const [hi, lo] = [lum(x), lum(y)].sort((p, q) => q - p);
			return (hi + 0.05) / (lo + 0.05);
		},
		[a, b],
	);
}

test.describe("every theme, see-through or not, with any accent", () => {
	// The accents the token engine has to work hardest for: Mono (near white, with a rule of its
	// own), pure yellow and black. See-through is checked at 90 %, the most see-through the
	// surfaces get; levels between that and opaque fall between the two.
	const looks: { name: string; settings: Record<string, unknown> }[] = [
		{ name: "opaque", settings: {} },
		{ name: "90 % see-through, Mono", settings: { transparency: true, transparencyLevel: 90, accent: "white" } },
		{ name: "custom yellow", settings: { accent: "custom", accentColor: "#ffff00" } },
		{ name: "custom black", settings: { accent: "custom", accentColor: "#000000" } },
	];
	// One test per theme and look, so they run side by side.
	for (const theme of THEMES) {
		for (const look of looks) {
			test(`${theme}, ${look.name}: pages pass axe and the focus ring stands out`, async ({ page }) => {
				const errors = trackErrors(page);
				await page.addInitScript(
					([t, s]) => {
						localStorage.setItem("ss.demo", "true");
						localStorage.setItem(
							"ss.settings",
							JSON.stringify({ state: { theme: t, motion: "reduced", ...s }, version: 2 }),
						);
					},
					[theme, look.settings] as const,
				);
				for (const path of ["/", "/insights", "/settings"]) {
					await page.goto(path);
					await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
					await page.waitForLoadState("networkidle");
					await settled(page);
					// See-through, the page itself is transparent and the browser paints its own canvas
					// colour behind it (dark for a dark theme). axe would assume white instead, so give
					// the page that same colour explicitly.
					if (look.settings.transparency)
						await page.addStyleTag({ content: "html { background-color: Canvas !important; }" });
					await noSeriousA11y(page, `${theme} ${look.name} ${path}`);
				}

				// Still on Settings: the focus ring stands out from the page and the card around it,
				// whatever the accent (WCAG 1.4.11).
				const radio = page.getByRole("radiogroup", { name: "Theme" }).locator('[aria-checked="true"]');
				await radio.focus();
				// Off and back on with the keyboard, so the ring shows (:focus-visible).
				await page.keyboard.press("Tab");
				await page.keyboard.press("Shift+Tab");
				await expect(radio).toBeFocused();
				const { ring, style, backgrounds } = await radio.evaluate((el) => {
					const root = getComputedStyle(document.documentElement);
					return {
						ring: getComputedStyle(el).outlineColor,
						style: getComputedStyle(el).outlineStyle,
						backgrounds: [root.getPropertyValue("--bg"), root.getPropertyValue("--surface-1")],
					};
				});
				expect(style).toBe("solid");
				for (const bg of backgrounds)
					expect(await contrastOf(page, ring, bg), `${theme} ${look.name} focus ring on ${bg}`).toBeGreaterThanOrEqual(
						3,
					);
				expect(errors).toEqual([]);
			});
		}
	}
});

test.describe("overlays", () => {
	test("a toast from inside a dialog shows on top of it, is in it for screen readers, and can be dismissed there", async ({ page }) => {
		await seedDemo(page, { motion: "reduced" });
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		await page.keyboard.press("Control+Shift+L");
		const dialog = page.getByRole("dialog", { name: "Developer log" });
		// In a browser this answers with a toast: use the browser's own tools.
		await dialog.getByRole("button", { name: "Developer tools" }).click();
		const toast = dialog.locator("[data-toast]").filter({ hasText: "Use your browser's developer tools" });
		await expect(toast).toBeVisible();
		await expect.poll(() => toast.evaluate((el) => {
			const r = el.getBoundingClientRect();
			return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
		})).toBe(true);
		await toast.getByRole("button", { name: "Dismiss notification" }).click();
		await expect(toast).toHaveCount(0);
		await expect(dialog).toBeVisible();
	});

	for (const theme of ["midnight", "light"] as const) {
		test(`${theme}: dialogs, menus, sheets and the full-screen player pass axe`, async ({ page }) => {
			test.setTimeout(120_000);
			const errors = trackErrors(page);
			await seedDemo(page, { theme, motion: "reduced" });
			await page.goto("/top/tracks");
			await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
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
			await page.getByRole("region", { name: "Player" }).getByRole("button", { name: "Full-screen player" }).click();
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
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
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
		// Shift+Tab comes straight back to the menu's button.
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
			// Enter on its Close button, or Esc from anywhere in it.
			if (close === "Enter") await dialog.getByRole("button", { name: "Close" }).focus();
			await page.keyboard.press(close);
			await expect(dialog).toBeHidden();
			await expect(more).toBeFocused();
		}
	});

	test("focus is always visible: cards, menu items and text fields", async ({ page }) => {
		await seedDemo(page, { theme: "light" });
		await page.goto("/library");
		const card = page
			.locator(".card-interactive")
			.filter({ has: page.getByRole("link", { name: "Focus Flow", exact: true }) });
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
		// The songs, not the loading rows shaped like them.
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
		// Leaving it puts the line back as it was.
		await page.keyboard.press("Tab");
		expect(await link.evaluate((a) => a.closest<HTMLElement>(".truncate")!.scrollLeft)).toBe(0);

		// On the narrowest phone the name is wider than its line: focus shows where it starts.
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

		// Back on, they work again.
		await toggle.click();
		await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
		await page.locator("body").press("?");
		await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
	});
});

test.describe("pointer", () => {
	test("pins move up and down from their menu, without dragging (WCAG 2.5.7)", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/library");
		for (const name of ["Late Night Drive", "Focus Flow", "Gym Rotation"]) {
			const card = page.locator(".card-interactive").filter({ has: page.getByRole("link", { name, exact: true }) });
			await card.hover();
			await card.getByRole("button", { name: `More for ${name}` }).click();
			await page.getByRole("menuitem", { name: "Pin to sidebar" }).click();
		}
		const pinned = page.getByRole("list", { name: "Pinned" });
		const pins = pinned.locator(":scope > li");
		await expect(pins).toHaveText(["Late Night Drive", "Focus Flow", "Gym Rotation"]);

		const options = pinned.getByRole("button", { name: "Options for Late Night Drive" });
		await options.click();
		await expect(page.getByRole("menuitem", { name: "Move up" })).toBeDisabled();
		await page.getByRole("menuitem", { name: "Move down" }).click();
		await expect(pins).toHaveText(["Focus Flow", "Late Night Drive", "Gym Rotation"]);
		// Focus stays with the pin's menu button, ready for another move.
		await expect(options).toBeFocused();
		await options.click();
		await page.getByRole("menuitem", { name: "Move down" }).click();
		await expect(pins).toHaveText(["Focus Flow", "Gym Rotation", "Late Night Drive"]);
		await options.click();
		await expect(page.getByRole("menuitem", { name: "Move down" })).toBeDisabled();
		await page.getByRole("menuitem", { name: "Move up" }).click();
		await expect(pins).toHaveText(["Focus Flow", "Late Night Drive", "Gym Rotation"]);

		// Unpinning from the menu leaves focus on the pin that takes its place.
		await options.click();
		await page.getByRole("menuitem", { name: "Unpin" }).click();
		await expect(pins).toHaveText(["Focus Flow", "Gym Rotation"]);
		await expect(pinned.getByRole("link", { name: "Gym Rotation" })).toBeFocused();
	});

	test("a pinned folder is the current page only while it is open", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/library");
		await page.getByRole("button", { name: "New folder" }).click();
		await page.getByPlaceholder("Folder name").fill("Chill mixes");
		await page.getByRole("button", { name: "Create" }).click();
		await page.getByRole("link", { name: /^Chill mixes/ }).click();
		await page.getByRole("button", { name: "Pin to sidebar" }).click();
		const pin = page.getByRole("list", { name: "Pinned" }).getByRole("link", { name: "Chill mixes" });
		await expect(pin).toHaveAttribute("aria-current", "page");
		await page.goto("/library?tab=liked");
		await expect(pin).not.toHaveAttribute("aria-current", "page");
	});

	test("every control that shows only an icon has a tooltip, and nothing uses title for one", async ({ page }) => {
		// A tablet's width: the sidebar shows icons only.
		await page.setViewportSize({ width: 820, height: 1000 });
		await seedDemo(page);
		for (const path of ["/", "/top/tracks", "/library", "/now-playing", "/settings"]) {
			await page.goto(path);
			await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
			await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
			const missing = await page.evaluate(() =>
				Array.from(document.querySelectorAll<HTMLElement>("button, a[href], [role=button]"))
					// Covers and pictures say what they are; the rule is for icons.
					.filter((el) => el.checkVisibility() && !el.innerText.trim() && !el.querySelector("img"))
					.filter((el) => !el.closest("[data-tip]") && !(el as HTMLButtonElement).labels?.length)
					.map((el) => el.getAttribute("aria-label") ?? el.outerHTML.slice(0, 80)),
			);
			expect(missing, path).toEqual([]);
			expect(await page.locator("[title]:not(svg *, iframe)").count(), path).toBe(0);
		}
	});

	test("a tooltip stays while the pointer rests on it, and Esc closes it (WCAG 1.4.13)", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/");
		await page.getByRole("button", { name: "Keyboard shortcuts" }).hover();
		// It only repeats the button's name, so screen readers don't hear it (it's still on screen).
		const tip = page.getByRole("tooltip", { includeHidden: true });
		await expect(tip).toBeVisible();
		await expect(tip).toHaveAttribute("aria-hidden", "true");
		const box = (await tip.boundingBox())!;
		await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 });
		await page.waitForTimeout(500);
		await expect(tip).toBeVisible();
		await page.keyboard.press("Escape");
		await expect(tip).toHaveCount(0);
		// Dismissed means dismissed: moving within the button doesn't bring it back.
		const button = (await page.getByRole("button", { name: "Keyboard shortcuts" }).boundingBox())!;
		await page.mouse.move(button.x + button.width / 2, button.y + button.height / 2, { steps: 3 });
		await page.mouse.move(button.x + button.width / 2 + 2, button.y + button.height / 2 + 2, { steps: 3 });
		await page.waitForTimeout(600);
		await expect(tip).toHaveCount(0);
	});

	test("tooltips say a toggle's state and its shortcut, and advertise single keys only while they work", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/");
		const player = page.getByRole("region", { name: "Player" });
		const tip = page.getByRole("tooltip", { includeHidden: true });
		const shuffle = player.getByRole("button", { name: "Shuffle" });
		await shuffle.hover();
		await expect(tip).toHaveText("Shuffle: offS");
		await expect(tip.locator("kbd")).toHaveText(["S"]);
		await expect(shuffle).toHaveAttribute("aria-keyshortcuts", "S");
		await player.getByRole("button", { name: "Previous" }).hover();
		await expect(tip.locator("kbd")).toHaveText(["Shift", "←"]);
		// The sidebar's links show their "g" sequence.
		await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Insights" }).hover();
		await expect(tip).toHaveText("InsightsGthenI");

		await page.goto("/settings");
		await page.getByRole("switch", { name: "Single-key shortcuts" }).click();
		await shuffle.hover();
		await expect(tip).toHaveText("Shuffle: off");
		await expect(tip.locator("kbd")).toHaveCount(0);
		// Nor to screen readers.
		await expect(shuffle).not.toHaveAttribute("aria-keyshortcuts");
		await player.getByRole("button", { name: "Previous" }).hover();
		await expect(tip.locator("kbd")).toHaveText(["Shift", "←"]);
		// Its label shows and its shortcut is off: the link has nothing to add, so no tip.
		await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Insights" }).hover();
		await page.waitForTimeout(600);
		await expect(tip).toHaveCount(0);
		await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Search" }).hover();
		await expect(tip.locator("kbd")).toHaveText(["Ctrl", "K"]);
	});

	test("a tooltip that adds to a control's name describes it while it shows", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/");
		const table = page.getByRole("button", { name: "Table" }).first();
		await table.hover();
		const tip = page.getByRole("tooltip");
		await expect(tip).toHaveText("Show as table");
		await expect(table).toHaveAccessibleDescription("Show as table");
		await page.mouse.move(0, 0);
		await expect(tip).toHaveCount(0);
		await expect(table).not.toHaveAttribute("aria-describedby");
	});

	test("in a dialog, tips show on top of it, its close button stays round, and a drag out of a field keeps it open", async ({ page }) => {
		// Full motion: the dialog pops in, and a tip shown meanwhile must still land beside its button.
		await seedDemo(page);
		await page.goto("/library");
		await page.getByRole("button", { name: "New folder" }).first().click();
		const dialog = page.getByRole("dialog", { name: "New folder" });
		const close = dialog.getByRole("button", { name: "Close" });
		await close.hover();
		const tip = page.getByRole("tooltip", { includeHidden: true });
		await expect(tip).toHaveText("CloseEsc");
		// Painted above the dialog (a modal dialog covers anything drawn outside it), right above the button.
		await expect.poll(() => tip.evaluate((el) => {
			const r = el.getBoundingClientRect();
			return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
		})).toBe(true);
		const [t, c] = [(await tip.boundingBox())!, (await close.boundingBox())!];
		expect(t.y + t.height).toBeLessThanOrEqual(c.y);
		expect(t.y + t.height).toBeGreaterThan(c.y - 16);
		expect(c.width).toBe(c.height);

		// Selecting the name by dragging past the dialog's edge ends on the backdrop: no close.
		const field = dialog.getByRole("textbox", { name: "Folder name" });
		await field.fill("Road trip");
		const f = (await field.boundingBox())!;
		await page.mouse.move(f.x + f.width - 4, f.y + f.height / 2);
		await page.mouse.down();
		await page.mouse.move(4, f.y + f.height / 2, { steps: 8 });
		await page.mouse.up();
		await expect(dialog).toBeVisible();
		await expect(field).toHaveValue("Road trip");
		// A plain click on the backdrop still closes it.
		await page.mouse.click(4, 4);
		await expect(dialog).toBeHidden();
	});

	test("tooltips stay readable in every theme, see-through or not", async ({ page }) => {
		const tip = page.getByRole("tooltip", { includeHidden: true });
		for (const theme of THEMES) {
			for (const transparency of [false, true]) {
				await page.addInitScript(
					([t, see]) => {
						localStorage.setItem("ss.demo", "true");
						localStorage.setItem("ss.settings", JSON.stringify({ state: { theme: t, motion: "reduced", transparency: see, transparencyLevel: 90 }, version: 2 }));
					},
					[theme, transparency] as const,
				);
				await page.goto("/");
				await page.getByRole("region", { name: "Player" }).getByRole("button", { name: "Shuffle" }).hover();
				await expect(tip).toBeVisible();
				const colours = await tip.evaluate((el) => ({
					bg: getComputedStyle(el).backgroundColor,
					text: getComputedStyle(el).color,
					state: getComputedStyle(el.querySelector("span span")!).color,
					key: getComputedStyle(el.querySelector("kbd")!).color,
				}));
				// Opaque whatever the transparency, so nothing behind it can lower its contrast.
				expect(colours.bg, `${theme} tooltip background`).toMatch(/^rgb\(/);
				for (const part of ["text", "state", "key"] as const)
					expect(await contrastOf(page, colours[part], colours.bg), `${theme}${transparency ? " see-through" : ""} tooltip ${part}`).toBeGreaterThanOrEqual(4.5);
			}
		}
	});

	test("on touch screens a tap never leaves a tooltip behind [all sizes]", async ({ page, isMobile }, info) => {
		test.skip(!isMobile && info.project.name !== "tablet", "Needs a touch screen");
		await seedDemo(page);
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		const play = page.getByRole("region", { name: "Player" }).getByRole("button", { name: /^(Play|Pause)$/ }).first();
		await play.tap();
		await page.getByRole("region", { name: "Player" }).getByRole("button", { name: "Lyrics" }).first().tap();
		await page.waitForTimeout(800);
		await expect(page.getByRole("tooltip", { includeHidden: true })).toHaveCount(0);
	});
});

test.describe("below the fold", () => {
	test("ranking rows: each name holds all the words its row shows, and the whole row shows focus [all sizes]", async ({ page }) => {
		await seedDemo(page, { motion: "reduced" });
		// axe judges only what is on screen: a tall window puts the whole list there.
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
		// The figures are part of the row: a click on them opens the details too.
		const box = (await row.boundingBox())!;
		await page.mouse.click(box.x + box.width - 12, box.y + box.height / 2);
		await expect(page.getByRole("dialog")).toBeVisible();
	});
});

// 1.4.0: customise mode, widgets, View options, the start page, New releases and colours.

/** Every widget type on the Overview, half-width where it can be: a long page with pairs. */
const EVERY_WIDGET = [
	"now-playing",
	"key-stats",
	"top-tracks",
	"recent",
	"top-artists",
	"listening-clock",
	"new-releases",
	"pinned",
	"this-week",
	"on-this-day",
	"top-genres",
	"top-albums",
	"quick-links",
];
const HALF = new Set(["top-tracks", "recent", "new-releases", "top-genres", "top-albums"]);

/** Seed the Overview with every widget (once per test, as seedDemo does the settings). Call before page.goto(). */
async function seedEveryWidget(page: Page) {
	await page.addInitScript(
		([types, half]) => {
			if (sessionStorage.getItem("widgets-seeded")) return;
			sessionStorage.setItem("widgets-seeded", "1");
			const overview = types.map((type) => ({
				id: type,
				type,
				width: half.includes(type) ? "half" : "full",
				options: {},
			}));
			localStorage.setItem("ss.layout", JSON.stringify({ state: { overview }, version: 1 }));
		},
		[EVERY_WIDGET, [...HALF]] as const,
	);
}

/**
 * Record what screen readers are told: each new text of a live region (the app's announcer, the
 * toasts, any status or alert), from the first page load. Call before page.goto().
 */
async function recordAnnouncements(page: Page) {
	await page.addInitScript(() => {
		const said: string[] = [];
		(window as unknown as { said: string[] }).said = said;
		const last = new WeakMap<Element, string>();
		new MutationObserver(() => {
			const regions = document.querySelectorAll(
				'[aria-live]:not([aria-live="off"]), [role="status"], [role="alert"], [role="log"]',
			);
			for (const region of regions) {
				const text = region.textContent?.trim() ?? "";
				if (text && text !== last.get(region)) said.push(text);
				last.set(region, text);
			}
		}).observe(document, { subtree: true, childList: true, characterData: true });
	});
}
const announced = (page: Page) => page.evaluate(() => (window as unknown as { said: string[] }).said);

/**
 * Whether the focused control can be seen: inside `<main>`'s window and below the sticky customise
 * bar, if one is up (WCAG 2.4.11 asks that it's never hidden; a control moved out of sight is too).
 */
const focusInSight = (page: Page) =>
	page.evaluate(() => {
		const el = document.activeElement;
		if (!el || el === document.body) return "nothing focused";
		const r = el.getBoundingClientRect();
		const main = document.getElementById("main")!.getBoundingClientRect();
		const bar = document.querySelector("[data-customise-bar]")?.getBoundingClientRect();
		// Stuck to the top, the bar covers what scrolls under it; scrolling with the page, it covers nothing.
		const stuck = bar && getComputedStyle(document.querySelector("[data-customise-bar]")!).position === "sticky";
		const top = stuck && bar.top <= main.top + 16 ? Math.max(main.top, bar.bottom) : main.top;
		return r.top >= top - 1 && r.bottom <= main.bottom + 1
			? "in sight"
			: `out of sight (${Math.round(r.top)}..${Math.round(r.bottom)}, window ${Math.round(top)}..${Math.round(main.bottom)})`;
	});

const customiseBar = (page: Page) => page.getByRole("region", { name: /^Customising / });

async function startCustomising(page: Page) {
	await page.getByRole("button", { name: "Customise", exact: true }).first().click();
	await expect(customiseBar(page)).toBeVisible();
	await expect(customiseBar(page).getByRole("heading")).toBeFocused();
}

test.describe("moving things", () => {
	test("a moved widget's menu button stays in sight, clear of the customise bar, and its tooltip moves with it", async ({
		page,
	}) => {
		await seedDemo(page, { motion: "reduced" });
		await seedEveryWidget(page);
		await recordAnnouncements(page);
		await page.goto("/");
		await expect(page.getByRole("region", { name: "Quick links", exact: true })).toBeVisible();
		await startCustomising(page);
		const options = page.getByRole("button", { name: "Options for Now playing" });
		await options.focus();
		// Alt + ↓ moves it down the long page: focus stays on it, and it stays where it can be seen.
		for (let i = 2; i <= 8; i++) {
			await page.keyboard.press("Alt+ArrowDown");
			await expect.poll(() => announced(page).then((s) => s.at(-1))).toBe(`Moved Now playing to position ${i} of 13`);
			await expect(options).toBeFocused();
			await expect.poll(() => focusInSight(page)).toBe("in sight");
		}
		// Back up: never under the bar that sticks to the top.
		for (let i = 0; i < 3; i++) {
			await page.keyboard.press("Alt+ArrowUp");
			await expect(options).toBeFocused();
			await expect.poll(() => focusInSight(page)).toBe("in sight");
		}
		// From its menu, all the way down and back.
		for (const move of ["Move to bottom", "Move to top"]) {
			await options.click();
			await page.getByRole("menuitem", { name: move }).click();
			await expect(options).toBeFocused();
			await expect.poll(() => focusInSight(page)).toBe("in sight");
		}
		await expect
			.poll(() => announced(page).then((s) => s.slice(-2)))
			.toEqual(["Moved Now playing to position 13 of 13", "Moved Now playing to position 1 of 13"]);

		// In Settings, a row moved up takes its tooltip along, rather than leaving it over the button.
		await page.goto("/settings");
		const streams = page
			.getByRole("list", { name: "Stats pages" })
			.getByRole("button", { name: "Options for Streams" });
		await streams.focus();
		await page.keyboard.press("Shift+Tab");
		await page.keyboard.press("Tab");
		const tip = page.getByRole("tooltip", { includeHidden: true });
		await expect(tip).toContainText("Options for Streams");
		await page.keyboard.press("Alt+ArrowUp");
		await expect(streams).toBeFocused();
		await expect
			.poll(async () => {
				const [t, b] = [await tip.boundingBox(), await streams.boundingBox()];
				// Beside the button (above or below it, pointing at it), not over it.
				const middle = b ? b.x + b.width / 2 : 0;
				return t && b
					? (t.y + t.height <= b.y || t.y >= b.y + b.height) && t.x < middle && t.x + t.width > middle
					: false;
			})
			.toBe(true);
	});
});

test.describe("moving things, more", () => {
	test("in customise mode Tab reaches every widget's menu in the order on screen, never a preview, never under the bar", async ({
		page,
	}) => {
		await seedDemo(page, { motion: "reduced" });
		await seedEveryWidget(page);
		await page.goto("/");
		await expect(page.getByRole("region", { name: "Quick links", exact: true })).toBeVisible();
		await startCustomising(page);
		// The frames in the page's order are the frames in reading order (top to bottom, then left to
		// right in a row of two): no CSS order or dense packing (WCAG 2.4.3).
		const frames = page.getByRole("list", { name: "Overview widgets" }).locator(":scope > li");
		const boxes = await frames.evaluateAll((lis) =>
			lis.map((li) => {
				const r = li.getBoundingClientRect();
				return { top: Math.round(r.top), left: Math.round(r.left) };
			}),
		);
		const reading = [...boxes].sort((a, b) => a.top - b.top || a.left - b.left);
		expect(boxes).toEqual(reading);
		expect(new Set(boxes.map((b) => b.left)).size).toBe(2);

		const reached: string[] = [];
		for (let i = 0; i < 30 && reached.length < EVERY_WIDGET.length; i++) {
			await page.keyboard.press("Tab");
			const now = await page.evaluate(() => {
				const el = document.activeElement!;
				return { name: el.getAttribute("aria-label") ?? "", inert: Boolean(el.closest("[inert]")) };
			});
			expect(now.inert, `${now.name} is inside a preview`).toBe(false);
			await expect.poll(() => focusInSight(page), now.name).toBe("in sight");
			if (now.name.startsWith("Options for ")) reached.push(now.name.slice("Options for ".length));
		}
		expect(reached).toEqual(await frames.locator("[data-drag-handle] > span").allTextContents());
		// Back up with Shift+Tab: under the stuck bar never.
		for (let i = 1; i < reached.length; i++) {
			await page.keyboard.press("Shift+Tab");
			await expect.poll(() => focusInSight(page)).toBe("in sight");
		}
		await expect(page.getByRole("button", { name: `Options for ${reached[0]}` })).toBeFocused();
	});

	test("Esc puts a dragged row back and says so, and every row has its moves in a menu and a hint", async ({
		page,
	}) => {
		await seedDemo(page, { motion: "reduced" });
		await recordAnnouncements(page);
		await page.goto("/settings");
		const stats = page.getByRole("list", { name: "Stats pages" });
		const rows = stats.locator(":scope > li");
		const order = ["Overview", "Top charts", "Streams", "Recently played", "Insights"];
		await expect(rows).toHaveText(order);
		// Each row: a menu with the four moves (the single-click way, WCAG 2.5.7), and a description
		// saying how to move it.
		for (const name of order) {
			const menu = stats.getByRole("button", { name: `Options for ${name}` });
			await expect(menu).toHaveAccessibleDescription(
				"Drag to reorder, use the options menu, or press Alt with the up or down arrow.",
			);
			await expect(menu).toHaveAttribute("aria-keyshortcuts", "Alt+ArrowUp Alt+ArrowDown");
		}
		await stats.getByRole("button", { name: "Options for Streams" }).click();
		await expect(page.getByRole("menu").getByRole("menuitem")).toHaveText([
			"Move up",
			"Move down",
			"Move to top",
			"Move to bottom",
		]);
		await page.keyboard.press("Escape");

		const from = (await rows.nth(2).boundingBox())!;
		const to = (await rows.nth(0).boundingBox())!;
		await page.mouse.move(from.x + 30, from.y + from.height / 2);
		await page.mouse.down();
		await page.mouse.move(to.x + 30, to.y + 4, { steps: 10 });
		await expect(rows).toHaveText(["Streams", "Overview", "Top charts", "Recently played", "Insights"]);
		await page.keyboard.press("Escape");
		await page.mouse.up();
		await expect(rows).toHaveText(order);
		await expect
			.poll(() => announced(page).then((s) => s.at(-1)))
			.toBe("Move cancelled. Streams is back at position 3");
		// Esc cancelled the drag and nothing else: still on Settings, nothing else moved.
		await expect(page).toHaveURL(/\/settings$/);
		await expect(page.getByRole("button", { name: "Reset sidebar" })).toHaveCount(0);
	});

	test("on a touch screen nothing drags: a swipe over a widget's header or a Settings row scrolls instead [all sizes]", async ({
		page,
		context,
	}, info) => {
		test.skip(info.project.name !== "tablet", "A touch screen with room for the sidebar editor");
		await seedDemo(page, { motion: "reduced" });
		await recordAnnouncements(page);
		await page.goto("/");
		await startCustomising(page);
		const cdp = await context.newCDPSession(page);
		const swipe = async (x: number, y: number) => {
			await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
			for (let i = 1; i <= 10; i++)
				await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y + i * 30 }] });
			await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
		};
		const titles = page
			.getByRole("list", { name: "Overview widgets" })
			.locator(":scope > li [data-drag-handle] > span");
		const before = await titles.allTextContents();
		const header = page.locator("[data-drag-handle]").filter({ hasText: "Key stats" });
		const h = (await header.boundingBox())!;
		await swipe(h.x + 40, h.y + h.height / 2);
		await page.waitForTimeout(300);
		expect(await titles.allTextContents()).toEqual(before);

		await page.goto("/settings#layout");
		const rows = page.getByRole("list", { name: "Stats pages" }).locator(":scope > li");
		await expect(rows.first()).toBeInViewport();
		const was = await rows.allTextContents();
		const r = (await rows.nth(1).boundingBox())!;
		await swipe(r.x + 40, r.y + r.height / 2);
		await page.waitForTimeout(300);
		expect(await rows.allTextContents()).toEqual(was);
		// Not even for a moment: no drag began (and none was cancelled as the page scrolled).
		expect((await announced(page)).filter((t) => /^Move/.test(t))).toEqual([]);
	});

	test("with reduced motion nothing animates as items move, and album colours change at once", async ({ page }) => {
		await seedDemo(page, { motion: "reduced" });
		await page.addInitScript(() => {
			if (sessionStorage.getItem("colours-seeded")) return;
			sessionStorage.setItem("colours-seeded", "1");
			localStorage.setItem("ss.colors", JSON.stringify({ state: { accentFrom: "album", tint: "album" }, version: 1 }));
		});
		await page.goto("/");
		await startCustomising(page);
		// Every animation or transition that runs from here on (spinners and shimmer, which loop, aside).
		await page.evaluate(() => {
			const seen: string[] = [];
			(window as unknown as { seen: string[] }).seen = seen;
			const watch = () => {
				for (const a of document.getAnimations())
					if (a.playState === "running" && a.effect?.getTiming().iterations !== Infinity) {
						const target = (a.effect as KeyframeEffect | null)?.target as Element | null;
						const what =
							a instanceof CSSTransition
								? a.transitionProperty
								: a instanceof CSSAnimation
									? a.animationName
									: "script";
						seen.push(`${what} on ${target?.tagName.toLowerCase()}.${String(target?.className).slice(0, 40)}`);
					}
				requestAnimationFrame(watch);
			};
			watch();
		});
		const seen = () => page.evaluate(() => [...new Set((window as unknown as { seen: string[] }).seen)]);
		await page.getByRole("button", { name: "Options for Top artists" }).focus();
		await page.keyboard.press("Alt+ArrowUp");
		await page.getByRole("button", { name: "Options for Now playing" }).click();
		await page.getByRole("menuitem", { name: "Move to bottom" }).click();
		const header = page.locator("[data-drag-handle]").filter({ hasText: "Listening clock" });
		const h = (await header.boundingBox())!;
		await page.mouse.move(h.x + 40, h.y + h.height / 2);
		await page.mouse.down();
		await page.mouse.move(h.x + 40, h.y - 250, { steps: 8 });
		await page.mouse.up();
		await customiseBar(page).getByRole("button", { name: "Done" }).click();
		const accent = () => page.evaluate(() => document.documentElement.style.getPropertyValue("--accent").trim());
		await expect.poll(accent).toMatch(/^#[0-9a-f]{6}$/);
		const first = await accent();
		const player = page.getByRole("region", { name: "Player" });
		// The demo's third song has an album of its own.
		for (let i = 0; i < 2; i++) {
			await page.waitForTimeout(1_600);
			await player.getByRole("button", { name: "Next", exact: true }).click();
		}
		await expect.poll(accent).not.toBe(first);
		await page.waitForTimeout(300);
		expect(await seen()).toEqual([]);
	});
});

test.describe("New releases", () => {
	test("the count of new releases is part of the link's name: in the sidebar, with icons only, as a phone tab and under More", async ({
		page,
	}) => {
		await seedDemo(page, { motion: "reduced" });
		// Last looked five days ago, New releases as the second phone tab, and the widget on the Overview
		// (which fetches what feeds the count).
		await page.addInitScript(() => {
			if (sessionStorage.getItem("releases-seeded")) return;
			sessionStorage.setItem("releases-seeded", "1");
			localStorage.setItem("ss.releases-seen", JSON.stringify({ demo: Date.now() - 5 * 86_400_000 }));
			const overview = [{ id: "new-releases", type: "new-releases", width: "full", options: {} }];
			const nav = { order: [], hidden: [], tabs: ["/", "/releases", "/search", "/library"] };
			localStorage.setItem("ss.layout", JSON.stringify({ state: { overview, nav }, version: 1 }));
		});
		await page.goto("/");
		await expect(
			page.getByRole("region", { name: "New releases", exact: true }).getByRole("link").first(),
		).toBeVisible();
		const nav = page.getByRole("navigation", { name: "Main" });
		await expect(nav.getByRole("link", { name: /^New releases ?, 2 new$/ })).toBeVisible();
		// A tablet's width: icons only, a dot for the count, the same name.
		await page.setViewportSize({ width: 820, height: 1000 });
		await expect(nav.getByRole("link", { name: /^New releases ?, 2 new$/ })).toBeVisible();
		// A phone: the tab says what it opens, not just "New".
		await page.setViewportSize({ width: 390, height: 844 });
		await expect(nav.getByRole("link", { name: /^Releases ?, 2 new$/ })).toBeVisible();
		await page.evaluate(() => {
			const ss = JSON.parse(localStorage.getItem("ss.layout")!);
			ss.state.nav.tabs = ["/", "/top", "/search", "/library"];
			localStorage.setItem("ss.layout", JSON.stringify(ss));
			window.dispatchEvent(new StorageEvent("storage", { key: "ss.layout" }));
		});
		await nav.getByRole("button", { name: "More", exact: true }).click();
		await expect(
			page.getByRole("dialog", { name: "More" }).getByRole("link", { name: /^New releases ?, 2 new$/ }),
		).toBeVisible();
	});

	test("G then N opens it only while single-key shortcuts are on, and every date is a <time>", async ({ page }) => {
		await seedDemo(page, { motion: "reduced" });
		await page.addInitScript(() => {
			if (sessionStorage.getItem("widget-seeded")) return;
			sessionStorage.setItem("widget-seeded", "1");
			const overview = [{ id: "new-releases", type: "new-releases", width: "full", options: {} }];
			localStorage.setItem("ss.layout", JSON.stringify({ state: { overview }, version: 1 }));
		});
		await page.goto("/settings");
		const nav = page.getByRole("navigation", { name: "Main" });
		await nav.getByRole("link", { name: /^New releases/ }).hover();
		await expect(page.getByRole("tooltip", { includeHidden: true })).toHaveText("New releasesGthenN");
		await page.getByRole("switch", { name: "Single-key shortcuts" }).click();
		await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
		await page.locator("body").press("g");
		await page.locator("body").press("n");
		await page.waitForTimeout(300);
		await expect(page).toHaveURL(/\/settings$/);
		await page.getByRole("switch", { name: "Single-key shortcuts" }).click();
		await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
		await page.locator("body").press("g");
		await page.locator("body").press("n");
		await expect(page.getByRole("heading", { level: 1, name: "New releases" })).toBeVisible();

		// Dates as machine-readable <time>s, on cards, in the list view and in the widget alike.
		const valid = (times: string[]) => times.every((t) => /^\d{4}-\d{2}(-\d{2})?$/.test(t));
		const main = page.locator("#main");
		await expect(main.locator("time")).toHaveCount(8);
		expect(valid(await main.locator("time").evaluateAll((ts) => ts.map((t) => t.getAttribute("datetime") ?? "")))).toBe(
			true,
		);
		await page.getByRole("button", { name: "View options", exact: true }).click();
		await page.getByRole("menuitemradio", { name: "List" }).click();
		await expect(main.locator("time")).toHaveCount(8);
		expect(valid(await main.locator("time").evaluateAll((ts) => ts.map((t) => t.getAttribute("datetime") ?? "")))).toBe(
			true,
		);
		await page.goto("/");
		const widget = page.getByRole("region", { name: "New releases", exact: true });
		await expect(widget.locator("time")).toHaveCount(6);
		expect(
			valid(await widget.locator("time").evaluateAll((ts) => ts.map((t) => t.getAttribute("datetime") ?? ""))),
		).toBe(true);
	});

	test("a check Spotify asks to slow down says so as it happens (WCAG 4.1.3), not again on every visit", async ({
		page,
	}) => {
		await mockSpotify(page, { artistCount: 3, playlistSizes: [5], releases: { status: 429, retryAfter: 120 } });
		await recordAnnouncements(page);
		await page.goto("/releases");
		const notice = /^Spotify asked Statsify to slow down, so checking carries on at \d/;
		await expect(page.locator("#main").getByText(notice)).toBeVisible({ timeout: 20_000 });
		await expect.poll(() => announced(page).then((s) => s.filter((t) => notice.test(t)))).toHaveLength(1);
		// Still waiting after a reload: on screen to read, but nothing new to announce.
		await page.reload();
		await expect(page.locator("#main").getByText(notice)).toBeVisible();
		await page.waitForTimeout(1_000);
		expect((await announced(page)).filter((t) => notice.test(t))).toEqual([]);
	});

	test("Check now keeps keyboard focus while it checks, and says only when it starts and when it's done", async ({
		page,
	}) => {
		await seedDemo(page, { motion: "reduced" });
		await recordAnnouncements(page);
		await page.goto("/releases");
		const main = page.locator("#main");
		await expect(main.getByText(/^Checked /)).toBeVisible();
		const check = main.getByRole("button", { name: "Check now" });
		await check.focus();
		await page.keyboard.press("Enter");
		await expect
			.poll(() => announced(page).then((s) => s.filter((t) => /check|releases|artist/i.test(t))))
			.toEqual(["Checking for new releases", "Done: 8 releases in the last 30 days"]);
		// Still on the button (it was out of reach while checking, not gone), ready to press again.
		await expect(main.getByRole("button", { name: "Check now" })).toBeFocused();
		await expect(check).not.toHaveAttribute("aria-disabled");
	});
});

test.describe("the Layout settings", () => {
	test("Reset sidebar and Reset tabs go once used, and focus stays in the group rather than falling off the page", async ({
		page,
	}) => {
		await seedDemo(page, { motion: "reduced" });
		await recordAnnouncements(page);
		await page.goto("/settings");
		const layout = page.getByRole("region", { name: "Layout" });
		const focusedText = () => page.evaluate(() => document.activeElement?.textContent?.trim());

		await layout
			.getByRole("list", { name: "Stats pages" })
			.getByRole("button", { name: "Options for Streams" })
			.focus();
		await page.keyboard.press("Alt+ArrowUp");
		const resetSidebar = layout.getByRole("button", { name: "Reset sidebar" });
		await resetSidebar.focus();
		await page.keyboard.press("Enter");
		await expect(resetSidebar).toHaveCount(0);
		await expect.poll(focusedText).toBe("Sidebar");
		await expect.poll(() => announced(page).then((s) => s.at(-1))).toBe("Sidebar reset to default");
		// Tab carries on from there, into the lists.
		await page.keyboard.press("Tab");
		await expect(layout.getByRole("list", { name: "Stats pages" }).getByRole("switch").first()).toBeFocused();

		await layout.getByRole("combobox", { name: "First tab" }).selectOption({ label: "Streams" });
		const resetTabs = layout.getByRole("button", { name: "Reset tabs" });
		await resetTabs.focus();
		await page.keyboard.press("Enter");
		await expect(resetTabs).toHaveCount(0);
		await expect.poll(focusedText).toBe("Phone tabs");
		await expect.poll(() => announced(page).then((s) => s.at(-1))).toBe("Phone tabs reset to default");
	});
});

test.describe("customise mode", () => {
	test("Customise Overview in Settings opens the Overview with focus on the customise bar, and says how it works", async ({
		page,
	}) => {
		await seedDemo(page, { motion: "reduced" });
		await recordAnnouncements(page);
		await page.goto("/settings");
		await page.getByRole("link", { name: "Customise Overview" }).click();
		const heading = customiseBar(page).getByRole("heading", { name: "Customising Overview" });
		await expect(heading).toBeFocused();
		// Past the moment a new page takes focus to its own heading: it stays on the bar.
		await page.waitForTimeout(400);
		await expect(heading).toBeFocused();
		expect(await announced(page)).toContain(
			"Move a widget by dragging its header, from its options menu, or with Alt and the arrow keys. Choose Done or press Escape when you're finished.",
		);
	});

	test("on Insights, Done, Esc and Cancel each give focus back to Customise and say what happened", async ({
		page,
	}) => {
		await seedDemo(page, { motion: "reduced" });
		await recordAnnouncements(page);
		await page.goto("/insights");
		const button = page.getByRole("button", { name: "Customise", exact: true });
		for (const [leave, said] of [
			["Done", "Insights saved"],
			["Escape", "Insights saved"],
			["Cancel", "Insights put back as it was"],
		] as const) {
			await startCustomising(page);
			await expect(button).toHaveAttribute("aria-pressed", "true");
			await expect
				.poll(() => announced(page).then((s) => s.at(-1)))
				.toBe(
					"Move a section by dragging its header, from its options menu, or with Alt and the arrow keys. Choose Done or press Escape when you're finished.",
				);
			if (leave === "Escape") await page.keyboard.press("Escape");
			else await customiseBar(page).getByRole("button", { name: leave }).click();
			await expect(customiseBar(page)).toHaveCount(0);
			await expect(button).toBeFocused();
			await expect(button).toHaveAttribute("aria-pressed", "false");
			await expect.poll(() => announced(page).then((s) => s.at(-1))).toBe(said);
		}
	});

	test("an empty Overview's Restore default leaves focus on the page's heading", async ({ page }) => {
		await seedDemo(page, { motion: "reduced" });
		await page.addInitScript(() => {
			if (sessionStorage.getItem("empty-seeded")) return;
			sessionStorage.setItem("empty-seeded", "1");
			localStorage.setItem("ss.layout", JSON.stringify({ state: { overview: [] }, version: 1 }));
		});
		await recordAnnouncements(page);
		await page.goto("/");
		const restore = page.getByRole("button", { name: "Restore default" });
		await restore.focus();
		await page.keyboard.press("Enter");
		await expect(page.getByRole("region", { name: "Key stats" })).toBeVisible();
		await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
		await expect.poll(() => announced(page).then((s) => s.at(-1))).toBe("Overview restored to default");
	});
});

test.describe("short windows", () => {
	test("at 200 % zoom the customise bar scrolls with the page instead of covering half of it", async ({ page }) => {
		// A 1280 × 720 laptop screen at 200 %.
		await page.setViewportSize({ width: 640, height: 360 });
		await seedDemo(page, { motion: "reduced" });
		await page.goto("/");
		await startCustomising(page);
		const main = page.locator("#main");
		const padding = () => main.evaluate((el) => el.style.scrollPaddingTop);
		expect(await padding()).toBe("");
		// Focus moving down the page, through the bar and every widget's menu, stays in sight.
		const last = page.getByRole("button", { name: "Options for Listening clock" });
		for (let i = 0; i < 12 && !(await last.evaluate((el) => el === document.activeElement)); i++) {
			await page.keyboard.press("Tab");
			await expect.poll(() => focusInSight(page)).toBe("in sight");
		}
		await expect(last).toBeFocused();
		await main.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
		await expect(customiseBar(page)).not.toBeInViewport();
		// The same window made taller: the bar sticks again, and focus keeps below it.
		await page.setViewportSize({ width: 640, height: 900 });
		await expect.poll(padding).not.toBe("");
		await main.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
		await expect(customiseBar(page)).toBeInViewport();
	});
});

/**
 * The focus ring (`--accent-text`) against the background and every panel, as the page has them
 * now (tinted or not): at least 3:1 on each (WCAG 1.4.11). Customise mode's frame headers, menus
 * and the Hidden tray are the second surface; hovered rows the third.
 */
async function ringStandsOut(page: Page, label: string) {
	const { ring, surfaces } = await page.evaluate(() => {
		const root = getComputedStyle(document.documentElement);
		const get = (name: string) => root.getPropertyValue(name).trim();
		return { ring: get("--accent-text"), surfaces: ["--bg", "--surface-1", "--surface-2", "--surface-3"].map(get) };
	});
	for (const surface of surfaces)
		expect(await contrastOf(page, ring, surface), `${label}: focus ring ${ring} on ${surface}`).toBeGreaterThanOrEqual(
			3,
		);
}

/** See-through, the browser paints its own canvas behind the page; axe would assume white, so give it that colour. */
const paintCanvas = (page: Page) => page.addStyleTag({ content: "html { background-color: Canvas !important; }" });

test.describe("1.4.0 in every theme", () => {
	for (const theme of THEMES) {
		test(`${theme}: widgets, customise mode, View options, New releases and Settings pass axe, plain, tinted and see-through`, async ({
			page,
		}) => {
			test.setTimeout(150_000);
			const errors = trackErrors(page);
			await seedDemo(page, { theme, motion: "reduced" });
			await seedEveryWidget(page);
			await page.goto("/");
			await expect(page.getByRole("region", { name: "Quick links", exact: true })).toBeVisible();
			// axe judges only what's on screen: a tall window puts the whole page there.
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

			// An Insights section hidden: the Hidden tray, with its Show button.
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

			// A strong tint and a chart colour of its own, chosen in Settings › Colours.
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
			await expect(page.getByRole("region", { name: "Quick links", exact: true })).toBeVisible();
			await page.setViewportSize({ width: 1366, height: 4200 });
			await settled(page);
			await noSeriousA11y(page, `${theme}: Overview with every widget, tinted`);

			// And 90 % see-through over that.
			await page.evaluate(() => {
				const saved = JSON.parse(localStorage.getItem("ss.settings")!);
				saved.state = { ...saved.state, transparency: true, transparencyLevel: 90 };
				localStorage.setItem("ss.settings", JSON.stringify(saved));
			});
			await page.reload();
			await expect(page.getByRole("region", { name: "Quick links", exact: true })).toBeVisible();
			await settled(page);
			await paintCanvas(page);
			await noSeriousA11y(page, `${theme}: Overview with every widget, tinted, 90 % see-through`);
			await ringStandsOut(page, `${theme} tinted, see-through`);
			expect(errors).toEqual([]);
		});
	}
});

test.describe("album colours from extreme covers", () => {
	/**
	 * Covers of one flat colour for the fake catalogue's songs from the second on (Next steps 13
	 * songs): the brightest and darkest colours there are, and those with no colour at all, which
	 * leave your own accent.
	 */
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
				if (!cover) return route.fallback();
				return route.fulfill({
					status: 200,
					contentType: "image/svg+xml",
					headers: { "access-control-allow-origin": "*" },
					body: `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="${cover.fill}"/></svg>`,
				});
			});
			await page.addInitScript(() => {
				if (sessionStorage.getItem("colours-seeded")) return;
				sessionStorage.setItem("colours-seeded", "1");
				localStorage.setItem(
					"ss.colors",
					JSON.stringify({ state: { accentFrom: "album", tint: "album", tintStrength: 3 }, version: 1 }),
				);
			});
			await page.goto("/");
			const player = page.getByRole("region", { name: "Player" });
			const song = player.locator('a[href^="/album/"]');
			await expect(song).toHaveText("Track 1");
			const accent = () => page.evaluate(() => document.documentElement.style.getPropertyValue("--accent").trim());
			// The first song has no cover: your own accent.
			await expect.poll(accent).toMatch(/^#[0-9a-f]{6}$/);
			const own = await accent();
			let before = own;
			for (const [i, cover] of COVERS.entries()) {
				// Past the settle time for quick skips.
				await page.waitForTimeout(1_600);
				await player.getByRole("button", { name: "Next", exact: true }).click();
				await expect(song).toHaveText(`Track ${14 + 13 * i}`);
				if (theme === "contrast" || !cover.colourful) {
					// High contrast keeps your own; a black, white or grey cover has no colour to give.
					await expect.poll(accent, { message: cover.name }).toBe(own);
				} else await expect.poll(accent, { message: cover.name }).not.toBe(before);
				before = await accent();
				await settled(page);
				await noSeriousA11y(page, `${theme}, ${cover.name} cover`);
				await ringStandsOut(page, `${theme}, ${cover.name} cover`);
			}
			expect(errors).toEqual([]);
		});
	}
});

test.describe("View options", () => {
	test("choices are radio and checkbox items in labelled groups, the keyboard moves through all of them, and a choice is kept", async ({
		page,
	}) => {
		await seedDemo(page, { motion: "reduced" });
		await page.goto("/library?tab=liked");
		await expect(page.getByRole("heading", { level: 1, name: "Library" })).toBeVisible();
		const button = page.getByRole("button", { name: "View options", exact: true });
		await button.focus();
		await page.keyboard.press("Enter");
		const menu = page.getByRole("menu", { name: "View options" });
		await expect(menu.getByRole("group", { name: "Density" }).getByRole("menuitemradio")).toHaveText([
			"Comfortable",
			"Compact",
		]);
		const columns = menu.getByRole("group", { name: "Columns" }).getByRole("menuitemcheckbox");
		await expect(columns).toHaveText(["Album", "Date added", "Length"]);
		await expect(menu.getByRole("menuitemradio", { name: "Comfortable" })).toHaveAttribute("aria-checked", "true");
		await expect(menu.getByRole("menuitemradio", { name: "Compact" })).toHaveAttribute("aria-checked", "false");
		for (const item of await columns.all()) await expect(item).toHaveAttribute("aria-checked", /^(true|false)$/);
		// The first item has focus; the arrows go on through the next group, End and Home to either end.
		await expect(menu.getByRole("menuitemradio", { name: "Comfortable" })).toBeFocused();
		await page.keyboard.press("ArrowDown");
		await page.keyboard.press("ArrowDown");
		await expect(menu.getByRole("menuitemcheckbox", { name: "Album" })).toBeFocused();
		await page.keyboard.press("End");
		await expect(menu.getByRole("menuitemcheckbox", { name: "Length" })).toBeFocused();
		await page.keyboard.press("Home");
		await page.keyboard.press("ArrowDown");
		await page.keyboard.press(" ");
		await expect(menu).toBeHidden();
		await expect(button).toBeFocused();
		await page.keyboard.press("Enter");
		await expect(menu.getByRole("menuitemradio", { name: "Compact" })).toHaveAttribute("aria-checked", "true");
		await expect(menu.getByRole("menuitemradio", { name: "Comfortable" })).toHaveAttribute("aria-checked", "false");
		await page.keyboard.press("Escape");
		await expect(button).toBeFocused();
	});
});

test.describe("the start page", () => {
	test("Statsify opening on a start page puts focus on that page's heading, and says nothing of the Overview", async ({
		page,
	}) => {
		await seedDemo(page, { motion: "reduced" });
		await recordAnnouncements(page);
		await page.goto("/settings");
		await page.getByRole("combobox", { name: "Open on" }).selectOption({ label: "Insights" });
		await page.goto("/");
		const heading = page.getByRole("heading", { level: 1, name: "Insights" });
		await expect(heading).toBeFocused();
		await expect(page).toHaveTitle(/^Insights/);
		await page.waitForTimeout(400);
		await expect(heading).toBeFocused();
		expect((await announced(page)).filter((t) => /overview|good (morning|afternoon|evening)/i.test(t))).toEqual([]);
	});

	test("the toast saying a start page has gone can be reached from the keyboard, and Choose another opens the Layout settings", async ({
		page,
	}) => {
		const log = await mockSpotify(page);
		await page.addInitScript(() => {
			if (sessionStorage.getItem("start-seeded")) return;
			sessionStorage.setItem("start-seeded", "1");
			const start = { kind: "playlist", id: "playlist1", name: "Road trip", account: "user:me" };
			localStorage.setItem("ss.layout", JSON.stringify({ state: { start }, version: 1 }));
			const auth = localStorage.getItem("ss.auth");
			if (auth) localStorage.setItem("ss.auth", JSON.stringify({ ...JSON.parse(auth), account: "me" }));
		});
		log.deletePlaylist("playlist1");
		await page.goto("/");
		const toast = page.locator("[data-toast]").filter({ hasText: "Road trip isn't available any more" });
		await expect(toast).toBeVisible();
		// Focus is on the page's heading (the error); Tab goes on through the page and the player to it.
		await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
		const choose = toast.getByRole("button", { name: "Choose another" });
		for (let i = 0; i < 40 && !(await choose.evaluate((el) => el === document.activeElement)); i++)
			await page.keyboard.press("Tab");
		await expect(choose).toBeFocused();
		await page.keyboard.press("Enter");
		await expect(page).toHaveURL(/\/settings#layout$/);
		await expect(page.getByRole("region", { name: "Layout" }).getByRole("heading", { name: "Layout" })).toBeFocused();
	});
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
			await page.goto("/");
			await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
			/** Nothing reaches past the window's right edge, and every menu or dialog open sits inside it. */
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
		await page.addInitScript(() => {
			if (sessionStorage.getItem("releases-seeded")) return;
			sessionStorage.setItem("releases-seeded", "1");
			localStorage.setItem("ss.releases-seen", JSON.stringify({ demo: Date.now() - 5 * 86_400_000 }));
			const overview = [{ id: "new-releases", type: "new-releases", width: "full", options: {} }];
			localStorage.setItem("ss.layout", JSON.stringify({ state: { overview }, version: 1 }));
		});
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
		// The knob stands out from its track, and on looks different from off.
		for (const look of [off, on, shared]) expect(look.knob).not.toBe(look.track);
		expect(on.track).not.toBe(off.track);
		expect(shared).toEqual(on);

		// A tablet's width: icons only, and a dot on New releases for the releases new since the last look.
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
});
