import { expect, test } from "@playwright/test";
import { seedDemo, settled, trackErrors } from "./helpers";

/** Getting around: what a page shows is in its address, and names, dates and figures lead to their own page or stats. */

test("a page's address keeps the period and the list it shows, and Back returns to them", async ({ page }) => {
	const errors = trackErrors(page);
	await seedDemo(page);
	await page.goto("/insights?period=nonsense");
	const period = page.getByRole("radiogroup", { name: "Date range" });
	await expect(period.getByRole("radio", { name: "All time" })).toBeChecked();
	await period.getByRole("radio", { name: "Last 90 days" }).click();
	await expect(page).toHaveURL(/\/insights\?period=90d$/);
	await settled(page);
	await page.getByRole("list", { name: "Top artists" }).getByRole("button").first().click();
	await page.getByRole("dialog").getByRole("link", { name: "Artist page" }).click();
	await expect(page).toHaveURL(/\/artist\//);
	await page.goBack();
	await expect(period.getByRole("radio", { name: "Last 90 days" })).toBeChecked();
	await page.getByRole("radio", { name: "Taste profile" }).click();
	await expect(page).toHaveURL(/\/insights\?period=90d&view=taste$/);
	await page.reload();
	await expect(page.getByRole("radio", { name: "Taste profile" })).toBeChecked();
	// Its own link starts it afresh.
	const nav = page.getByRole("navigation", { name: "Main" });
	await nav.getByRole("link", { name: "Insights" }).click();
	await expect(period.getByRole("radio", { name: "All time" })).toBeChecked();

	await page.goto("/recent");
	await page.getByRole("radio", { name: /^Saved log/ }).click();
	await expect(page).toHaveURL(/\/recent\?view=log$/);
	await page.reload();
	await expect(page.getByRole("table", { name: /in your saved log$/ })).toBeVisible();
	expect(errors).toEqual([]);
});

test("Top charts opens on the period it was linked with, and keeps it from chart to chart", async ({ page }) => {
	await seedDemo(page);
	await page.goto("/top/artists?range=long_term");
	const range = page.getByRole("radiogroup", { name: "Time range" });
	const checked = range.getByRole("radio", { checked: true });
	await expect(checked).toHaveAccessibleName("Last year");
	await page.getByRole("navigation", { name: "Chart type" }).getByRole("link", { name: "Albums" }).click();
	await expect(page).toHaveURL(/\/top\/albums\?range=long_term$/);
	await expect(checked).toHaveAccessibleName("Last year");
	// "See all" shows the list the widget starts.
	await page.goto("/");
	await expect(page.getByRole("region", { name: "Top tracks this month" }).getByRole("link", { name: "See all" })).toHaveAttribute("href", "/top/tracks?range=short_term");
});

test("records, streaks and years on Insights lead to the days, the song and the year they're about", async ({ page }) => {
	await seedDemo(page);
	await page.goto("/insights");
	const records = page.getByRole("region", { name: "Records" });
	const day = records.getByRole("link", { name: /: what you played that day$/ }).first();
	const minutes = (await day.innerText()).trim();
	// Pressed anywhere: the whole card leads there, not only its words.
	await records.getByText("Biggest day").click({ force: true });
	await expect(page).toHaveURL(/\/streams\?range=custom&from=(\d{4}-\d\d-\d\d)&to=\1$/);
	await expect(page.getByRole("region", { name: "Totals" })).toContainText(`Time listened${minutes}`);
	await page.goBack();
	await expect(day).toBeInViewport();

	await records.getByRole("button", { name: /× in a day: your stats for / }).click();
	await expect(page.getByRole("dialog")).toContainText("Song");
	await page.keyboard.press("Escape");

	const main = page.getByRole("main");
	await page.getByRole("list", { name: "Listening per year" }).getByRole("link").last().click();
	await expect(page).toHaveURL(/\/insights\?period=y\d{4}$/);
	await expect(page.getByRole("heading", { level: 1, name: "Insights" })).toBeFocused();
	expect(await main.evaluate((el) => el.scrollTop)).toBe(0);
	await page.goBack();
	await expect(page.getByRole("radiogroup", { name: "Date range" }).getByRole("radio", { name: "All time" })).toBeChecked();
	await expect.poll(() => main.evaluate((el) => el.scrollTop)).toBeGreaterThan(1000);

	await page.getByRole("region", { name: "Summary" }).getByRole("link", { name: /^\d+ days: what you played on those days$/ }).click();
	await expect(page.getByRole("region", { name: "Totals" })).toBeVisible();
});

test("the details of an artist or a song play it, queue it, and lead to the days it was played", async ({ page }) => {
	await seedDemo(page);
	await page.goto("/top/artists?range=all_time");
	await page.getByRole("list", { name: /^Your artists, / }).getByRole("button").first().click();
	const sheet = page.getByRole("dialog");
	const artist = await sheet.getByRole("heading", { level: 2 }).innerText();
	await sheet.getByRole("button", { name: "Play", exact: true }).click();
	await expect(page.getByLabel("Player", { exact: true })).toContainText(artist);

	await sheet.getByRole("list", { name: "Top songs" }).getByRole("button").first().click();
	const song = await sheet.getByRole("heading", { level: 2 }).innerText();
	await sheet.getByRole("button", { name: "Add to queue" }).click();
	await expect(page.getByText(`Added “${song}” to the queue`)).toBeVisible();
	await sheet.getByRole("region", { name: "All-time stats" }).getByRole("link").first().click();
	await expect(page).toHaveURL(/\/streams\?range=custom&from=/);
	await expect(sheet).toBeHidden();
	await expect(page.getByRole("region", { name: "Every play" })).toContainText(song);
});
