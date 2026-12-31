import { expect, test, type Page } from "@playwright/test";
import { accountDataFiles, accountDataZip, newerAccountDataZip, zipExport } from "./fake-export";
import {
	box,
	chunkOf,
	customiseBar,
	holdAnswers,
	noSeriousA11y,
	seedDemo,
	settleAnimations,
	settled,
	sidewaysScroll,
	startCustomising,
	trackErrors,
	zipFile,
} from "./helpers";
import { mockSpotify } from "./mock-spotify";

/** What was kept from a Spotify export, where it shows. The demo has every part. */

const SECTIONS = [
	"Sound Capsule",
	/^Wrapped \d{4}$/,
	"Saved but not played",
	"Your searches",
	"Your playlists",
	"How Spotify sees you",
	"Ad interests",
	"Also in your export",
];

const tab = (page: Page) => page.getByRole("radio", { name: "Spotify data" });
const h2s = (page: Page) => page.getByRole("main").getByRole("heading", { level: 2 });
const region = (page: Page, name: string | RegExp) => page.getByRole("region", { name });
const h1 = (page: Page) => page.getByRole("heading", { level: 1 });

async function openTab(page: Page, settings: Record<string, unknown> = {}) {
	await seedDemo(page, settings);
	await page.goto("/insights?tab=export");
	await expect(h2s(page).last()).toHaveText("Also in your export");
	await settled(page);
}

test("Insights has a Spotify data tab with every part kept, at an address of its own", async ({ page }) => {
	const errors = trackErrors(page);
	await seedDemo(page);
	await page.goto("/insights");
	await tab(page).click();
	await expect(page).toHaveURL(/\/insights\?tab=export$/);
	await expect(h2s(page)).toHaveText(SECTIONS);
	await expect(region(page, "Your account")).toContainText("On Spotify since");
	await tab(page).press("ArrowLeft");
	await expect(page.getByRole("radio", { name: "Taste profile" })).toBeFocused();
	await expect(page).toHaveURL(/\/insights\?tab=taste$/);
	await page.keyboard.press("ArrowRight");
	await expect(tab(page)).toBeFocused();
	// On a phone the row of tabs scrolls.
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
	await expect(wrapped).toContainText(`minutes for ${before}. Wrapped stops counting weeks before the year ends.`);
	// The latest has only codes for its genres: its artists' are shown by name.
	await expect(wrapped.getByRole("list", { name: "Top genres" }).getByRole("listitem")).toHaveCount(5);
	for (const name of ["Top songs", "Top artists"]) {
		const list = wrapped.getByRole("list", { name: new RegExp(`^${name}`) });
		await expect(list.getByRole("listitem")).toHaveCount(5);
		await expect(list).not.toContainText(/Looking up|Unknown/);
	}
	await wrapped
		.getByRole("list", { name: /^Top songs/ })
		.getByRole("button")
		.first()
		.click();
	await expect(page.getByRole("dialog")).toContainText("First listened");
});

test("Sound Capsule: a week, a month and a highlight lead to what was played then", async ({ page }) => {
	const errors = trackErrors(page);
	await openTab(page);
	const capsule = region(page, "Sound Capsule");
	const songs = capsule.getByRole("list", { name: "Top songs" });
	const before = await songs.textContent();
	const week = capsule.getByRole("combobox", { name: "Week" });
	await expect(week.getByRole("option").first()).toContainText("so far");
	await week.selectOption({ index: 3 });
	await expect(songs).not.toHaveText(before!);
	await capsule.getByRole("list", { name: "Highlights" }).getByRole("button").first().click();
	await expect(page.getByRole("dialog")).toContainText("First listened");
	await page.keyboard.press("Escape");
	const months = capsule.getByRole("radio", { name: "Months" });
	await months.click();
	await expect(capsule.getByRole("region", { name: "Listening time per month" })).toBeVisible();
	await expect(capsule.getByRole("list", { name: "Top genres" }).getByRole("listitem")).toHaveCount(5);
	expect(errors).toEqual([]);
});

test("Back returns to the month and the Wrapped year that were on show", async ({ page }) => {
	await openTab(page);
	const wrapped = region(page, /^Wrapped/);
	const capsule = region(page, "Sound Capsule");
	const year = (await wrapped.getByRole("radio").allTextContents())[1];
	await wrapped.getByRole("radio", { name: year }).click();
	await capsule.getByRole("combobox", { name: "Week" }).selectOption({ index: 3 });
	const week = await capsule.getByRole("combobox", { name: "Week" }).inputValue();
	await capsule.getByRole("radio", { name: "Months" }).click();
	const month = capsule.getByRole("combobox", { name: "Month" });
	await month.selectOption({ index: 1 });
	const chosen = await month.inputValue();
	await region(page, "Most searched").getByRole("link").first().click();
	await expect(h1(page)).toHaveText("Search");
	await page.goBack();
	await expect(page.getByRole("heading", { name: `Wrapped ${year}` })).toBeVisible();
	await expect(month).toHaveValue(chosen);
	await capsule.getByRole("radio", { name: "Weeks" }).click();
	await expect(capsule.getByRole("combobox", { name: "Week" })).toHaveValue(week);
});

