import { expect, test, type Locator, type Page } from "@playwright/test";
import { fakeDesktop } from "./fake-desktop";
import { box, enterDemo, fullScreenPlayer, openFullScreenPlayer, openPage, playerBar, playlistCard, seedDemo, seedStorage, sidewaysScroll, toastSaying, visit } from "./helpers";
import { mockSpotify } from "./mock-spotify";
import { brightest } from "./pixels";

/** The app shell, Settings and the shared overlays (menus, dialogs, toasts, tooltips) as laid out. */

/** An element's background as [r, g, b, a] (0-255), whatever notation the browser reports. */
const background = (locator: Locator) =>
	locator.evaluate((el) => {
		const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
		ctx.fillStyle = getComputedStyle(el).backgroundColor;
		ctx.fillRect(0, 0, 1, 1);
		return Array.from(ctx.getImageData(0, 0, 1, 1).data);
	});

test.describe("phone", () => {
	test("the More sheet fits a phone on its side: Close stays in reach and the list scrolls", async ({ page }) => {
		await page.setViewportSize({ width: 568, height: 320 });
		await seedDemo(page);
		await page.goto("/");
		await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "More", exact: true }).click();
		const sheet = page.getByRole("dialog", { name: "More" });
		await expect(sheet).toBeVisible();
		await expect.poll(async () => (await box(sheet)).y).toBeGreaterThanOrEqual(0);
		await expect(sheet.getByRole("button", { name: "Close" })).toBeInViewport({ ratio: 1 });
		const settings = sheet.getByRole("link", { name: "Settings" });
		await settings.scrollIntoViewIfNeeded();
		await expect(settings).toBeInViewport({ ratio: 1 });
		await settings.click();
		await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
	});

	test("on its side, a phone's notch and home bar cover no control", async ({ page }) => {
		await page.setViewportSize({ width: 844, height: 390 });
		const cdp = await page.context().newCDPSession(page);
		// An iPhone 14's.
		await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { left: 47, right: 47, bottom: 21 } });
		await seedDemo(page, { motion: "reduced" });
		await visit(page, "/top/tracks");
		const clear = async (...controls: Locator[]) => {
			for (const control of controls) {
				const { x, y, width, height } = await box(control);
				expect(x).toBeGreaterThanOrEqual(47);
				expect(x + width).toBeLessThanOrEqual(844 - 47);
				expect(y + height).toBeLessThanOrEqual(390 - 21);
			}
		};
		const player = playerBar(page);
		await clear(page.getByRole("link", { name: "Streams" }), page.getByRole("button", { name: "Account" }), player.getByRole("slider", { name: "Seek" }), player.getByRole("button", { name: "Full-screen player" }));
		await openFullScreenPlayer(page);
		const full = fullScreenPlayer(page);
		await clear(full.getByRole("button", { name: "Close full screen" }), full.getByRole("slider", { name: "Seek" }), full.getByRole("radio", { name: "Cover" }));
		// Its colours still fill the screen.
		expect((await box(full)).width).toBe(844);
		await page.goto("/setup");
		await clear(page.getByRole("heading", { level: 1 }));
	});

	test("a 30-second preview stands above what the player says about Premium [all sizes]", async ({ page }) => {
		await mockSpotify(page, { premium: false });
		await visit(page, "/playlist/playlist0");
		await page.getByRole("button", { name: "Play", exact: true }).last().click();
		const notice = playerBar(page).getByRole("alert");
		await expect(notice).toContainText("You can still preview tracks");
		await page
			.getByRole("button", { name: /^More options for Track/ })
			.first()
			.click();
		await page.getByRole("menuitem", { name: "Play 30-second preview" }).click();
		const preview = page.getByRole("complementary", { name: /^Preview: / });
		await expect
			.poll(async () => {
				const dock = await box(preview);
				return (await box(notice)).y - dock.y - dock.height;
			})
			.toBeGreaterThanOrEqual(0);
	});
});

