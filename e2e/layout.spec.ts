import { expect, test, type Locator, type Page } from "@playwright/test";
import {
	box,
	customiseBar,
	ROUTES,
	seedDemo,
	settled,
	sidewaysScroll,
	startCustomising,
	trackErrors,
	visit,
} from "./helpers";
import { mockSpotify } from "./mock-spotify";
import { json } from "./respond";

/** Alignment rules the pages share, measured in pixels. */

/**
 * Everything the page paints that reaches past its gutters by more than a pixel. Rows that scroll sideways
 * are left out: they bleed to the screen's edge on purpose.
 */
const pastGutters = (page: Page) =>
	page
		.locator("#main > div")
		.first()
		.evaluate((pageEl) => {
			const cs = getComputedStyle(pageEl);
			const r = pageEl.getBoundingClientRect();
			const left = r.left + parseFloat(cs.paddingLeft);
			const right = r.right - parseFloat(cs.paddingRight);
			const scrolls = (el: Element) => ["auto", "scroll", "hidden", "clip"].includes(getComputedStyle(el).overflowX);
			const clipped = (el: Element) => {
				for (let p: Element | null = el; p && p !== pageEl; p = p.parentElement) if (scrolls(p)) return true;
				return false;
			};
			const shown = (el: Element) =>
				el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && !el.closest(".sr-only");
			const out: string[] = [];
			const check = (b: DOMRect, el: Element) => {
				if (b.width && b.height && (b.left < left - 1 || b.right > right + 1))
					out.push(`${el.tagName.toLowerCase()} "${(el.textContent ?? "").trim().slice(0, 40)}"`);
			};
			const walker = document.createTreeWalker(pageEl, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
			for (let n = walker.nextNode(); n; n = walker.nextNode()) {
				const el = n instanceof Element ? n : n.parentElement;
				if (!el || clipped(el) || !shown(el) || ["fixed", "absolute"].includes(getComputedStyle(el).position)) continue;
				if (n instanceof Text) {
					if (!n.textContent?.trim()) continue;
					const range = document.createRange();
					range.selectNodeContents(n);
					for (const b of range.getClientRects()) check(b, el);
					continue;
				}
				const s = getComputedStyle(el);
				const paints =
					s.backgroundColor !== "rgba(0, 0, 0, 0)" ||
					s.backgroundImage !== "none" ||
					parseFloat(s.borderLeftWidth) > 0 ||
					parseFloat(s.borderRightWidth) > 0;
				if (paints || ["IMG", "svg", "CANVAS", "INPUT", "SELECT"].includes(el.tagName))
					check(el.getBoundingClientRect(), el);
			}
			return [...new Set(out)];
		});

test("no page scrolls sideways on a 320 px phone at the largest interface size", async ({ page }) => {
	test.setTimeout(90_000);
	await page.setViewportSize({ width: 320, height: 568 });
	await seedDemo(page, { uiScale: 1.5 });
	for (const path of [...ROUTES.map(([route]) => route), "/updates", "/setup"]) {
		await visit(page, path);
		await settled(page);
		expect(await sidewaysScroll(page), path).toBe(0);
		if (path === "/import") expect(await pastGutters(page), path).toEqual([]);
	}
});

test("no page scrolls sideways beside the queue on a laptop at the largest interface size", async ({ page }) => {
	test.setTimeout(90_000);
	await seedDemo(page, { uiScale: 1.5, queueOpen: true });
	await visit(page, "/library");
	const main = page.getByRole("main");
	const playlist = await main.locator('a[href^="/playlist/"]').first().getAttribute("href");
	await visit(page, "/top/albums");
	const album = await main.locator('a[href^="/album/"]').first().getAttribute("href");
	const artist = await main.locator('a[href^="/artist/"]').first().getAttribute("href");
	for (const path of [...ROUTES.map(([route]) => route), playlist!, album!, artist!]) {
		await visit(page, path);
		await settled(page);
		await expect(page.getByRole("complementary", { name: "Queue" })).toBeVisible();
		expect(await sidewaysScroll(page), path).toBe(0);
	}
});

test("inner pages open with their title, no label over it, and in a smaller size than the Overview's greeting", async ({ page }) => {
	await seedDemo(page);
	const heading = page.getByRole("main").getByRole("heading", { level: 1 });
	const size = (el: Locator) => el.evaluate((node) => parseFloat(getComputedStyle(node).fontSize));
	for (const { width, height, inner } of [
		{ width: 1366, height: 768, inner: 30 },
		{ width: 360, height: 740, inner: 24 },
	]) {
		await page.setViewportSize({ width, height });
		await visit(page);
		expect(await size(heading.locator("span").first())).toBeGreaterThanOrEqual(inner * 1.25);
		for (const path of ["/top/genres", "/streams", "/recent", "/insights", "/library", "/releases", "/search", "/import", "/settings", "/updates"]) {
			await visit(page, path);
			const title = await heading.innerText();
			expect((await page.getByRole("main").innerText()).startsWith(title), `${path} starts with ${title}`).toBe(true);
			expect(await size(heading), path).toBe(inner);
			// Still above the sections' own titles.
			for (const section of (await page.getByRole("main").getByRole("heading", { level: 2 }).all()).slice(0, 3))
				expect(await size(section), path).toBeLessThan(inner);
		}
	}
});

test.describe("on a 320 px phone, nothing reaches past the page's gutters", () => {
	test.use({ viewport: { width: 320, height: 720 } });

	const DEMO = [
		"/",
		"/top/tracks",
		"/top/genres",
		"/streams",
		"/recent",
		"/insights",
		"/library",
		"/search?q=the",
		"/now-playing",
		"/lyrics",
		"/import",
		"/settings",
	];
	for (const path of DEMO)
		test(`demo ${path}`, async ({ page }) => {
			await seedDemo(page, { motion: "reduced" });
			await visit(page, path);
			await settled(page);
			await expect.poll(() => pastGutters(page)).toEqual([]);
		});

	// The fake account's fifth names are 400 letters with no space to break at.
	for (const [path, heading] of [
		["/playlist/playlist4", /^A+ Playlist$/],
		["/artist/artist4", /^A+ Artist$/],
		["/library", "Library"],
	] as const)
		test(`signed in, long names: ${path}`, async ({ page }) => {
			await mockSpotify(page, { hostile: true, playlistSizes: [8, 8, 8, 8, 30] });
			await page.goto(path);
			await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible();
			await settled(page);
			await expect.poll(() => pastGutters(page)).toEqual([]);
		});

	for (const path of ["/library", "/library?folder=f1", "/playlist/playlist0"])
		test(`signed in, a pinned folder with a long name: ${path}`, async ({ page }) => {
			await mockSpotify(page);
			await page.addInitScript((name) => {
				const folder = { id: "f1", name, playlists: ["playlist0"] };
				const shelf = { pins: [{ kind: "folder", id: "f1" }], folders: [folder, { ...folder, id: "f2" }], labels: {} };
				localStorage.setItem("ss.playlist-shelf", JSON.stringify({ state: { byAccount: { "user:me": shelf } }, version: 1 }));
			}, "W".repeat(60));
			await page.goto(path);
			await expect(page.getByRole("main").getByText(/W{60}/).first()).toBeVisible();
			await settled(page);
			await expect.poll(() => pastGutters(page)).toEqual([]);
		});

	test("signed in, an artist you've played whose name is one long word", async ({ page }) => {
		await mockSpotify(page);
		const artist = { id: "long", type: "artist", uri: "spotify:artist:long", name: "W".repeat(33), images: [], genres: [] };
		const track = { id: "t", type: "track", uri: "spotify:track:t", name: "Song", duration_ms: 200_000, artists: [artist], album: { id: "al", name: "Album", images: [], artists: [artist] } };
		const answer = (path: RegExp, body: unknown) => page.route(path, (route) => json(route, body));
		await answer(/\/v1\/artists\/long$/, artist);
		await answer(/\/recently-played/, { items: [{ track, played_at: "2026-01-02T03:04:05.000Z", context: null }], next: null });
		await page.goto("/artist/long");
		await expect(page.getByRole("heading", { level: 2, name: `You and ${artist.name}` })).toBeVisible();
		await expect.poll(() => pastGutters(page)).toEqual([]);
	});
});

test("on a phone, a See all that wraps under its section's title starts where the title does", async ({ page }) => {
	await page.setViewportSize({ width: 375, height: 720 });
	await seedDemo(page, { motion: "reduced" });
	await page.goto("/");
	const section = page.getByRole("region", { name: "Top tracks this month" });
	const link = section.getByRole("link", { name: "See all" });
	const [title, linkBox] = await Promise.all([box(section.getByRole("heading", { level: 2 })), box(link)]);
	expect(linkBox.y).toBeGreaterThan(title.y + title.height);
	// Its padding only widens the target.
	const text = await link.evaluate((el) => {
		const range = document.createRange();
		range.selectNodeContents(el.firstChild!);
		return range.getBoundingClientRect().left;
	});
	expect(Math.abs(text - title.x)).toBeLessThanOrEqual(1);
});

test("on a phone, a playlist's other actions sit in short rows, their icons in line with the title", async ({
	page,
}) => {
	await page.setViewportSize({ width: 375, height: 720 });
	await seedDemo(page, { motion: "reduced" });
	await page.goto("/library");
	await page.locator('main a[href^="/playlist/"]').first().click();
	const stats = page.getByRole("button", { name: "Playlist stats" });
	const open = page.getByRole("button", { name: "Open in Spotify" });
	await expect(open).toBeVisible();
	const title = await box(page.getByRole("heading", { level: 1 }));
	const [statsBox, openBox, icon] = await Promise.all([box(stats), box(open), box(stats.locator("svg"))]);
	expect(Math.abs(icon.x - title.x)).toBeLessThanOrEqual(1);
	// Four actions in two rows.
	expect(statsBox.height).toBeLessThanOrEqual(36);
	expect(openBox.y + openBox.height - statsBox.y).toBeLessThanOrEqual(2 * 36 + 8);
});

test("Overview's sections sit the same distance below what comes before them", async ({ page }) => {
	await seedDemo(page, { motion: "reduced" });
	await page.goto("/");
	await expect(page.getByRole("region", { name: "Top tracks this month" }).getByRole("row").first()).toBeVisible();
	const gaps = await page
		.locator("#main > div > div")
		.first()
		.evaluate((pageEl) =>
			["top-tracks", "top-artists", "listening-clock"].map((id) => {
				const section = document.getElementById(`${id}-heading`)!.closest("section")!;
				let block: Element = section;
				while (block.parentElement !== pageEl) block = block.parentElement!;
				return Math.round(
					section.getBoundingClientRect().top - block.previousElementSibling!.getBoundingClientRect().bottom,
				);
			}),
		);
	expect(new Set(gaps).size).toBe(1);
});

test("the bar for customising Insights stands clear of the summary above it", async ({ page }) => {
	await seedDemo(page, { motion: "reduced" });
	for (const [path, summary] of [
		["/insights", "Summary"],
		["/insights?tab=export", "Your account"],
	]) {
		await page.goto(path);
		const above = page.getByRole("region", { name: summary, exact: true });
		await expect(above).toBeVisible();
		await startCustomising(page);
		await page.locator("#main").evaluate((main) => main.scrollTo(0, 0));
		const [tiles, barBox] = await Promise.all([box(above), box(customiseBar(page))]);
		expect(barBox.y - (tiles.y + tiles.height)).toBeGreaterThanOrEqual(16);
	}
});

test("the Overview's stand-in for a missing profile picture has its icon in the middle", async ({ page }) => {
	await mockSpotify(page);
	await page.route("https://api.spotify.com/v1/me", (route) =>
		json(route, { id: "me", display_name: "Test User", images: [] }),
	);
	await page.goto("/");
	const picture = page.getByRole("heading", { level: 1, name: /Test$/ }).locator("div:has(> svg)");
	const [circle, icon] = [await box(picture), await box(picture.locator("svg"))];
	expect(Math.abs(circle.x + circle.width / 2 - (icon.x + icon.width / 2))).toBeLessThan(1);
	expect(Math.abs(circle.y + circle.height / 2 - (icon.y + icon.height / 2))).toBeLessThan(1);
});

test("the lyrics page with nothing playing keeps its picture whole on a phone on its side", async ({ page }) => {
	await page.setViewportSize({ width: 667, height: 375 });
	await mockSpotify(page, { empty: true });
	await page.goto("/lyrics");
	const nothing = page.locator("#main div:has(> h3)").filter({ hasText: "Nothing is playing" });
	const picture = await box(nothing.locator("div:has(> svg)"));
	expect(Math.abs(picture.width - picture.height)).toBeLessThan(1);
	// Nothing of it is out of reach above where it scrolls to.
	expect(picture.y).toBeGreaterThan((await box(page.getByRole("heading", { level: 1 }))).y);
});

test("cards with a title keep the same padding from page to page", async ({ page }) => {
	await seedDemo(page, { motion: "reduced" });
	const inset = async (path: string, card: Locator) => {
		await page.goto(path);
		const [c, title] = await Promise.all([box(card), box(card.getByRole("heading").first())]);
		return [Math.round(title.x - c.x), Math.round(title.y - c.y)];
	};
	const settings = await inset("/settings", page.getByRole("region", { name: "Appearance" }));
	expect(await inset("/streams", page.getByRole("region", { name: /^Streams · / }))).toEqual(settings);
	expect(await inset("/now-playing", page.getByRole("region", { name: "Up next" }))).toEqual(settings);
});

test.describe("settings", () => {
	test("slider rows read like the other rows: a name, then what it does, at the same sizes", async ({ page }) => {
		await seedDemo(page, { motion: "reduced" });
		await page.goto("/settings");
		const group = page.getByRole("region", { name: "Appearance" });
		const lineOf = (text: string) => group.getByText(text, { exact: true });
		const [sliderName, switchName] = await Promise.all([
			box(lineOf("Interface size")),
			box(lineOf("Frosted glass blur")),
		]);
		expect(sliderName.height).toBe(switchName.height);
		const [hint, description] = await Promise.all([
			box(group.getByText(/^Makes text, artwork and controls bigger or smaller/)),
			box(group.getByText("Blurs what's behind panels. Uses a little more GPU.")),
		]);
		// One line each at this width.
		expect(hint.height).toBe(description.height);
		expect(hint.y).toBeLessThan((await box(page.getByRole("slider", { name: "Interface size" }))).y);
	});

	test("on a phone, theme previews in a row start level however long their names", async ({ page }) => {
		await page.setViewportSize({ width: 320, height: 720 });
		await seedDemo(page, { motion: "reduced" });
		await page.goto("/settings");
		const themes = page.getByRole("radiogroup", { name: "Theme" }).getByRole("radio");
		await expect(themes).toHaveCount(6);
		const tops = await themes.evaluateAll((els) =>
			els.map((el) => Math.round(el.firstElementChild!.getBoundingClientRect().top - el.getBoundingClientRect().top)),
		);
		expect(new Set(tops).size).toBe(1);
	});
});

test("on a phone, the lyrics card's links stay on one line each, side by side", async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 720 });
	await seedDemo(page, { motion: "reduced" });
	await page.goto("/now-playing");
	const card = page.getByRole("region", { name: "Lyrics" });
	const [full, fullScreen] = await Promise.all([
		box(card.getByRole("link", { name: "Full lyrics" })),
		box(card.getByRole("button", { name: "Full-screen lyrics" })),
	]);
	expect(full.height).toBeLessThanOrEqual(24);
	expect(Math.abs(full.y + full.height / 2 - (fullScreen.y + fullScreen.height / 2))).toBeLessThanOrEqual(1);
});