test("an export of late 2026 is read whole and shown in words, never codes [all sizes]", async ({ page }) => {
	const errors = trackErrors(page);
	await mockSpotify(page, { empty: true });
	await page.goto("/import");
	await expect(page.getByRole("button", { name: "Choose files" })).toBeEnabled();
	await page.locator('input[type="file"]').setInputFiles(zipFile(newerAccountDataZip()));
	const offer = region(page, "Also in your export");
	await expect(offer).toContainText("Wrapped 2026, 1 month, 3 weeks, 8 highlights");
	await expect(page.getByText(/couldn't be read/)).toHaveCount(0);
	await noSeriousA11y(page, "what an import found");
	await offer.getByRole("button", { name: /^Keep all \d parts$/ }).click();
	await page.getByRole("link", { name: "See it in Insights" }).first().click();
	await expect(h2s(page).first()).toHaveText("Sound Capsule");
	await settled(page);
	const main = page.getByRole("main");
	await expect(main).toContainText("Night Bus Collective");
	await expect(region(page, "Ad interests")).toContainText("Harbour Lights Festival");
	await expect(main).not.toContainText(/spotify:|concept|NaN|Invalid|undefined|\(1P\)|_/);
	expect(await sidewaysScroll(page)).toBe(0);
	await noSeriousA11y(page, "the Spotify data tab");
	expect(errors).toEqual([]);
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
	await startCustomising(page);
	await page.getByRole("button", { name: "Options for Also in your export" }).click();
	await page.getByRole("menuitem", { name: "Hide" }).click();
	await noSeriousA11y(page, "customising the Spotify data tab");
	await customiseBar(page).getByRole("button", { name: "Done" }).click();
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

test("what is kept on the Import page shows on the tab, and goes when it is removed", async ({ page }) => {
	const errors = trackErrors(page);
	await mockSpotify(page, { empty: true });
	await page.goto("/import");
	await expect(page.getByRole("button", { name: "Choose files" })).toBeEnabled();
	await page.locator('input[type="file"]').setInputFiles(zipFile(accountDataZip()));
	const offer = region(page, "Also in your export");
	await offer.getByRole("button", { name: "Untick all" }).click();
	for (const name of ["Saved library", "Wrapped & Sound Capsule"]) await offer.getByRole("checkbox", { name }).check();
	await offer.getByRole("button", { name: "Keep 2 parts" }).click();
	await region(page, "Kept 2 parts of your export").getByRole("link", { name: "See it in Insights" }).click();
	await expect(h2s(page)).toHaveText(["Sound Capsule", "Wrapped 2024", "Saved but not played", "Also in your export"]);
	// Account data holds only a year of plays, too few to say "never".
	await expect(region(page, "Not played in March 2024")).toContainText("38 of 40 songs");
	await expect(page.getByRole("main")).not.toContainText("Never played");

	await page.getByRole("link", { name: "See or remove what's kept" }).click();
	await page.getByRole("button", { name: "Remove all" }).click();
	await page.getByRole("dialog").getByRole("button", { name: "Remove all" }).click();
	await page.goBack();
	await expect(page.getByText(/^Nothing from a Spotify export is kept here yet/)).toBeVisible();
	await expect(tab(page)).toHaveCount(0);
	expect(errors).toEqual([]);
});

test("names and words too long for a line stay inside their cards [all sizes]", async ({ page }) => {
	await mockSpotify(page, { empty: true });
	await page.goto("/import");
	await expect(page.getByRole("button", { name: "Choose files" })).toBeEnabled();
	const endless = "W".repeat(300);
	const files = JSON.parse(
		JSON.stringify(accountDataFiles()).replace(
			/Paper Lantern|The Example Band|Morning coffee|Harbour Stories|Super Listeners|indie folk|play something calm|More about the lighthouse!|Warm guitars|Concert goers/g,
			endless,
		),
	);
	await page.locator('input[type="file"]').setInputFiles(zipFile(zipExport(files)));
	await region(page, "Also in your export").getByRole("button", { name: "Keep all 9 parts" }).click();
	await expect(region(page, "Kept 9 parts of your export")).toBeVisible();
	await page.goto("/insights?tab=export");
	await expect(h2s(page)).toHaveText(SECTIONS);
	await settled(page);
	expect(await sidewaysScroll(page)).toBe(0);
	// A card in a row can run over the next one without the page scrolling.
	const past = await page.locator("main .card").evaluateAll((cards) =>
		cards.flatMap((card) => {
			const right = card.getBoundingClientRect().right;
			const over = [...card.querySelectorAll("*")].find((el) => el.getBoundingClientRect().right > right + 1);
			return over ? [`${card.getAttribute("aria-label")}: ${over.outerHTML.slice(0, 80)}`] : [];
		}),
	);
	expect(past).toEqual([]);
});

test("on a small phone at the largest interface size, the tab fits and songs keep their names", async ({ page }) => {
	await page.setViewportSize({ width: 320, height: 568 });
	await openTab(page, { uiScale: 1.5 });
	expect(await sidewaysScroll(page)).toBe(0);
	const song = page.getByRole("list", { name: "Never played" }).getByRole("button").first();
	const where = song.getByText(/^(Liked|\d+ playlists?)/);
	const [row, meta] = await Promise.all([box(song), box(where)]);
	expect(meta.x + meta.width).toBeLessThanOrEqual(row.x + row.width);
	expect((await box(song.locator(".line-clamp-2"))).width).toBeGreaterThan(80);
	const ranked = page.getByRole("list", { name: "Songs in the most playlists" }).getByRole("button").first();
	expect((await box(ranked.locator(".truncate").first())).width).toBeGreaterThan(80);
});

test("with nothing kept there is no tab, its address points to Import, and its code stays away", async ({ page }) => {
	const errors = trackErrors(page);
	const code: (string | undefined)[] = [];
	page.on("request", (request) => code.push(chunkOf(request.url())));
	await mockSpotify(page);
	await page.goto("/insights?tab=export");
	await expect(page.getByText(/^Nothing from a Spotify export is kept here yet/)).toBeVisible();
	await expect(page.getByRole("link", { name: "Import your Account data" })).toHaveAttribute("href", "/import");
	await expect(h2s(page).first()).toBeVisible();
	await expect(tab(page)).toHaveCount(0);

	await page.goto("/search");
	await expect(page.getByRole("heading", { name: "Start typing to search" })).toBeVisible();
	await page.waitForLoadState("networkidle");
	await expect(page.getByText("You search for most")).toHaveCount(0);
	expect(code).toContain("Insights");
	expect(code).not.toContain("ExportInsights");
	expect(errors).toEqual([]);
});

test("when what was kept can't be read, the tab says so and the keyboard still reaches the others", async ({
	page,
}) => {
	await seedDemo(page);
	await page.addInitScript(() => {
		const open = indexedDB.open.bind(indexedDB);
		indexedDB.open = (name, version) => {
			if (name === "ss.account-data" && !("mended" in window)) throw new DOMException("No disk", "UnknownError");
			return open(name, version);
		};
	});
	await page.goto("/insights?tab=export");
	const again = page.getByRole("main").getByRole("button", { name: "Try again" });
	await expect(again).toBeVisible();
	await expect(tab(page)).toBeChecked();
	await h1(page).focus();
	await page.keyboard.press("Tab");
	await expect(tab(page)).toBeFocused();
	await page.evaluate(() => Object.assign(window, { mended: true }));
	await again.click();
	await expect(h2s(page)).toHaveText(SECTIONS);
});

test("the empty Search page offers what was searched for most, without moving anything [all sizes]", async ({
	page,
}) => {
	await seedDemo(page);
	const answer = await holdAnswers(page, /\/assets\/PastSearches-/);
	await page.goto("/search");
	const empty = page.getByRole("heading", { name: "Start typing to search" });
	await expect(empty).toBeVisible();
	await settleAnimations(page);
	const before = await empty.boundingBox();
	answer();
	const chips = region(page, "You search for most").getByRole("button");
	await expect(chips).toHaveCount(6);
	expect(await empty.boundingBox()).toEqual(before);
	await noSeriousA11y(page, "Search with past searches");

	const term = (await chips.first().textContent())!;
	await chips.first().click();
	const field = page.getByRole("searchbox");
	await expect(field).toHaveValue(term);
	await expect(page.getByRole("heading", { level: 2 }).first()).toBeVisible();
	await expect(chips).toHaveCount(0);
	// On a touch screen focus in the box would bring up the keyboard, over the results.
	const touch = await page.evaluate(() => matchMedia("(pointer: coarse)").matches);
	await expect(touch ? h1(page) : field).toBeFocused();
});

test("an artist's page says how Spotify counts you, and how often you searched for them", async ({ page }) => {
	await seedDemo(page);
	await page.goto("/insights?tab=export");
	const first = region(page, "How Spotify sees you")
		.getByRole("list", { name: "Super listener" })
		.getByRole("button")
		.first();
	const name = (await first.textContent())!;
	await page.goto(`/search?q=${encodeURIComponent(name)}`);
	await page.getByRole("main").getByRole("link", { name, exact: true }).first().click();
	await expect(h1(page)).toHaveText(name);
	await expect(region(page, `You and ${name}`)).toContainText(
		"Your Spotify export counts you among their super listeners.",
	);
});
