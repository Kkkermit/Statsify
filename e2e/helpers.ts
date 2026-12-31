import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page } from "@playwright/test";

/** Open `path` in demo mode, skipping the landing page. */
export async function enterDemo(page: Page, path = "/"): Promise<void> {
	await page.addInitScript(() => localStorage.setItem("ss.demo", "true"));
	await page.goto(path);
}

/**
 * What localStorage holds as the app first starts. Written once per test, so that changes made in the
 * app survive reloads. Call before page.goto().
 */
export async function seedStorage(page: Page, items: Record<string, unknown>): Promise<void> {
	await page.addInitScript((values) => {
		const seeded = `seeded ${Object.keys(values).join()}`;
		if (sessionStorage.getItem(seeded)) return;
		sessionStorage.setItem(seeded, "1");
		for (const [key, value] of Object.entries(values)) localStorage.setItem(key, JSON.stringify(value));
	}, items);
}

/** What localStorage holds under `key`; an empty object when there's nothing. */
export const storedJson = (page: Page, key: string) =>
	page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? "{}"), key);

/** Demo mode with full motion and these settings. */
export const seedDemo = (page: Page, settings: Record<string, unknown> = {}): Promise<void> =>
	seedStorage(page, {
		"ss.demo": true,
		"ss.settings": { state: { motion: "full", ...settings }, version: 2 },
	});

export const seedColours = (page: Page, colours: Record<string, unknown>): Promise<void> =>
	seedStorage(page, { "ss.colors": { state: colours, version: 1 } });

/** Tints at their strongest, with the album's accent: yours on the canvas itself, or the album's on its glass. */
export const STRONG_TINTS = [
	{
		label: "a pink tint and the album's accent",
		colours: { tint: "choice", tintColor: "#e64980", tintStrength: 3, accentFrom: "album" },
		ambient: false,
	},
	{
		label: "the album's tint and accent",
		colours: { tint: "album", tintStrength: 3, accentFrom: "album" },
		ambient: true,
	},
];

export const seedLayout = (page: Page, layout: Record<string, unknown>): Promise<void> =>
	seedStorage(page, { "ss.layout": { state: layout, version: 1 } });

export interface Widget {
	id: string;
	type: string;
	width: "full" | "half";
	options: Record<string, unknown>;
}

/** A widget as the layout holds it. A default widget's id is its type. */
export const widget = (type: string, width: Widget["width"] = "full"): Widget => ({
	id: type,
	type,
	width,
	options: {},
});

/** Every widget type, paired where they can be half as wide. */
export const EVERY_WIDGET: Widget[] = [
	widget("now-playing"),
	widget("key-stats"),
	widget("top-tracks", "half"),
	widget("recent", "half"),
	widget("top-artists"),
	widget("listening-clock"),
	widget("new-releases", "half"),
	widget("pinned", "half"),
	widget("this-week", "half"),
	widget("on-this-day", "half"),
	widget("never-played", "half"),
	widget("top-genres", "half"),
	widget("top-albums", "half"),
	widget("quick-links"),
];

/** The last of `EVERY_WIDGET` on the Overview. */
export const lastWidget = (page: Page): Locator => page.getByRole("region", { name: "Quick links", exact: true });

/** Every page's address (some with a tab or list open), and its heading. */
export const ROUTES: [path: string, heading: RegExp][] = [
	["/", /good (morning|afternoon|evening)|up late/i],
	["/top/tracks", /your top tracks/i],
	["/top/artists", /your top artists/i],
	["/top/albums", /your top albums/i],
	["/top/genres", /your top genres/i],
	["/streams", /^streams$/i],
	["/streams?range=custom", /^streams$/i],
	["/recent", /recently played/i],
	["/insights", /insights/i],
	["/insights?tab=export", /insights/i],
	["/library", /library/i],
	["/library?tab=liked", /library/i],
	["/releases", /new releases/i],
	["/search?q=the", /search/i],
	["/now-playing", /.+/],
	["/lyrics", /.+/],
	["/import", /import your listening history/i],
	["/settings", /settings/i],
	["/nope", /page not found/i],
];