test("on a phone, a chart's explanation takes the card's width, not a column beside its Table button", async ({
	page,
}) => {
	await page.setViewportSize({ width: 320, height: 720 });
	await seedDemo(page, { motion: "reduced" });
	await page.goto("/streams");
	const chart = page.getByRole("region", { name: /^Streams · / });
	const [title, table, explanation] = await Promise.all([
		box(chart.getByRole("heading", { level: 3 })),
		box(chart.getByRole("button", { name: "Table" })),
		box(chart.getByText(/^Per day\. A stream is a play of 30 seconds or more/)),
	]);
	expect(explanation.y).toBeGreaterThanOrEqual(title.y + title.height);
	expect(explanation.x + explanation.width).toBeGreaterThan(table.x + table.width - 1);
	expect(Math.abs(table.y + table.height / 2 - (title.y + title.height / 2))).toBeLessThanOrEqual(1);
});

/**
 * The focused control, if something that scrolls clips its focus ring: its own, or that of the nearest box
 * around it that draws one.
 */
const clippedRing = (page: Page) =>
	page.evaluate(() => {
		const focused = document.activeElement;
		let el = focused;
		while (el && getComputedStyle(el).outlineStyle === "none") el = el.parentElement;
		if (!focused || !el || !document.getElementById("main")?.contains(el)) return null;
		// Links in a line cut short with "…" show focus by their underline instead.
		if (getComputedStyle(focused).textDecorationLine.includes("underline")) return null;
		const s = getComputedStyle(el);
		const out = parseFloat(s.outlineOffset) + parseFloat(s.outlineWidth);
		const r = el.getBoundingClientRect();
		for (let p = el.parentElement; p; p = p.parentElement) {
			const ps = getComputedStyle(p);
			if (ps.overflowX === "visible" && ps.overflowY === "visible") continue;
			const c = p.getBoundingClientRect();
			if (
				r.left - out < c.left - 0.5 ||
				r.right + out > c.right + 0.5 ||
				r.top - out < c.top - 0.5 ||
				r.bottom + out > c.bottom + 0.5
			)
				return `${focused.tagName.toLowerCase()} "${(focused.getAttribute("aria-label") ?? focused.textContent ?? "").trim().slice(0, 30)}"`;
		}
		return null;
	});

