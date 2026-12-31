import { expect, test, type Page } from "@playwright/test";
import { enterDemo, settled, sidewaysScroll, trackErrors } from "./helpers";
import { mockSpotify } from "./mock-spotify";

/** The figure on one of the Totals tiles. */
const figure = (page: Page, label: string) =>
	page.getByRole("region", { name: "Totals" }).locator("div.card").filter({ hasText: label }).locator("p.text-3xl");

test.describe("streams (demo history)", () => {
	test("every range shows totals and a chart with the right buckets [all sizes]", async ({ page }) => {
		const errors = trackErrors(page);
		await enterDemo(page, "/streams");
		await expect(page.getByRole("heading", { level: 1, name: "Streams" })).toBeVisible();
		const range = page.getByRole("radiogroup", { name: "Time range" });
		await expect(range.getByRole("radio", { name: "1 week" })).toHaveAttribute("aria-checked", "true");

		const chart = page.getByRole("region", { name: /^Streams · / });
		const counts: number[] = [];
		for (const [label, id, title, fewest, most] of [
			["24 hours", "24h", "Last 24 hours", 24, 25],
			["1 week", "1w", "Past week", 8, 8],
			["1 month", "1m", "Past month", 29, 32],
			["6 months", "6m", "Last 6 months", 26, 28],
			["1 year", "1y", "Past year", 13, 13],
		] as const) {
			await range.getByRole("radio", { name: label }).click();
			await expect(page).toHaveURL(new RegExp(`range=${id}`));
			await expect(page.getByRole("region", { name: `Streams · ${title}` })).toBeVisible();
			await settled(page);
			counts.push(Number((await figure(page, "Streams").textContent())!.replace(/\D/g, "")));
			// The table view lists one row per bucket.
			await chart.getByRole("button", { name: "Table" }).click();
			const buckets = await chart.locator("tbody tr").count();
			expect(buckets, label).toBeGreaterThanOrEqual(fewest);
			expect(buckets, label).toBeLessThanOrEqual(most);
			await chart.getByRole("button", { name: "Table", pressed: true }).click();
		}
		// A longer period never holds fewer streams.
		expect(counts).toEqual([...counts].sort((a, b) => a - b));
		expect(counts.at(-1)).toBeGreaterThan(100);
		expect(await sidewaysScroll(page)).toBeLessThanOrEqual(1);
		expect(errors).toEqual([]);
	});

	test("a custom date range, the play log and CSV export", async ({ page }) => {
		await enterDemo(page, "/streams?range=custom&from=2020-01-01&to=2020-01-01");
		// Long before the demo's history.
		await expect(page.getByRole("heading", { name: "No streams in this period" })).toBeVisible();

		const today = new Date();
		const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
		const from = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 20);
		await page.getByLabel("From").fill(iso(from));
		await page.getByLabel("to", { exact: true }).fill(iso(today));
		await expect(page).toHaveURL(new RegExp(`from=${iso(from)}&to=${iso(today)}`));
		// The address changes before the page shows the new range.
		const title = await page.evaluate(
			(days) => {
				const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
				return `Streams · ${days.map((d) => date.format(new Date(d))).join(" – ")}`;
			},
			[from.getTime(), today.getTime()],
		);
		await expect(page.getByRole("region", { name: title })).toBeVisible();
		await settled(page);
		const total = Number((await page.getByText(/^[\d,]+ plays, short ones included, newest first$/).textContent())!.replace(/\D/g, ""));
		expect(total).toBeGreaterThan(50);

		const log = page.getByRole("region", { name: "Every play" });
		await expect(log.getByRole("listitem")).toHaveCount(50);
		await log.getByRole("button", { name: /Show more/ }).click();
		await expect(log.getByRole("listitem")).toHaveCount(Math.min(total, 250));

		const [download] = await Promise.all([page.waitForEvent("download"), log.getByRole("button", { name: "Export CSV" }).click()]);
		expect(download.suggestedFilename()).toBe(`streams-${iso(from)}-to-${iso(today)}.csv`);
		const csv = await (await download.createReadStream()).toArray();
		const lines = Buffer.concat(csv).toString("utf8").trim().split("\n");
		expect(lines[0]).toBe("played_at,track,artist,album,ms_played,spotify_uri,skipped,shuffle,platform,country");
		expect(lines.length - 1).toBe(total);
	});

	test("a custom range typed from the keyboard is the one typed", async ({ page }) => {
		await enterDemo(page, "/streams?range=custom&from=2025-12-05&to=2025-12-24");
		const from = page.getByLabel("From");
		const to = page.getByLabel("to", { exact: true });
		// Month, day, year, as the field asks for them here. Each date typed passes through others.
		await from.focus();
		await page.keyboard.type("03152025", { delay: 30 });
		await expect(from).toHaveValue("2025-03-15");
		for (let part = 0; part < 4 && !(await to.evaluate((el) => el === document.activeElement)); part++) await page.keyboard.press("Tab");
		await expect(to).toBeFocused();
		await page.keyboard.type("04022025", { delay: 30 });
		await expect(to).toHaveValue("2025-04-02");
		await expect(page).toHaveURL(/from=2025-03-15&to=2025-04-02/);
		await expect(page.getByRole("heading", { level: 2, name: "Mar 15, 2025 – Apr 2, 2025" })).toBeAttached();
		// Left half-way, a field shows the range's date again.
		await page.keyboard.press("Backspace");
		await page.getByRole("heading", { level: 1 }).click();
		await expect(to).toHaveValue("2025-04-02");
	});

	test("bad dates in the address fall back to a sensible range", async ({ page }) => {
		const errors = trackErrors(page);
		await enterDemo(page, "/streams?range=nonsense&from=2025-02-30&to=x");
		await expect(page.getByRole("radio", { name: "1 week" })).toHaveAttribute("aria-checked", "true");
		await page.goto("/streams?range=custom&from=2025-02-30");
		await expect(page.getByRole("region", { name: "Totals" })).toBeVisible();
		expect(errors).toEqual([]);
	});
});

test.describe("streams (signed in)", () => {
	test("plays are saved when the app opens, survive a reload and aren't counted twice", async ({ page }) => {
		const errors = trackErrors(page);
		const log = await mockSpotify(page);
		await page.goto("/streams?range=24h");
		// The fake account's 50 most recent plays are all within the last three hours.
		await expect(figure(page, "Streams")).toHaveText("50");
		await expect(page.getByText(/New plays saved/)).toBeVisible();
		expect(log.requests.some((r) => r.path.startsWith("/me/player/recently-played"))).toBe(true);

		await page.reload();
		await expect(figure(page, "Streams")).toHaveText("50");
		await page.getByRole("button", { name: "Save new plays now" }).click();
		await expect(page.getByText("You're up to date")).toBeVisible();
		await expect(figure(page, "Streams")).toHaveText("50");

		const recent = page.getByRole("region", { name: "Every play" }).getByRole("listitem").first();
		await expect(recent).toContainText("Track 1");
		expect(errors).toEqual([]);
	});

	test("a new account with nothing played explains how history fills up", async ({ page }) => {
		await mockSpotify(page, { empty: true });
		await page.goto("/streams");
		await expect(page.getByRole("heading", { name: "No listening history yet" })).toBeVisible();
		await page.getByRole("link", { name: "Import your Spotify history" }).click();
		await expect(page).toHaveURL(/\/import$/);
	});
});