/** Open a page by its address, and wait for it to be drawn. */
export async function visit(page: Page, path = "/"): Promise<void> {
	await page.goto(path);
	await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

/** The Overview's heading, whatever the time of day. */
export const overviewHeading = (page: Page): Locator =>
	page.getByRole("heading", { level: 1, name: /good (morning|afternoon|evening)|up late/i });

/** The player bar. */
export const playerBar = (page: Page): Locator => page.getByRole("region", { name: "Player" });

/** Open a page from the sidebar (the tabs on a phone). */
export const openPage = (page: Page, name: string): Promise<void> =>
	page.getByRole("navigation", { name: "Main" }).getByRole("link", { name, exact: true }).click();

export const toastSaying = (page: Page, text: string | RegExp): Locator =>
	page.locator("[data-toast]").filter({ hasText: text });

export const playlistCard = (page: Page, name: string): Locator =>
	page.locator(".card-interactive").filter({ has: page.getByRole("link", { name, exact: true }) });

/** Pick from the menu on a playlist's card. */
export async function fromCardMenu(page: Page, name: string, item: string): Promise<void> {
	const card = playlistCard(page, name);
	await card.hover();
	await card.getByRole("button", { name: `More for ${name}` }).click();
	await page.getByRole("menuitem", { name: item }).click();
}

/** Make a playlist folder, on the Library page. */
export async function newFolder(page: Page, name: string): Promise<void> {
	await page.getByRole("main").getByRole("button", { name: "New folder" }).click();
	const dialog = page.getByRole("dialog", { name: "New folder" });
	await dialog.getByRole("textbox").fill(name);
	await dialog.getByRole("button", { name: "Create" }).click();
}

/** Sign out, on the Settings page. */
export const signOut = (page: Page): Promise<void> =>
	page.getByRole("main").getByRole("button", { name: "Sign out", exact: true }).click();

/**
 * Go to a page of the app's origin that runs none of its code, as with the app closed or another version of
 * it running. The app itself would write its state back over a change as it unloads.
 */
export async function leaveApp(page: Page): Promise<void> {
	await page.route("**/__app-closed", (route) =>
		route.fulfill({ contentType: "text/html", body: "<!doctype html><title>closed</title>" }),
	);
	await page.goto("/__app-closed");
}

/** Leave `login`'s sign-in in storage, for the next page load. The mock's `switchAccount` answers as them. */
export const storeSignIn = (page: Page, login: string): Promise<void> =>
	page.evaluate((id) => {
		const tokens = { accessToken: id, refreshToken: id, expiresAt: Date.now() + 3_600_000, scope: "", login: id };
		localStorage.setItem("ss.auth", JSON.stringify(tokens));
	}, login);

/** The song a "More options" button is for. */
export const songOf = async (more: Locator): Promise<string> =>
	(await more.getAttribute("aria-label"))!.replace("More options for ", "");

/** The full-screen player, whichever view it shows. */
export const fullScreenPlayer = (page: Page): Locator => page.getByRole("dialog", { name: /^Full-screen/ });

/** Press F, and wait for the full-screen player. */
export async function openFullScreenPlayer(page: Page): Promise<void> {
	await page.locator("body").press("f");
	await expect(fullScreenPlayer(page)).toBeVisible();
}

/** How far the page scrolls sideways (px). It never should. */
export const sidewaysScroll = (page: Page): Promise<number> =>
	page.evaluate(() => {
		const main = document.querySelector("main");
		return Math.max(
			document.documentElement.scrollWidth - window.innerWidth,
			main ? main.scrollWidth - main.clientWidth : 0,
		);
	});

/** The module a request's chunk is named after: /assets/Recent-a1b2c3d4.js is "Recent". */
export const chunkOf = (url: string): string | undefined => /\/assets\/([\w.-]+?)-[\w-]{8}\.js$/.exec(url)?.[1];

/** A file for `setInputFiles`. A string goes in as it is, anything else as JSON. */
export const jsonFile = (name: string, contents: unknown) => ({
	name,
	mimeType: "application/json",
	buffer: Buffer.from(typeof contents === "string" ? contents : JSON.stringify(contents)),
});

/** A Spotify export for `setInputFiles`. */
export const zipFile = (bytes: Uint8Array) => ({
	name: "my_spotify_data.zip",
	mimeType: "application/zip",
	buffer: Buffer.from(bytes),
});

/** An Extended streaming history file of `n` plays, one an hour from New Year's Day. */
export const historyFile = (n: number, year = 2024) =>
	jsonFile(
		`Streaming_History_Audio_${year}.json`,
		Array.from({ length: n }, (_, i) => ({
			ts: new Date(Date.UTC(year, 0, 1) + i * 3_600_000).toISOString(),
			ms_played: 200_000,
			master_metadata_track_name: `Song ${i % 7}`,
			master_metadata_album_artist_name: "Band",
			master_metadata_album_album_name: "LP",
			platform: "Windows 10",
			conn_country: "GB",
		})),
	);

/** Puts `change` into the history saved in the browser; gives how many plays it holds. */
export const changeSavedHistory = (page: Page, change: Record<string, unknown> = {}) =>
	page.evaluate(
		(patch) =>
			new Promise<number>((resolve, reject) => {
				const open = indexedDB.open("spotify-stats");
				open.onerror = () => reject(open.error);
				open.onsuccess = () => {
					const store = open.result.transaction("datasets", "readwrite").objectStore("datasets");
					const get = store.get("me");
					get.onsuccess = () => {
						const saved = get.result as { ts: Float64Array };
						store.put({ ...saved, ...patch }).onsuccess = () => resolve(saved.ts.length);
						open.result.close();
					};
				};
			}),
		change,
	);

/** The page's uncaught and console errors, but for resources that didn't load. Assert it stays empty. */
export function trackErrors(page: Page): string[] {
	const errors: string[] = [];
	page.on("pageerror", (e) => errors.push(e.message));
	page.on("console", (m) => {
		if (m.type() === "error" && !/Failed to load resource|net::ERR_/.test(m.text())) errors.push(m.text());
	});
	return errors;
}

type UrlMatch = string | RegExp | ((url: URL) => boolean);

/** Hold back every answer to requests for `url` until the function it returns is called. */
export async function holdAnswers(page: Page, url: UrlMatch): Promise<() => void> {
	let answer = () => {};
	const answered = new Promise<void>((resolve) => (answer = resolve));
	await page.route(url, async (route) => {
		await answered;
		await route.fallback();
	});
	return answer;
}

/** Answer requests for `url` only after `ms`, as over a slow connection. */
export const delayAnswers = (page: Page, url: UrlMatch, ms: number) =>
	page.route(url, async (route) => {
		await new Promise((resolve) => setTimeout(resolve, ms));
		await route.fallback();
	});

/** Let entrance animations finish, so contrast is measured at full opacity. */
export async function settleAnimations(page: Page): Promise<void> {
	await page.waitForFunction(() =>
		document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Infinity),
	);
}

