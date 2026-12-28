/**
 * Helpers shared by the end-to-end specs: demo-mode set-up, error tracking, the axe accessibility
 * check, and what several specs do to a page or read from it. (Which tests run at which screen sizes is set in playwright.config.ts:
 * outside app.spec.ts, the desktop project only, unless the title says "[all sizes]".)
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, type Locator, type Page } from "@playwright/test";

/** Open `path` in demo mode, skipping the landing page. */
export async function enterDemo(page: Page, path = "/"): Promise<void> {
	await page.addInitScript(() => localStorage.setItem("ss.demo", "true"));
	await page.goto(path);
}

/**
 * Demo mode with full motion and these settings. Seeded once per test (not on every load), so
 * choices made in the app survive reloads. Call before page.goto().
 */
export async function seedDemo(page: Page, settings: Record<string, unknown> = {}): Promise<void> {
	await page.addInitScript((s) => {
		if (sessionStorage.getItem("seeded")) return;
		sessionStorage.setItem("seeded", "1");
		localStorage.setItem("ss.demo", "true");
		localStorage.setItem("ss.settings", JSON.stringify({ state: { motion: "full", ...s }, version: 2 }));
	}, settings);
}

/** `ss.colors` as the app keeps it, seeded once per test, as seedDemo does the settings. Call before page.goto(). */
export async function seedColours(page: Page, colours: Record<string, unknown>): Promise<void> {
	await page.addInitScript((c) => {
		if (sessionStorage.getItem("colours-seeded")) return;
		sessionStorage.setItem("colours-seeded", "1");
		localStorage.setItem("ss.colors", JSON.stringify({ state: c, version: 1 }));
	}, colours);
}

/** Collect uncaught errors and console errors (failed resource loads aside). Assert it stays empty. */
export function trackErrors(page: Page): string[] {
	const errors: string[] = [];
	page.on("pageerror", (e) => errors.push(e.message));
	page.on("console", (m) => {
		if (m.type() === "error" && !/Failed to load resource|net::ERR_/.test(m.text())) errors.push(m.text());
	});
	return errors;
}

/** Keep every answer to requests for `url` waiting until the function it returns is called. */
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
 * Move the pointer, as a person reaching for the full-screen player's controls does. They fade
 * after 3 s without input, and a click can't reach them then (Playwright waits for the element
 * to take the click before it moves the mouse, so it would wait for ever). Call it before
 * clicking them after a slow step: axe or a screenshot can take that long on a busy machine.
 */
export async function wakePlayerControls(page: Page): Promise<void> {
	await page.mouse.move(300, 300);
	await page.mouse.move(320, 320);
	await expect(page.getByRole("dialog", { name: /^Full-screen/ })).toHaveAttribute("data-idle", "false");
}

/** Wait until deferred work (anything marked aria-busy) has settled. */
export async function settled(page: Page): Promise<void> {
	await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
}

/** A CSS variable as the app sets it on `<html>`; "" when it sets none and the theme's own applies. */
export const cssVar = (page: Page, name: string): Promise<string> =>
	page.evaluate((n) => document.documentElement.style.getPropertyValue(n).trim(), name);

/** Wait for a tint and the album's accent to be on the page, so nothing changes colour mid-measurement. */
export async function coloursApplied(page: Page): Promise<void> {
	await expect.poll(() => cssVar(page, "--surface-1")).toMatch(/^#[0-9a-f]{6}$/);
	// The default green, or none set: not the album's yet.
	await expect.poll(() => cssVar(page, "--accent")).not.toMatch(/^(#7ed957|)$/);
}

/** Hide or show the window, as minimising it, closing it to the tray or switching tabs does. */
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

/** Lay the Overview out: its widgets in their frames, under the bar. */
export async function customiseOverview(page: Page): Promise<void> {
	await page.getByRole("button", { name: "Customise", exact: true }).first().click();
	await expect(customiseBar(page)).toBeVisible();
	await expect(page.getByRole("list", { name: "Overview widgets" })).toBeVisible();
}

/** The playlists and lists kept on this device, as "account:list" (without creating the database). */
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

/** The WCAG levels the app conforms to: 2.0, 2.1 and 2.2, A and AA (2.2 adds target size). */
export const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

/** No serious or critical WCAG 2.2 A/AA violations (axe). Embedded Spotify players are excluded. */
export async function noSeriousA11y(page: Page, label: string): Promise<void> {
	await settleAnimations(page);
	const results = await new AxeBuilder({ page }).withTags(WCAG_TAGS).exclude("iframe").analyze();
	const serious = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
	expect(
		serious.map((v) => `${label}: ${v.id} (${v.nodes.length}) ${v.nodes[0]?.target.join(" ")} – ${v.help}`),
	).toEqual([]);
}