/** Tab through the first `presses` controls of the page, collecting the clipped rings. */
async function tabThrough(page: Page, presses: number) {
	const clipped = new Set<string>();
	await page.locator("#main").focus();
	for (let i = 0; i < presses; i++) {
		await page.keyboard.press("Tab");
		const found = await clippedRing(page);
		if (found) clipped.add(found);
	}
	return [...clipped];
}

test.describe("focus rings are whole, wherever a control sits", () => {
	test("in rows that scroll sideways, on a phone", async ({ page }) => {
		await page.setViewportSize({ width: 375, height: 720 });
		await seedDemo(page, { motion: "reduced" });
		await page.goto("/top/tracks");
		const kinds = page.getByRole("navigation", { name: "Chart type" });
		await expect(kinds).toBeVisible();
		expect(await tabThrough(page, 6)).toEqual([]);
		// A press on the sliver that shows doesn't slide the row out from under the pointer.
		await page.goto("/top/tracks");
		const link = kinds.getByRole("link", { name: "Genres & eras" });
		const [row, genres] = await Promise.all([box(kinds), box(link)]);
		expect(genres.x + genres.width).toBeGreaterThan(row.x + row.width);
		await page.mouse.move(row.x + row.width - 12, genres.y + genres.height / 2);
		await page.mouse.down();
		expect((await box(link)).x).toBe(genres.x);
		await page.mouse.up();
		await expect(page).toHaveURL(/\/top\/genres$/);
		await page.goto("/");
		await expect(page.getByRole("list", { name: "Top artists this month" }).getByRole("link").first()).toBeVisible();
		await page.getByRole("region", { name: "Top artists this month" }).getByRole("link", { name: "See all" }).focus();
		await page.keyboard.press("Tab");
		expect(await clippedRing(page)).toBeNull();
	});

	test("at the edge of the page as it scrolls, and in the lyrics", async ({ page }) => {
		await seedDemo(page, { motion: "reduced" });
		await page.goto("/streams");
		await expect(page.getByRole("img", { name: /^Streams per day/ })).toBeVisible();
		expect(await tabThrough(page, 6)).toEqual([]);
		await page.goto("/lyrics");
		await expect(page.getByRole("region", { name: "Lyrics" })).toBeVisible();
		expect(await tabThrough(page, 10)).toEqual([]);
	});
});

for (const [name, width, height] of [
	["a 320 px phone or 400 % zoom", 320, 640],
	["4K", 3840, 2160],
] as const) {
	test(`${name}: every page fits without horizontal scrolling`, async ({ page }) => {
		const errors = trackErrors(page);
		await page.setViewportSize({ width, height });
		await seedDemo(page);
		for (const [path] of ROUTES) {
			await page.goto(path);
			await page.waitForLoadState("networkidle");
			expect(await sidewaysScroll(page), path).toBeLessThanOrEqual(1);
		}
		expect(errors).toEqual([]);
	});
}