test.describe("top bar", () => {
	test("on a window 384 px high (200 % zoom), the bars slim down and leave the page more room", async ({ page }) => {
		await page.setViewportSize({ width: 683, height: 384 });
		await seedDemo(page);
		await visit(page);
		const [main, tab] = await Promise.all([
			box(page.locator("#main")),
			box(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Overview" })),
		]);
		expect(main.y).toBeLessThanOrEqual(48);
		expect(tab.height).toBeLessThanOrEqual(48);
		for (const name of ["Overview", "Top", "Library", "Search", "More"])
			await expect(page.getByRole("navigation", { name: "Main" }).getByText(name, { exact: true })).toBeInViewport({
				ratio: 1,
			});
	});

	for (const [width, height, zoom] of [
		[320, 256, "a 1280 x 1024 screen at 400 %"],
		[342, 192, "a 1366 x 768 one at 400 %"],
		[640, 270, "a 2560 x 1080 one at 400 %"],
		[800, 240, "a wide, low window"],
	] as const)
		test(`${zoom} leaves at least half to the page, with every control in reach`, async ({ page }) => {
			await page.setViewportSize({ width, height });
			await seedDemo(page, { motion: "reduced" });
			await visit(page, "/top/tracks");
			const main = page.getByRole("main");
			expect((await box(main)).height).toBeGreaterThanOrEqual(height / 2);
			expect(await sidewaysScroll(page)).toBe(0);

			// By touch: the player's controls, and the way to every page.
			const player = playerBar(page);
			await expect(player.getByRole("button", { name: /^(Play|Pause)$/ })).toBeInViewport({ ratio: 1 });
			await expect(player.getByRole("link", { name: /open (now playing|player)/i })).toBeInViewport({ ratio: 1 });
			const nav = page.getByRole("navigation", { name: "Main" });
			if (width < 768) {
				await nav.getByRole("button", { name: "More", exact: true }).click();
				const sheet = page.getByRole("dialog", { name: "More" });
				for (const name of ["Overview", "Top charts", "Library", "Search", "Settings"])
					await expect(sheet.getByRole("link", { name, exact: true })).toHaveCount(1);
				await sheet.getByRole("button", { name: "Leave demo" }).scrollIntoViewIfNeeded();
				await expect(sheet.getByRole("button", { name: "Leave demo" })).toBeInViewport({ ratio: 1 });
				await sheet.getByRole("button", { name: "Close" }).click();
				await expect(sheet).toHaveCount(0);
			}

			// By keyboard: the top bar's search and menu.
			await page.getByRole("link", { name: "Skip to content" }).focus();
			const search = page.locator("#global-search");
			const account = page.getByRole("button", { name: "Account", exact: true });
			await expect(async () => {
				await page.keyboard.press("Tab");
				await expect(search).toBeFocused({ timeout: 50 });
			}).toPass();
			await expect(search).toBeInViewport({ ratio: 1 });
			await expect(async () => {
				await page.keyboard.press("Tab");
				await expect(account).toBeFocused({ timeout: 50 });
			}).toPass();
			await page.keyboard.press("Enter");
			await expect(page.getByRole("menuitem", { name: "Leave demo" })).toBeVisible();
			await page.keyboard.press("Escape");
			await expect(account).toBeInViewport({ ratio: 1 });
		});

	test("a phone on its side keeps both bars", async ({ page }) => {
		await page.setViewportSize({ width: 667, height: 375 });
		await seedDemo(page);
		await visit(page);
		expect((await box(page.getByRole("main"))).y).toBeGreaterThanOrEqual(47);
		const nav = page.getByRole("navigation", { name: "Main" });
		await expect(nav.getByRole("link", { name: "Overview" })).toBeInViewport({ ratio: 1 });
		expect((await box(playerBar(page))).height).toBeGreaterThan(55);
	});

	test("pages scroll under nothing: the top bar sits above the scrolling area [all sizes]", async ({ page }) => {
		await seedDemo(page, { transparency: true, transparencyLevel: 80 });
		await page.goto("/top/tracks");
		await expect(page.getByRole("table", { name: "Top tracks" })).toBeVisible();
		const search = page.locator("#global-search");
		const before = await search.boundingBox();
		await page.locator("#main").evaluate((el) => el.scrollTo(0, 600));
		await expect.poll(() => page.locator("#main").evaluate((el) => el.scrollTop)).toBeGreaterThan(100);
		expect(await search.boundingBox()).toEqual(before);
		const bar = await search.evaluate((el) => el.closest(".chrome")!.getBoundingClientRect().bottom);
		const main = await page.locator("#main").evaluate((el) => el.getBoundingClientRect().top);
		expect(main).toBeGreaterThanOrEqual(Math.floor(bar));
	});

	for (const width of [1366, 2560]) {
		test(`its controls line up with the page's edges at ${width} px`, async ({ page }) => {
			await page.setViewportSize({ width, height: 900 });
			await seedDemo(page);
			await page.goto("/settings");
			const heading = page.getByRole("heading", { level: 1, name: "Settings" });
			await expect(heading).toBeVisible();
			// The heading is at the page's left edge, this card at its right one.
			const [back, account, h, card] = await Promise.all([
				box(page.getByRole("button", { name: "Go back" })),
				box(page.getByRole("button", { name: "Account" })),
				box(heading),
				box(page.getByRole("region", { name: "Motion & performance" })),
			]);
			expect(Math.abs(back.x - h.x)).toBeLessThanOrEqual(1);
			expect(Math.abs(account.x + account.width - (card.x + card.width))).toBeLessThanOrEqual(1);
		});
	}
});

test.describe("sidebar", () => {
	test("collapses from its edge handle and with [", async ({ page }) => {
		await enterDemo(page);
		const nav = page.getByRole("navigation", { name: "Main" });
		const width = () => nav.evaluate((el) => el.getBoundingClientRect().width);
		const wide = await width();
		await nav.hover();
		await page.getByRole("button", { name: "Collapse sidebar" }).click();
		await expect.poll(width).toBeLessThan(wide / 2);
		await expect(page.getByRole("button", { name: "Expand sidebar" })).toHaveAttribute("aria-expanded", "false");
		await page.locator("body").press("[");
		await expect.poll(width).toBeGreaterThan(wide - 2);
	});

	const mainNav = (page: Page) => page.getByRole("navigation", { name: "Main" });

	for (const { where, size, desktop } of [
		{ where: "in the desktop app at its own size", size: { width: 1320, height: 840 }, desktop: true },
		{ where: "on a small laptop", size: { width: 1366, height: 768 }, desktop: false },
	])
		test(`every main link is whole and can be pressed ${where}`, async ({ page }) => {
			await page.setViewportSize(size);
			if (desktop) await fakeDesktop(page);
			await mockSpotify(page);
			await visit(page);
			const nav = mainNav(page);
			await expect(nav.getByRole("button", { name: "Sign out" })).toBeVisible();
			const links = nav.getByRole("listitem").getByRole("link");
			await expect(links).toHaveCount(11);
			const pressable = () =>
				links.evaluateAll((all) =>
					all.map((a) => {
						const { left, top, bottom } = a.getBoundingClientRect();
						return [top + 1, bottom - 1].every((y) => a.contains(document.elementFromPoint(left + 20, y)));
					}),
				);
			expect(await pressable()).toEqual(Array(11).fill(true));
			// Nothing is faded either: there is nothing more to scroll to.
			await expect(nav.locator("[data-more-y]")).toHaveCount(0);
			for (const link of await links.all()) expect((await box(link)).height).toBeGreaterThanOrEqual(36);
		});

	test("in a low window the current page's link scrolls into view, a pin's too, and none looks disabled", async ({ page }) => {
		await page.setViewportSize({ width: 1366, height: 560 });
		await mockSpotify(page);
		const playlists = [0, 1, 2, 3].map((n) => `playlist${n}`);
		const shelf = {
			pins: playlists.map((id) => ({ kind: "playlist", id })),
			folders: [],
			labels: Object.fromEntries(playlists.map((id) => [id, { name: `Pinned ${id}` }])),
		};
		await seedStorage(page, { "ss.playlist-shelf": { state: { byAccount: { "user:me": shelf } }, version: 1 } });
		await visit(page, "/playlist/playlist3");
		const nav = mainNav(page);
		const link = (name: string) => nav.getByRole("link", { name, exact: true });
		const pins = nav.getByRole("list", { name: "Pinned" }).getByRole("link");
		await expect(pins).toHaveCount(4);
		await expect(pins.last()).toBeInViewport({ ratio: 1 });
		await visit(page, "/settings");
		await expect(link("Settings")).toBeInViewport({ ratio: 1 });
		await expect(link("Overview")).not.toBeInViewport({ ratio: 1 });
		// By a shortcut, with the sidebar where it was.
		await page.keyboard.press("g");
		await page.keyboard.press("o");
		await expect(link("Overview")).toBeInViewport({ ratio: 1 });
		// A page without a link of its own: the section it belongs to.
		await visit(page, "/updates");
		await expect(link("Settings")).toBeInViewport({ ratio: 1 });
		// The window gets lower still.
		await page.setViewportSize({ width: 1366, height: 520 });
		await expect(link("Settings")).toBeInViewport({ ratio: 1 });

		// The fade cuts a link off, and never dims a whole one.
		const list = nav.locator("[data-sidebar-scroll]");
		await openPage(page, "Settings");
		for (const top of [0, 10, 20, 30]) {
			await list.evaluate((el, y) => el.scrollTo(0, y), top);
			const whole = await nav.getByRole("listitem").getByRole("link").evaluateAll((all) => {
				const room = document.querySelector("[data-sidebar-scroll]")!.getBoundingClientRect();
				return all.flatMap((a, i) => {
					const { top, bottom } = a.getBoundingClientRect();
					return top >= room.top && bottom <= room.bottom ? [i] : [];
				});
			});
			const links = nav.getByRole("listitem").getByRole("link");
			const middle = await brightest(page, links.nth(whole[2]).locator("svg"));
			for (const i of [whole[0], whole.at(-1)!])
				expect(await brightest(page, links.nth(i).locator("svg")), `link ${i} scrolled by ${top}`).toBeGreaterThan(middle * 0.8);
		}
	});

	test("a long pinned name is cut short on its own line, and only the current page is marked", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/library");
		// A folder's name can be 60 characters long.
		const name = "Chill mixes for late nights, long weekends and slow Sundays";
		await page.getByRole("main").getByRole("button", { name: "New folder" }).click();
		const field = page.getByPlaceholder("Folder name");
		await expect(field).toBeFocused();
		expect(await field.evaluate((el) => getComputedStyle(el).borderTopColor)).toBe("rgb(255, 255, 255)");
		await field.fill(name);
		await page.getByRole("button", { name: "Create" }).click();
		await page
			.getByRole("link", { name: /^Chill mixes/ })
			.first()
			.click();
		await page.getByRole("button", { name: "Pin to sidebar" }).click();
		const pin = page.getByRole("list", { name: "Pinned" }).getByRole("link", { name });
		await expect(pin).toBeVisible();
		const label = await pin.evaluate((el) => {
			const text = Array.from(el.querySelectorAll("span"))
				.filter((s) => s.textContent === el.textContent)
				.at(-1)!;
			return { height: text.getBoundingClientRect().height, cut: text.scrollWidth > text.clientWidth };
		});
		expect(label.height).toBeLessThanOrEqual(24);
		expect(label.cut).toBe(true);
		expect((await box(pin)).height).toBeLessThanOrEqual(44);

		// The marker beside the current page grows in.
		const nav = page.getByRole("navigation", { name: "Main" });
		const marker = (link: Locator) =>
			link.evaluate((el) => el.querySelector("span[aria-hidden]")!.getBoundingClientRect().height);
		await nav.getByRole("link", { name: "Library" }).click();
		await expect.poll(() => marker(nav.getByRole("link", { name: "Library" }))).toBe(20);
		expect(await marker(nav.getByRole("link", { name: "Overview" }))).toBe(0);
	});

	test("signed in, Sign out under your name is a 24 px target", async ({ page }) => {
		await mockSpotify(page);
		await page.goto("/");
		const signOut = page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Sign out" });
		await expect(signOut).toBeVisible();
		expect((await box(signOut)).height).toBeGreaterThanOrEqual(24);
	});

	test("a playlist card's menu button stays dark over the artwork on Light, so its icon shows", async ({ page }) => {
		await seedDemo(page, { theme: "light" });
		await page.goto("/library");
		const card = playlistCard(page, "Focus Flow");
		await card.hover();
		const button = card.getByRole("button", { name: "More for Focus Flow" });
		await button.hover();
		await expect
			.poll(async () => {
				const [r, g, b, a] = await background(button);
				return a > 128 && r < 80 && g < 80 && b < 80;
			})
			.toBe(true);
		expect((await box(button)).width).toBe(32);
	});
});

