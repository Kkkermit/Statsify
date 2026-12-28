import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page } from "@playwright/test";

/** Open `path` in demo mode, skipping the landing page. */
export async function enterDemo(page: Page, path = "/"): Promise<void> {
	await page.addInitScript(() => localStorage.setItem("ss.demo", "true"));
	await page.goto(path);
}

/**
 * Demo mode with full motion and these settings, seeded once per test, so that choices made in the
 * app survive reloads. Call before page.goto().
 */
export async function seedDemo(page: Page, settings: Record<string, unknown> = {}): Promise<void> {
	await page.addInitScript((s) => {
		if (sessionStorage.getItem("seeded")) return;
		sessionStorage.setItem("seeded", "1");
		localStorage.setItem("ss.demo", "true");
		localStorage.setItem("ss.settings", JSON.stringify({ state: { motion: "full", ...s }, version: 2 }));
	}, settings);
}

/** The colours (`ss.colors`) to start with, seeded once per test. Call before page.goto(). */
export async function seedColours(page: Page, colours: Record<string, unknown>): Promise<void> {
	await page.addInitScript((c) => {
		if (sessionStorage.getItem("colours-seeded")) return;
		sessionStorage.setItem("colours-seeded", "1");
		localStorage.setItem("ss.colors", JSON.stringify({ state: c, version: 1 }));
	}, colours);
}

/** The Overview's heading, whatever the time of day. */
export const overviewHeading = (page: Page): Locator =>
	page.getByRole("heading", { level: 1, name: /good (morning|afternoon|evening)|up late/i });

/** The player bar. */
export const playerBar = (page: Page): Locator => page.getByRole("region", { name: "Player" });

/** Open a page from the sidebar (the tabs on a phone). */
export const openPage = (page: Page, name: string): Promise<void> =>
	page.getByRole("navigation", { name: "Main" }).getByRole("link", { name, exact: true }).click();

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

/** An Extended streaming history file of `n` plays, one an hour from New Year's Day 2024. */
export const historyFile = (n: number) =>
	jsonFile(
		"Streaming_History_Audio_2024.json",
		Array.from({ length: n }, (_, i) => ({
			ts: new Date(Date.UTC(2024, 0, 1) + i * 3_600_000).toISOString(),
			ms_played: 200_000,
			master_metadata_track_name: `Song ${i % 7}`,
			master_metadata_album_artist_name: "Band",
			master_metadata_album_album_name: "LP",
			platform: "Windows 10",
			conn_country: "GB",
		})),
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

/** Hold back every answer to requests for `url` until the function it returns is called. */
export async function holdAnswers(page: Page, url: string | RegExp): Promise<() => void> {
	let answer = () => {};
	const answered = new Promise<void>((resolve) => (answer = resolve));
	await page.route(url, async (route) => {
		await answered;
		await route.fallback();
	});
	return answer;
}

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
export const customiseBar = (page: Page) => page.getByRole("region", { name: /^Customising / });

/** Start customise mode on the Overview, which is on screen. */
export async function customiseOverview(page: Page): Promise<void> {
	await page.getByRole("button", { name: "Customise", exact: true }).first().click();
	await expect(customiseBar(page)).toBeVisible();
	await expect(page.getByRole("list", { name: "Overview widgets" })).toBeVisible();
}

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

export const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

/** Fails on serious or critical WCAG 2.2 A/AA violations (axe), Spotify's embedded player aside. */
export async function noSeriousA11y(page: Page, label: string): Promise<void> {
	await settleAnimations(page);
	const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).exclude("iframe").analyze();
	const serious = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
	expect(
		serious.map((v) => `${label}: ${v.id} (${v.nodes.length}) ${v.nodes[0]?.target.join(" ")} – ${v.help}`),
	).toEqual([]);
}