/**
 * Move the pointer, so that the full-screen player's controls show. They fade after 3 s without
 * input and then take no clicks; axe or a screenshot can take that long.
 */
export async function wakePlayerControls(page: Page): Promise<void> {
	await page.mouse.move(300, 300);
	await page.mouse.move(320, 320);
	await expect(page.getByRole("dialog", { name: /^Full-screen/ })).toHaveAttribute("data-idle", "false");
}

/** Wait until nothing is loading or being worked out (`aria-busy`). */
export async function settled(page: Page): Promise<void> {
	await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
}

/** A CSS variable set on `<html>`; "" when the theme's own applies. */
export const cssVar = (page: Page, name: string): Promise<string> =>
	page.evaluate((n) => document.documentElement.style.getPropertyValue(n).trim(), name);

/** Wait for a tint and the album's accent to be on the page. */
export async function coloursApplied(page: Page): Promise<void> {
	await expect.poll(() => cssVar(page, "--surface-1")).toMatch(/^#[0-9a-f]{6}$/);
	// The default green, or none set: not the album's yet.
	await expect.poll(() => cssVar(page, "--accent")).not.toMatch(/^(#7ed957|)$/);
}

/** Hide or show the window, as minimising it or switching tabs does. */
export async function setVisible(page: Page, visible: boolean): Promise<void> {
	await page.evaluate((show) => {
		Object.defineProperty(document, "visibilityState", { value: show ? "visible" : "hidden", configurable: true });
		Object.defineProperty(document, "hidden", { value: !show, configurable: true });
		document.dispatchEvent(new Event("visibilitychange"));
	}, visible);
}

/** Where an element is on screen; fails when it isn't. */
export async function box(locator: Locator) {
	const b = await locator.boundingBox();
	if (!b) throw new Error("not on screen");
	return b;
}

/** Customise mode's bar, on whichever page is being laid out. */
export const customiseBar = (page: Page): Locator => page.getByRole("region", { name: /^Customising / });

/** Start customise mode on the page on screen. */
export async function startCustomising(page: Page): Promise<void> {
	await page.getByRole("button", { name: "Customise", exact: true }).first().click();
	await expect(customiseBar(page).getByRole("heading")).toBeFocused();
}

/** The widgets in customise mode, by the names on their headers, in reading order. */
export const widgetNames = (page: Page): Promise<string[]> =>
	page
		.getByRole("list", { name: "Overview widgets" })
		.locator(":scope > li [data-drag-handle] > span")
		.allTextContents();

/** Record what live regions tell screen readers: read it with `announced`. Call before page.goto(). */
export async function recordAnnouncements(page: Page): Promise<void> {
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

/** What `recordAnnouncements` recorded since the page loaded. */
export const announced = (page: Page): Promise<string[]> =>
	page.evaluate(() => (window as unknown as { said: string[] }).said);

/** The lists kept on this device, as "account:list". Doesn't create the database. */
export async function keptLists(page: Page): Promise<string[]> {
	return page.evaluate(async () => {
		if (!(await indexedDB.databases()).some((d) => d.name === "ss.library")) return [];
		return new Promise<string[]>((resolve) => {
			const open = indexedDB.open("ss.library");
			open.onerror = () => resolve([]);
			open.onsuccess = () => {
				const d = open.result;
				if (!d.objectStoreNames.contains("index")) {
					d.close();
					resolve([]);
					return;
				}
				const keys = d.transaction("index").objectStore("index").getAllKeys();
				keys.onsuccess = () => {
					d.close();
					resolve(keys.result.map((k) => (k as string[]).join(":")));
				};
			};
		});
	});
}

export const THEMES = ["midnight", "oled", "forest", "light", "contrast"] as const;

/**
 * Give the page the colour the browser paints behind a see-through one. axe doesn't see that colour
 * and assumes white.
 */
export const paintCanvas = (page: Page) =>
	page.addStyleTag({ content: "html { background-color: Canvas !important; }" });

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

/** Fails on serious or critical WCAG 2.2 A/AA violations (axe), in the page or only in `within`. */
export async function noSeriousA11y(page: Page, label: string, within?: string): Promise<void> {
	await settleAnimations(page);
	const axe = new AxeBuilder({ page }).withTags(WCAG_TAGS).exclude("iframe");
	if (within) axe.include(within);
	const { violations } = await axe.analyze();
	const serious = violations.filter((v) => v.impact === "serious" || v.impact === "critical");
	expect(
		serious.map((v) => `${label}: ${v.id} (${v.nodes.length}) ${v.nodes[0]?.target.join(" ")} – ${v.help}`),
	).toEqual([]);
}