test.describe("settings", () => {
	/** Per group: from the heading to the first row, between rows, and from the last row to the card's edge (px). */
	const spacing = (page: Page) =>
		page.locator("#main").evaluate((main) => {
			// Text, controls, and boxes with a fill or border of their own.
			const content = (row: Element) => {
				let top = Infinity;
				let bottom = -Infinity;
				const visit = (el: Element) => {
					const r = el.getBoundingClientRect();
					if (!r.width || !r.height || el.closest(".sr-only")) return;
					const cs = getComputedStyle(el);
					const boxy =
						cs.backgroundColor !== "rgba(0, 0, 0, 0)" ||
						parseFloat(cs.borderTopWidth) > 0 ||
						["BUTTON", "INPUT"].includes(el.tagName);
					if (boxy || !el.children.length) {
						top = Math.min(top, r.top);
						bottom = Math.max(bottom, r.bottom);
					} else Array.from(el.children).forEach(visit);
				};
				Array.from(row.children).forEach(visit);
				return { top, bottom };
			};
			return Array.from(main.querySelectorAll("section[aria-labelledby]")).map((group) => {
				const rows = Array.from(group.querySelector(":scope > div")!.children).filter(
					(r) => r.getBoundingClientRect().height > 0,
				);
				const heading = (group.querySelector(":scope > p") ?? group.querySelector("h2"))!.getBoundingClientRect();
				const c = rows.map(content);
				return {
					first: Math.round(c[0].top - heading.bottom),
					between: c.slice(1).map((x, i) => Math.round(x.top - c[i].bottom)),
					end: Math.round(group.getBoundingClientRect().bottom - c[c.length - 1].bottom),
				};
			});
		});

	test("every row is spaced alike, in every group, with nothing left under the last", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/settings");
		await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
		const groups = await spacing(page);
		expect(groups.length).toBeGreaterThanOrEqual(7);
		const { first, end } = groups[0];
		const between = groups[0].between[0];
		for (const g of groups) {
			expect(g.first).toBe(first);
			expect(g.end).toBe(end);
			for (const gap of g.between) expect(gap).toBe(between);
		}
	});

	test("a custom colour's fields show whole values on a 320 px phone, show focus, and say when a hex is mistyped", async ({
		page,
	}) => {
		await page.setViewportSize({ width: 320, height: 700 });
		await seedDemo(page, { accent: "custom", accentColor: "#ffff66" });
		await page.goto("/settings");
		const red = page.getByRole("spinbutton", { name: "Red" });
		await red.scrollIntoViewIfNeeded();
		for (const name of ["Red", "Green", "Blue"]) {
			const field = page.getByRole("spinbutton", { name });
			expect(await field.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
		}
		// Midnight's text is white, and a focused field's border takes its colour.
		await page.getByRole("textbox", { name: "Hex" }).focus();
		await page.keyboard.press("Tab");
		await expect(red).toBeFocused();
		expect(await red.evaluate((el) => getComputedStyle(el).borderTopColor)).toBe("rgb(255, 255, 255)");

		const hex = page.getByRole("textbox", { name: "Hex" });
		await hex.fill("#12zz");
		await expect(hex).toHaveAttribute("aria-invalid", "true");
		await expect(hex).toHaveAccessibleDescription(/six of 0–9 and A–F/);
		await hex.fill("#3366ff");
		await expect(hex).not.toHaveAttribute("aria-invalid");
	});

	test("the Client ID's error sits under the field, and Save and sign in is as tall as the field [all sizes]", async ({
		page,
	}) => {
		await page.addInitScript(() =>
			localStorage.setItem("ss.settings", JSON.stringify({ state: { motion: "reduced" }, version: 2 })),
		);
		await page.goto("/setup");
		const field = page.getByRole("textbox", { name: "Client ID", exact: true });
		await field.fill("not-a-client-id");
		const submit = page.getByRole("button", { name: "Save and sign in" });
		await submit.click();
		const error = page.getByText("That doesn't look right.");
		await expect(error).toBeVisible();
		const [f, e, s] = await Promise.all([box(field), box(error), box(submit)]);
		expect(e.y).toBeGreaterThanOrEqual(f.y + f.height);
		if (s.y > f.y + f.height) expect(e.y).toBeLessThan(s.y);
		else expect(Math.abs(s.height - f.height)).toBeLessThanOrEqual(1);
	});

	test("in Settings, the Client ID's error comes into view from behind the player bar [all sizes]", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/settings");
		const field = page.getByRole("textbox", { name: "Spotify Client ID" });
		await field.fill("not-a-client-id");
		// The field at the bottom edge leaves no room for the error.
		await field.evaluate((el) => el.scrollIntoView({ block: "end" }));
		await field.press("Enter");
		await expect(field).toBeFocused();
		await expect(page.getByText("That Client ID doesn't look right.")).toBeInViewport({ ratio: 1 });
	});
});

