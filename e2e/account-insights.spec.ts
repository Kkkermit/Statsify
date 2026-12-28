import { expect, test, type Page } from "@playwright/test";
import { noSeriousA11y, seedDemo, settled, trackErrors } from "./helpers";
import { mockSpotify } from "./mock-spotify";

/**
 * What was kept from a Spotify export, where it shows: Insights' Spotify data tab (at every size in
 * app.spec.ts). Without anything kept, no tab, and none of its code. The demo has every part.
 */

const SECTIONS = [
	/^Wrapped \d{4}$/,
	"Sound Capsule",
	"Saved but not played",
	"Your playlists",
	"Your searches",
	"How Spotify sees you",
	"Also in your export",
	"Ad interests",
];

const tab = (page: Page) => page.getByRole("radio", { name: "Spotify data" });
const h2s = (page: Page) => page.getByRole("main").getByRole("heading", { level: 2 });
const region = (page: Page, name: string | RegExp) => page.getByRole("region", { name });
const h1 = (page: Page) => page.getByRole("heading", { level: 1 });

async function openTab(page: Page) {
	await seedDemo(page);
	await page.goto("/insights?tab=export");
	await expect(h2s(page).last()).toHaveText("Ad interests");
	await settled(page);
}

/** The app's own code fetched from now on, by file name without its hash. */
function codeFetched(page: Page): string[] {
	const names: string[] = [];
	page.on("request", (r) => {
		const name = /\/assets\/([\w.-]+?)-[\w-]{8}\.js$/.exec(r.url())?.[1];
		if (name) names.push(name);
	});
	return names;
}

test("Insights has a Spotify data tab with every part kept, at an address of its own", async ({ page }) => {
	const errors = trackErrors(page);
	await seedDemo(page);
	await page.goto("/insights");
	await tab(page).click();
	await expect(page).toHaveURL(/\/insights\?tab=export$/);
	await expect(h2s(page)).toHaveText(SECTIONS);
	await expect(region(page, "Your account")).toContainText("On Spotify since");
	// The keyboard goes on to the other tabs, and back.
	await tab(page).press("ArrowLeft");
	await expect(page.getByRole("radio", { name: "Taste profile" })).toBeFocused();
	await expect(page).toHaveURL(/\/insights\?tab=taste$/);
	await page.keyboard.press("ArrowRight");
	await expect(tab(page)).toBeFocused();
	// On a phone the row of tabs scrolls: it opens on this one.
	await page.setViewportSize({ width: 390, height: 844 });
	await page.reload();
	await expect(tab(page)).toBeChecked();
	await expect(h2s(page)).toHaveText(SECTIONS);
	await expect(tab(page)).toBeInViewport({ ratio: 1 });
	expect(errors).toEqual([]);
});

test("Wrapped: another year, with songs Spotify gave only links for named", async ({ page }) => {
	await openTab(page);
	const wrapped = region(page, /^Wrapped/);
	const [latest, before] = await wrapped.getByRole("radio").allTextContents();
	await expect(wrapped).toContainText(new RegExp(`Your listening history has [\\d,]+ minutes for ${latest}`));
	await wrapped.getByRole("radio", { name: before }).click();
	await expect(page.getByRole("heading", { name: `Wrapped ${before}` })).toBeVisible();
	await expect(wrapped).toContainText(`minutes for ${before}. Wrapped stops counting in the autumn.`);
	for (const name of ["Top songs", "Top artists"]) {
		const list = wrapped.getByRole("list", { name: new RegExp(`^${name}`) });
		await expect(list.getByRole("listitem")).toHaveCount(5);
		await expect(list).not.toContainText(/Looking up|Unknown/);
	}
	// A song opens its stats, like everywhere else.
	await wrapped
		.getByRole("list", { name: /^Top songs/ })
		.getByRole("button")
		.first()
		.click();
	await expect(page.getByRole("dialog")).toContainText("First listened");
});

test("what was saved and never played can be played and saved, and more of it shown by keyboard", async ({ page }) => {
	await openTab(page);
	const never = region(page, "Never played");
	await expect(never.getByRole("listitem")).toHaveCount(8);
	await never.getByRole("button", { name: /^Show more/ }).press("Enter");
	await expect(never.getByRole("listitem")).toHaveCount(28);
	const ninth = never.getByRole("listitem").nth(8).getByRole("button");
	await expect(ninth).toBeFocused();
	const song = (await ninth.locator(".font-semibold").textContent()) ?? "";
	await page.keyboard.press("Enter");
	await expect(region(page, "Player")).toContainText(song);
	await expect(never.getByRole("button", { name: /Save/ })).toBeEnabled();
	await expect(region(page, "Not in the past year").getByRole("listitem").first()).toContainText("Last played");
});

test("a term searched for goes to its results, and an artist to their stats", async ({ page }) => {
	await openTab(page);
	await region(page, "How Spotify sees you")
		.getByRole("list", { name: "Super listener" })
		.getByRole("button")
		.first()
		.click();
	await expect(page.getByRole("dialog")).toContainText("First listened");
	await page.keyboard.press("Escape");
	const term = region(page, "Most searched").getByRole("link").first();
	const words = (await term.textContent())!.replace(/^\d+/, "");
	await term.click();
	await expect(h1(page)).toHaveText("Search");
	const typed = await page.getByRole("searchbox").inputValue();
	expect(typed).not.toBe("");
	expect(words).toContain(typed);
});

test("the tab's sections can be laid out, and stay so", async ({ page }) => {
	await openTab(page);
	await page.getByRole("button", { name: "Customise", exact: true }).click();
	const bar = page.getByRole("region", { name: "Customising Spotify data" });
	await expect(bar).toBeVisible();
	await page.getByRole("button", { name: "Options for Ad interests" }).click();
	await page.getByRole("menuitem", { name: "Hide" }).click();
	await noSeriousA11y(page, "customising the Spotify data tab");
	await bar.getByRole("button", { name: "Done" }).click();
	await expect(h2s(page)).toHaveText(SECTIONS.slice(0, -1));
	await page.reload();
	await expect(h2s(page)).toHaveText(SECTIONS.slice(0, -1));
});

test("beside the queue the tab still fits its room", async ({ page }) => {
	await openTab(page);
	await page.getByRole("button", { name: "Queue", exact: true }).click();
	await expect(page.getByRole("complementary", { name: "Queue" })).toBeVisible();
	await expect
		.poll(() => page.locator("main").evaluate((el) => [el.clientWidth < 900, el.scrollWidth - el.clientWidth]))
		.toEqual([true, 0]);
	for (const heading of await h2s(page).all())
		expect(await heading.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test("with nothing kept there is no tab, its address points to Import, and its code stays away", async ({ page }) => {
	const errors = trackErrors(page);
	const code = codeFetched(page);
	await mockSpotify(page);
	await page.goto("/insights?tab=export");
	await expect(page.getByText(/^Nothing from a Spotify export is kept here yet/)).toBeVisible();
	await expect(page.getByRole("link", { name: "Import your Account data" })).toHaveAttribute("href", "/import");
	await expect(h2s(page).first()).toBeVisible();
	await expect(tab(page)).toHaveCount(0);

	await page.waitForLoadState("networkidle");
	expect(code).toContain("Insights");
	expect(code).not.toContain("ExportInsights");
	expect(errors).toEqual([]);
});
