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