test.describe("dialogs", () => {
	test("a dialog's buttons fit a 320 px phone", async ({ page }) => {
		await page.setViewportSize({ width: 320, height: 568 });
		await mockSpotify(page);
		await page.goto("/settings");
		await page.getByRole("button", { name: "Sign out and erase data" }).click();
		const dialog = page.getByRole("dialog", { name: "Sign out and erase local data?" });
		await expect(dialog).toBeVisible();
		const d = await box(dialog);
		for (const name of ["Cancel", "Erase and sign out"]) {
			const b = await box(dialog.getByRole("button", { name }));
			expect(b.x).toBeGreaterThanOrEqual(d.x);
			expect(b.x + b.width).toBeLessThanOrEqual(d.x + d.width);
		}
		expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
	});
});

test.describe("menus", () => {
	test("a song's menu that fits neither above nor below its button scrolls, and never covers the button", async ({
		page,
	}) => {
		await page.setViewportSize({ width: 1366, height: 480 });
		await seedDemo(page);
		await page.goto("/top/tracks");
		const buttons = page.getByRole("button", { name: /^More options for / });
		await expect(buttons.first()).toBeVisible();
		// The row nearest the window's middle has the least room on either side.
		const middle = await buttons.evaluateAll((els) => {
			const centre = (el: Element) => el.getBoundingClientRect().top + el.getBoundingClientRect().height / 2;
			return els.reduce(
				(best, el, i) =>
					Math.abs(centre(el) - innerHeight / 2) < Math.abs(centre(els[best]) - innerHeight / 2) ? i : best,
				0,
			);
		});
		const button = buttons.nth(middle);
		await button.click();
		const menu = page.getByRole("menu");
		await expect(menu).toBeVisible();
		await expect(menu).toBeInViewport({ ratio: 1 });
		const [m, b] = await Promise.all([box(menu), box(button)]);
		expect(m.y >= b.y + b.height || m.y + m.height <= b.y).toBe(true);
		await page.keyboard.press("End");
		const last = menu.getByRole("menuitem").last();
		await expect(last).toBeFocused();
		await expect(last).toBeInViewport({ ratio: 1 });
	});
});

