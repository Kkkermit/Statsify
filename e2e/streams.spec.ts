import { expect, test, type Page } from "@playwright/test";
import { mockSpotify } from "./mock-spotify";
import { settled, trackErrors } from "./helpers";

const tile = (page: Page, label: string) => page.getByRole("region", { name: "Totals" }).locator("div.card").filter({ hasText: label }).locator("p.text-3xl");

test.describe("streams (demo history)", () => {
	test.beforeEach(async ({ page }) => {
		await page.addInitScript(() => localStorage.setItem("ss.demo", "true"));
	});

	test("every range shows totals and a chart with the right buckets [all sizes]", async ({ page }) => {
		const errors = trackErrors(page);
		await page.goto("/streams");
		await expect(page.getByRole("heading", { level: 1, name: "Streams" })).toBeVisible();
		const range = page.getByRole("radiogroup", { name: "Time range" });
		await expect(range.getByRole("radio", { name: "1 week" })).toHaveAttribute("aria-checked", "true");

		const counts: Record<string, number> = {};
		for (const [label, rows, title] of [
			["24 hours", [24, 25], "Last 24 hours"],
			["1 week", [8, 8], "Last week"],
			["1 month", [29, 32], "Last month"],
			["6 months", [26, 28], "Last 6 months"],
			["1 year", [13, 13], "Last year"],
		] as const) {
			await range.getByRole("radio", { name: label }).click();
			await expect(page).toHaveURL(new RegExp(`range=${{ "24 hours": "24h", "1 week": "1w", "1 month": "1m", "6 months": "6m", "1 year": "1y" }[label]}`));
			await expect(page.getByRole("region", { name: `Streams · ${title}` })).toBeVisible();
			await settled(page);
			counts[label] = Number((await tile(page, "Streams").textContent())!.replace(/\D/g, ""));
			// The table view lists one row per bucket.
			await page.getByRole("region", { name: /^Streams · / }).getByRole("button", { name: "Table" }).click();
			const n = await page.getByRole("region", { name: /^Streams · / }).locator("tbody tr").count();
			expect(n, label).toBeGreaterThanOrEqual(rows[0]);
			expect(n, label).toBeLessThanOrEqual(rows[1]);
			await page.getByRole("region", { name: /^Streams · / }).getByRole("button", { name: "Table", pressed: true }).click();
		}
		// Longer windows never hold fewer streams.
		expect(counts["24 hours"]).toBeLessThanOrEqual(counts["1 week"]);
		expect(counts["1 week"]).toBeLessThanOrEqual(counts["1 month"]);
		expect(counts["1 month"]).toBeLessThanOrEqual(counts["6 months"]);
		expect(counts["6 months"]).toBeLessThanOrEqual(counts["1 year"]);
		expect(counts["1 year"]).toBeGreaterThan(100);
		expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
		expect(errors).toEqual([]);
	});

	test("a custom date range, the play log and CSV export", async ({ page }) => {
		await page.goto("/streams?range=custom&from=2020-01-01&to=2020-01-01");
		// Long before the demo's history: an empty period, explained.
		await expect(page.getByRole("heading", { name: "No streams in this period" })).toBeVisible();

		const today = new Date();
		const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
		const from = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 20);
		await page.getByLabel("From").fill(iso(from));
		await page.getByLabel("to", { exact: true }).fill(iso(today));
		await expect(page).toHaveURL(new RegExp(`from=${iso(from)}&to=${iso(today)}`));
		// Wait for the page to show the new range itself (the address changes first).
		const title = await page.evaluate(
			([a, b]) => `Streams · ${new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(a))} – ${new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(new Date(b))}`,
			[from.getTime(), today.getTime()],
		);
		await expect(page.getByRole("region", { name: title })).toBeVisible();
		await settled(page);
		const total = Number((await page.getByText(/^[\d,]+ plays, newest first$/).textContent())!.replace(/\D/g, ""));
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
		await page.goto("/streams?range=custom&from=2025-12-05&to=2025-12-24");
		const from = page.getByLabel("From");
		const to = page.getByLabel("to", { exact: true });
		// Month, day, year, as the field asks for them here: each date typed passes through others.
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
		await page.goto("/streams?range=nonsense&from=2025-02-30&to=x");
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
		await expect(tile(page, "Streams")).toHaveText("50");
		await expect(page.getByText(/New plays saved/)).toBeVisible();
		expect(log.requests.some((r) => r.path.startsWith("/me/player/recently-played"))).toBe(true);

		await page.reload();
		await expect(tile(page, "Streams")).toHaveText("50");
		await page.getByRole("button", { name: "Save new plays now" }).click();
		await expect(page.getByText("You're up to date")).toBeVisible();
		await expect(tile(page, "Streams")).toHaveText("50");

		const recent = page.getByRole("region", { name: "Every play" }).getByRole("listitem").first();
		await expect(recent).toContainText("Track 1");
		expect(errors).toEqual([]);
	});

	test("a new account with nothing played explains how history fills up", async ({ page }) => {
		await mockSpotify(page, { empty: true });
		await page.goto("/streams");
		await expect(page.getByRole("heading", { name: "No listening history yet" })).toBeVisible();
		// A link (it goes to the Import page), not a button inside a link.
		await page.getByRole("link", { name: "Import your Spotify history" }).click();
		await expect(page).toHaveURL(/\/import$/);
	});
});