test.describe("right-click menu", () => {
	test("it stays on a short screen, and opens over a dialog", async ({ page }) => {
		await page.setViewportSize({ width: 844, height: 390 });
		await seedDemo(page);
		await visit(page);
		// Beside the sliders: fields keep the browser's own menu.
		const player = await box(playerBar(page));
		await page.mouse.click(player.x + 4, player.y + player.height - 4, { button: "right" });
		const menu = page.getByRole("menu", { name: "Menu" });
		await expect(menu).toBeVisible();
		await expect(menu).toBeInViewport({ ratio: 1 });
		await page.keyboard.press("Escape");

		await page.locator("body").press("?");
		const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
		await expect(dialog).toBeVisible();
		await dialog.getByText("Play / pause").click({ button: "right" });
		await expect(menu).toBeVisible();
		await expect(menu.getByRole("menuitem", { name: "Back" })).toBeFocused();
		await page.keyboard.press("Escape");
		await expect(menu).toBeHidden();
		await expect(dialog).toBeVisible();
	});
});

test("interface size scales the whole app and is remembered", async ({ page }) => {
	await enterDemo(page, "/settings");
	const slider = page.getByRole("slider", { name: "Interface size" });
	await slider.focus();
	for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowRight");
	await expect(page.getByText("120%")).toBeVisible();
	const size = () => page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
	await expect.poll(size).toBeCloseTo(19.2, 1);
	await page.reload();
	await expect.poll(size).toBeCloseTo(19.2, 1);
	await page.getByRole("button", { name: "Reset", exact: true }).first().click();
	await expect.poll(size).toBeCloseTo(16, 1);
});

test("at the largest interface size, a menu by the page's edge stays in the window", async ({ page }) => {
	await seedDemo(page, { uiScale: 1.5 });
	await page.goto("/");
	await page
		.getByRole("button", { name: /^More options for/ })
		.first()
		.click();
	const menu = page.getByRole("menu");
	await expect(menu).toBeVisible();
	await expect
		.poll(async () => {
			const b = await box(menu);
			return b.x >= 0 && b.x + b.width <= page.viewportSize()!.width;
		})
		.toBe(true);
});

test.describe("toasts", () => {
	test("a toast's icon and close button line up with its title", async ({ page }) => {
		await seedDemo(page);
		await page.goto("/settings");
		await page.getByRole("button", { name: "Clear cache" }).click();
		const toast = toastSaying(page, "Cache cleared");
		await expect(toast).toBeVisible();
		// Measured at the same moment: the toast is sliding in.
		const offsets = () =>
			toast.evaluate((el) => {
				const middle = (e: Element) => {
					const r = e.getBoundingClientRect();
					return r.top + r.height / 2;
				};
				const title = middle(el.querySelector("p")!);
				const icon = middle(el.querySelector("svg")!);
				const close = middle(el.querySelector('button[aria-label="Dismiss notification"]')!);
				return [icon - title, close - title].map((d) => Math.round(Math.abs(d)));
			});
		await expect.poll(offsets).toEqual([0, 0]);
	});

	test("a toast left behind by a dialog that closes doesn't fade in again", async ({ page }) => {
		await seedDemo(page);
		await visit(page);
		await page.evaluate(() => {
			document.documentElement.dataset.fades = "0";
			document.addEventListener("transitionrun", (e) => {
				if (e.propertyName === "opacity" && (e.target as Element).matches("[data-toast]")) document.documentElement.dataset.fades = String(Number(document.documentElement.dataset.fades) + 1);
			});
		});
		const fades = () => page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(document.documentElement.dataset.fades)))));
		await page.keyboard.press("Control+Shift+L");
		const log = page.getByRole("dialog", { name: "Developer log" });
		await log.getByRole("button", { name: "Developer tools" }).click();
		const toast = toastSaying(page, "Use your browser's developer tools");
		await expect(toast).toBeVisible();
		await expect.poll(fades).toBe("1");
		// Drawn inside the dialog until it closes, then anew over the page.
		await page.keyboard.press("Escape");
		await expect(log).toBeHidden();
		await expect(toast).toBeVisible();
		expect(await fades()).toBe("1");
	});

	test("in the desktop app, a toast leaves the window's buttons free", async ({ page }) => {
		await fakeDesktop(page);
		await seedDemo(page);
		await page.goto("/settings");
		await page.getByRole("button", { name: "Clear cache" }).click();
		const toast = toastSaying(page, "Cache cleared");
		await expect(toast).toBeVisible();
		const bar = await box(page.getByRole("button", { name: "Close", exact: true }));
		await expect.poll(async () => (await box(toast)).y).toBeGreaterThanOrEqual(bar.y + bar.height + 16);
		// In customise mode they rise from the player instead.
		await page.getByRole("link", { name: "Customise Overview" }).click();
		await expect(page.getByRole("region", { name: "Customising Overview" })).toBeVisible();
		await page.getByRole("button", { name: "Options for Top artists" }).click();
		await page.getByRole("menuitem", { name: "Remove" }).click();
		const removed = toastSaying(page, "Removed Top artists");
		await expect(removed).toBeVisible();
		const player = await box(playerBar(page));
		await expect
			.poll(async () => {
				const t = await box(removed);
				return Math.abs(player.y - (t.y + t.height) - 16);
			})
			.toBeLessThanOrEqual(2);
	});
});

test.describe("desktop title bar", () => {
	test("its focus rings show inside the window, and Close turns red under the pointer", async ({ page }) => {
		await fakeDesktop(page);
		await seedDemo(page);
		await visit(page);
		for (const name of ["Minimise", "Maximise", "Close"]) {
			const button = page.getByRole("button", { name, exact: true });
			await button.focus();
			await page.keyboard.press("Shift+Tab");
			await page.keyboard.press("Tab");
			await expect(button).toBeFocused();
			const ring = await button.evaluate((el) => {
				const r = el.getBoundingClientRect();
				const cs = getComputedStyle(el);
				const out = parseFloat(cs.outlineOffset) + parseFloat(cs.outlineWidth);
				return { top: r.top - out, right: r.right + out, style: cs.outlineStyle };
			});
			expect(ring.style).toBe("solid");
			expect(ring.top).toBeGreaterThanOrEqual(0);
			expect(ring.right).toBeLessThanOrEqual(page.viewportSize()!.width);
		}
		const close = page.getByRole("button", { name: "Close", exact: true });
		await close.hover();
		await expect.poll(async () => (await background(close)).slice(0, 3)).toEqual([196, 43, 28]);
	});
});
