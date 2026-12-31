import { expect, test, type Page } from "@playwright/test";
import { fakeDesktop } from "./fake-desktop";
import type { PlayRow } from "./fake-history";
import { enterDemo, jsonFile, openPage, seedLayout, settled, trackErrors, widget } from "./helpers";
import { mockSpotify } from "./mock-spotify";
import { json } from "./respond";

/** The figures the stats pages show for a small history, worked out by hand: rounding, units and plurals too. */

/** Friday 10 January 2025, noon in London (GMT, so UTC times below are London times). */
const NOW = Date.UTC(2025, 0, 10, 12);
const SKIPPED = 1;
const TO_THE_END = 32;

const play = (
	when: string,
	ms: number,
	name: string,
	artist: string,
	album: string,
	device: [string, string] | null = ["iOS", "GB"],
	flags = 0,
): PlayRow => [
	Date.parse(when),
	ms,
	name,
	artist,
	album,
	`spotify:track:${name.toLowerCase()}`,
	flags,
	device?.[0] ?? null,
	device?.[1] ?? null,
	null,
	null,
];

/*
 * Nine plays, seven of them streams (30 s or more), 16 min 10 s in all:
 *   Mon 6 Jan 2025  08:15 Morning  3:20          08:20 Morning  0:10 skipped    23:59 Late  2:00
 *   Tue 7 Jan       00:01 Late     2:00 (began on Monday: counted on Tuesday, when it ended)
 *   Thu 9 Jan       18:00 Morning  3:20 Android  18:05 Other    0:30 Android    18:06 Short 0:29.999 (Account data)
 *   Thu 5 Dec 2024  Old    1:00
 *   Tue 5 Sep 2023  Older  3:20
 * Older, both Lates and Morning's two long plays ran to the end.
 */
const HISTORY: PlayRow[] = [
	play("2023-09-05T10:00:00Z", 200_000, "Older", "E", "W", ["iOS", "GB"], TO_THE_END),
	play("2024-12-05T10:00:00Z", 60_000, "Old", "D", "Z"),
	play("2025-01-06T08:15:00Z", 200_000, "Morning", "A", "X", ["iOS", "GB"], TO_THE_END),
	play("2025-01-06T08:20:00Z", 10_000, "Morning", "A", "X", ["iOS", "GB"], SKIPPED),
	play("2025-01-06T23:59:00Z", 120_000, "Late", "B", "Y", ["iOS", "GB"], TO_THE_END),
	play("2025-01-07T00:01:00Z", 120_000, "Late", "B", "Y", ["iOS", "GB"], TO_THE_END),
	play("2025-01-09T18:00:00Z", 200_000, "Morning", "A", "X", ["Android", "ES"], TO_THE_END),
	play("2025-01-09T18:05:00Z", 30_000, "Other", "A", "X", ["Android", "ES"]),
	play("2025-01-09T18:06:00Z", 29_999, "Short", "C", "Unknown album", null),
];

test.use({ timezoneId: "Europe/London", locale: "en-US" });

async function open(page: Page, path: string, history = HISTORY) {
	await page.clock.setFixedTime(NOW);
	await fakeDesktop(page, { history: { me: history } });
	await mockSpotify(page, { empty: true });
	await page.goto(path);
	await settled(page);
}

/** Top charts' "All time", once the page is there to take the click. */
async function showAllTime(page: Page) {
	await expect(page.getByRole("heading", { level: 1, name: /^Your top/ })).toBeVisible();
	const radio = page.getByRole("radio", { name: /^All time/ });
	await expect(async () => {
		await radio.click();
		await expect(radio).toBeChecked({ timeout: 1_000 });
	}).toPass();
}

/** A chart card's table: shown with its Table button. */
async function table(page: Page, chart: string) {
	const frame = page.getByRole("region", { name: chart, exact: true });
	await frame.getByRole("button", { name: "Table" }).click();
	return frame.getByRole("table", { name: chart });
}

test("Streams adds up a period's plays, and says one minute, not one minutes", async ({ page }) => {
	const errors = trackErrors(page);
	await open(page, "/streams?range=custom&from=2025-01-06&to=2025-01-09");
	const totals = page.getByRole("region", { name: "Totals" });
	// Five streams over four days.
	await expect(totals).toHaveText(/Streams\s*5\s*1\.3 a day on average/);
	await expect(totals).toHaveText(/Listening time\s*12 min\s*12 minutes/);
	await expect(totals).toHaveText(/Different songs\s*4\s*1 skip in this period/);
	await expect(totals).toHaveText(/Different artists\s*3/);

	const days = await table(page, "Streams · Jan 6, 2025 – Jan 9, 2025");
	await expect(days.getByRole("row")).toHaveCount(5);
	for (const row of ["Mon, Jan 6 2 6 min", "Tue, Jan 7 1 2 min", "Wed, Jan 8 0 0 min", "Thu, Jan 9 2 4 min"]) {
		await expect(days.getByRole("row", { name: row, exact: true })).toBeVisible();
	}
	await expect(page.getByRole("region", { name: "Every play" })).toContainText("7 plays, short ones included, newest first");
	await expect(page.getByRole("region", { name: "Your songs" })).toContainText("4 songs played");

	await page.goto("/streams?range=custom&from=2024-12-05&to=2024-12-05");
	await expect(totals).toHaveText(/Listening time\s*1 min\s*1 minute(?!s)/);
	await expect(totals).toHaveText(/Streams\s*1\s*1 a day on average/);
	expect(errors).toEqual([]);
});

test("Streams steps back by a period so long that it would start before any date it can have", async ({ page }) => {
	await open(page, "/streams?range=custom&from=2012-01-01&to=2025-01-10", [play("2010-06-01T10:00:00Z", 200_000, "First", "F", "V"), ...HISTORY]);
	await page.getByRole("group", { name: "Custom date range" }).getByRole("button", { name: /^Previous/ }).click();
	await expect(page).toHaveURL(/from=2000-01-01&to=2011-12-31$/);
	await expect(page.getByRole("heading", { level: 2, name: "Jan 1, 2000 – Dec 31, 2011" })).toBeAttached();
	await expect(page.getByRole("region", { name: "Every play" })).toContainText("1 play, short ones included, newest first");
});

test("a day of 25 hours, as the clocks go back, is one day of Streams' average", async ({ page }) => {
	const day = Array.from({ length: 10 }, (_, i) => play(`2024-10-27T1${i}:00:00Z`, 200_000, "Morning", "A", "X"));
	await open(page, "/streams?range=custom&from=2024-10-27&to=2024-10-27", day);
	await expect(page.getByRole("region", { name: "Totals" })).toHaveText(/Streams\s*10\s*10 a day on average/);
});

test("every play says when: its time, under its day, and the year of days long past", async ({ page }) => {
	await open(page, "/streams?range=all");
	const plays = page.getByRole("region", { name: "Every play" });
	for (const [day, times] of [
		["Yesterday", ["6:06 PM", "6:05 PM", "6:00 PM"]],
		["Tuesday", ["12:01 AM"]],
		["Monday", ["11:59 PM", "8:20 AM", "8:15 AM"]],
		["Thu, Dec 5, 2024", ["10:00 AM"]],
		// An hour ahead of the export's UTC: summer time.
		["Tue, Sep 5, 2023", ["11:00 AM"]],
	] as const) {
		await expect(plays.getByRole("heading", { name: day })).toBeVisible();
		await expect(plays.getByRole("list", { name: day }).locator("time:visible")).toHaveText([...times]);
	}
});

test("a play a few minutes ahead of a slow clock is the latest play, not left out", async ({ page }) => {
	await open(page, "/streams?range=24h", [...HISTORY, play("2025-01-10T12:04:00Z", 200_000, "Ahead", "F", "V")]);
	const plays = page.getByRole("region", { name: "Every play" });
	await expect(plays.getByRole("listitem").first()).toContainText("Ahead");
	await expect(plays.getByRole("list", { name: "Today" }).locator("time:visible")).toHaveText("12:04 PM");
	await expect(page.getByRole("region", { name: "Totals" })).toHaveText(/Streams\s*3/);
});

test("Insights and Overview work out the same plays", async ({ page }) => {
	const errors = trackErrors(page);
	await open(page, "/insights");
	const summary = page.getByRole("region", { name: "Summary" });
	await expect(summary).toHaveText(/Listening time\s*16 min\s*16 minutes · 0 hours/);
	await expect(summary).toHaveText(/Streams\s*7\s*Plays of 30 s or more, out of 9/);
	await expect(summary).toHaveText(/Days listened\s*5/);
	await expect(summary).toHaveText(/Different songs\s*6/);
	await expect(summary).toHaveText(/Longest streak\s*2 days\s*From Jan 6, 2025/);
	// Eight plays say whether they were skipped (the Account data one doesn't); one was.
	await expect(summary).toHaveText(/Skip rate\s*13%/);
	// Of those eight, five ran to the end: Old and Other were stopped partway, which isn't a skip.
	await expect(page.getByRole("img", { name: "How plays ended: Played to the end 62%, Stopped partway 25%, Skipped 13%" })).toBeVisible();

	// The unit the page has (12 min, not "0.2 h"), over even steps.
	await expect(page.getByRole("img", { name: /^Listening time over time/ })).toHaveAccessibleName(
		/17 points\. Peak 12 min in January 2025\. Latest 12 min\./,
	);
	const overTime = page.getByRole("region", { name: "Listening over time" });
	for (const step of ["0.25 h", "0.5 h", "0.75 h", "1 h"])
		await expect(overTime.getByText(step, { exact: true })).toBeVisible();

	const calendar = await table(page, "Listening calendar");
	await expect(calendar.getByRole("row", { name: "Mon, Jan 6, 2025 6 2", exact: true })).toBeVisible();
	const devices = await table(page, "Devices");
	await expect(devices.getByRole("row", { name: "iOS 12 5", exact: true })).toBeVisible();
	await expect(devices.getByRole("row", { name: "Android 4 2", exact: true })).toBeVisible();

	const records = page.getByRole("region", { name: "Records" });
	await expect(records).toContainText("Longest session4 min2 streams on Jan 9, 2025");
	await expect(records).toContainText("Biggest day6 minMonday, January 6, 2025");

	const discovery = await table(page, "New artists per month");
	await expect(discovery.getByRole("row")).toHaveCount(1 + 17);
	await expect(discovery.getByRole("row", { name: "Oct 2023 0 0", exact: true })).toBeVisible();
	await expect(discovery.getByRole("row", { name: "Jan 2025 3 4", exact: true })).toBeVisible();

	// Short was never streamed (29.999 s).
	const once = page.getByRole("region", { name: "Played just once" });
	await expect(once).toContainText("2 artists heard just once");
	await expect(once.getByRole("listitem")).toHaveText([/^Other/, /^Old/, /^Older/]);
	await expect(
		page.getByRole("region", { name: "Top tracks", exact: true }).getByRole("listitem").filter({ hasText: "Short" }),
	).toContainText("< 1 min");
	await expect(
		page.getByRole("region", { name: "Listening per year" }).getByText("1 stream", { exact: true }),
	).toHaveCount(2);

	await openPage(page, "Overview");
	const stats = page.getByRole("region", { name: "Key stats" });
	await expect(stats).toHaveText(/Listening time · 30 days\s*12 min\s*▲ up 1083% vs previous 30 days/);
	await expect(stats).toHaveText(/Streams · 30 days\s*5\s*▲ up 400% vs previous 30 days/);
	// Spotify's own ranking, further down, can name another artist: each says whose it is.
	await expect(stats).toHaveText(/Top artist · 30 days\s*A\s*7 min in your history/);
	await expect(stats).toHaveText(/Current streak\s*1 day\s*Longest: 2 days/);
	expect(errors).toEqual([]);
});

test("a top artist's stats begin with the period they are top of", async ({ page }) => {
	await seedLayout(page, { overview: [widget("key-stats"), widget("this-week")] });
	await open(page, "/", [play("2024-06-01T10:00:00Z", 600_000, "Morning", "A", "X"), ...HISTORY]);
	const stats = page.getByRole("dialog");
	for (const [section, period] of [["Key stats", "Last 30 days"], ["This week", "This week"]]) {
		await page.getByRole("region", { name: section, exact: true }).getByRole("button", { name: "A: your stats" }).click();
		await expect(stats).toContainText(`${period}: 3 streams · 7 min`);
		await expect(stats).toContainText("17 minutes");
		await page.keyboard.press("Escape");
	}
});

test("the last 30 days aren't compared with themselves when a clock weeks behind puts plays ahead of it", async ({ page }) => {
	await open(page, "/", [play("2024-12-20T10:00:00Z", 60_000, "Before", "E", "W"), play("2025-02-20T10:00:00Z", 60_000, "Ahead", "F", "V")]);
	const stats = page.getByRole("region", { name: "Key stats" });
	await expect(stats).toHaveText(/Streams · 30 days\s*2/);
	await expect(stats).not.toContainText("vs previous 30 days");
});

test("the last 30 days are the same whole days on the Overview, Insights and Streams", async ({ page }) => {
	// From Thursday 12 December. The 30 days before them end at noon, as today does so far.
	await open(page, "/", [
		play("2024-12-10T09:00:00Z", 60_000, "Before", "E", "W"),
		play("2024-12-11T18:00:00Z", 600_000, "Afternoon", "E", "W"),
		play("2024-12-12T00:01:00Z", 120_000, "First", "F", "V"),
		play("2025-01-10T09:00:00Z", 240_000, "Today", "F", "V"),
	]);
	const stats = page.getByRole("region", { name: "Key stats" });
	await expect(stats).toHaveText(/Listening time · 30 days\s*6 min\s*▲ up 500% vs previous 30 days/);
	await expect(stats).toHaveText(/Streams · 30 days\s*2\s*▲ up 100% vs previous 30 days/);

	await page.goto("/insights?period=30d");
	await settled(page);
	await expect(page.getByRole("region", { name: "Summary" })).toHaveText(/Listening time\s*6 min/);
	await expect(page.getByRole("region", { name: "Listening calendar" }).first()).toContainText("2 of 30 days with listening");
	await page.locator("[data-day][data-tip^='Thu, Dec 12, 2024']").click();
	await expect(page).toHaveURL(/from=2024-12-12&to=2024-12-12$/);
	await expect(page.getByRole("region", { name: "Totals" })).toHaveText(/Streams\s*1\s*1 a day on average/);
});

test("All time and a song's details add up the whole history", async ({ page }) => {
	await open(page, "/top/tracks");
	await showAllTime(page);
	const summary = page.getByRole("region", { name: "All-time summary" });
	await expect(summary).toHaveText(/Streams\s*7\s*Plays of 30 s or more, out of 9/);
	await expect(summary).toHaveText(/Listening time\s*16 min\s*16 minutes/);
	await expect(summary).toHaveText(/Different songs\s*6\s*5 artists · 4 albums/);
	await expect(summary).toHaveText(/First listened\s*Sep 5, 2023/);
	await expect(summary).toHaveText(/Last listened\s*Jan 9, 2025\s*18 hours ago/);

	await page.getByRole("button", { name: /^Old, D:/ }).click();
	const sheet = page.getByRole("dialog", { name: "Old" });
	await expect(sheet.getByRole("region", { name: "All-time stats" })).toHaveText(
		/Listening time\s*1 min\s*1 minute(?!s)/,
	);
	await sheet.getByRole("button", { name: "Close" }).click();

	await page.getByRole("link", { name: /Genres/ }).click();
	const years = page.getByRole("region", { name: "Listening per year" });
	await expect(years).toContainText("Listening time each year since your first listen");
	const rows = await table(page, "Listening per year");
	await expect(rows.getByRole("row", { name: "2024 0 1", exact: true })).toBeVisible();
});

test("a history of podcasts only is shown on Insights, and the song pages say so", async ({ page }) => {
	await page.clock.setFixedTime(NOW);
	const desktop = await fakeDesktop(page);
	const minute = (iso: string) => Date.parse(iso) / 60_000;
	desktop.history.set("me", [], {
		sources: [{ kind: "extended", label: "Extended streaming history", plays: 3, importedAt: NOW }],
		extras: {
			podcasts: {
				shows: [{ n: "The Show", k: "podcast" }],
				plays: [
					[minute("2024-12-02T08:00:00Z"), 1_800_000, 0],
					[minute("2025-01-06T08:00:00Z"), 1_200_000, 0],
				],
			},
		},
	});
	await mockSpotify(page, { empty: true });
	await page.goto("/streams");
	await expect(page.getByText("No songs in your history yet")).toBeVisible();
	await expect(page.getByRole("link", { name: "Import your Spotify history" })).toHaveCount(0);
	await page.getByRole("link", { name: "See your podcasts and audiobooks" }).click();
	const podcasts = page.getByRole("region", { name: "Podcasts & audiobooks" });
	await expect(podcasts).toContainText("50 min");
	await expect(podcasts).toContainText("Podcast · 2 episodes");
	await openPage(page, "Top charts");
	await showAllTime(page);
	await expect(page.getByText("No songs in your history yet")).toBeVisible();
});

test("importing one play and one episode says one play and one show", async ({ page }) => {
	await mockSpotify(page, { empty: true });
	await page.goto("/import");
	const record = {
		ts: "2024-03-01T12:00:00Z",
		ms_played: 180_000,
		platform: "Windows 10",
		conn_country: "GB",
		reason_end: "trackdone",
		skipped: null,
		shuffle: false,
		offline: false,
	};
	const file = [
		{
			...record,
			master_metadata_track_name: "Only Song",
			master_metadata_album_artist_name: "Solo",
			master_metadata_album_album_name: "LP",
			spotify_track_uri: "spotify:track:only",
		},
		{
			...record,
			ts: "2024-03-01T13:00:00Z",
			episode_name: "Episode 1",
			episode_show_name: "The Show",
			spotify_episode_uri: "spotify:episode:one",
		},
	];
	await page.locator('input[type="file"]').setInputFiles(jsonFile("Streaming_History_Audio_2024.json", file));
	await expect(page.getByText("Imported 1 play", { exact: true })).toBeVisible();
	await expect(page.getByText("1 play in your history", { exact: true })).toBeVisible();
	await expect(page.getByText("1 show or book.", { exact: true })).toBeVisible();
	await expect(page.getByText("That includes 1 stream: plays of 30 seconds or more.")).toBeVisible();
});

test("Overview left open over midnight moves on to the new day", async ({ page }) => {
	await page.clock.install({ time: new Date("2025-12-31T23:58:00Z") });
	await enterDemo(page, "/");
	const heading = page.getByRole("heading", { level: 1 });
	await expect(page.getByText("Wednesday, December 31", { exact: true })).toBeVisible();
	await expect(heading).toHaveText(/^Good evening/);
	await page.clock.runFor(3 * 60_000);
	await expect(page.getByText("Thursday, January 1", { exact: true })).toBeVisible();
	await expect(heading).toHaveText(/^Up late/);
});

test.describe("the demo", () => {
	test("Streams, All time and Insights count the same streams, under one name and icon", async ({ page }) => {
		const icon = (region: string, figure: string) =>
			page.getByRole("region", { name: region }).getByText(figure, { exact: true }).locator("..").locator("svg").last().innerHTML();
		await enterDemo(page, "/streams?range=all");
		await settled(page);
		const [streamsIcon, timeIcon] = [await icon("Totals", "Streams"), await icon("Totals", "Listening time")];
		const totals = await page.getByRole("region", { name: "Totals" }).innerText();
		const streams = Number(/^Streams\s+([\d,]+)$/m.exec(totals)?.[1].replace(/,/g, ""));
		expect(streams).toBeGreaterThan(1_000);

		await openPage(page, "Top charts");
		await showAllTime(page);
		await expect(page.getByRole("region", { name: "All-time summary" })).toHaveText(
			new RegExp(`Streams\\s*${streams.toLocaleString("en-US")}`),
		);
		expect(await icon("All-time summary", "Streams")).toBe(streamsIcon);
		expect(await icon("All-time summary", "Listening time")).toBe(timeIcon);
		const [daysIcon, streakIcon] = [await icon("All-time summary", "Days listened"), await icon("All-time summary", "Longest streak")];

		await openPage(page, "Insights");
		await settled(page);
		expect(await icon("Summary", "Streams")).toBe(streamsIcon);
		expect(await icon("Summary", "Listening time")).toBe(timeIcon);
		expect(await icon("Summary", "Days listened")).toBe(daysIcon);
		expect(await icon("Summary", "Longest streak")).toBe(streakIcon);
		const years = await table(page, "Listening per year");
		const perYear = await years
			.getByRole("row")
			.evaluateAll((rows) => rows.slice(1).map((r) => Number(r.lastElementChild?.textContent)));
		expect(perYear.reduce((a, b) => a + b, 0)).toBe(streams);
		// Three years of discoveries.
		const discovery = page.getByRole("region", { name: "New artists per month", exact: true });
		await expect(discovery).toContainText("The last 24 months of the period");
		await expect((await table(page, "New artists per month")).getByRole("row")).toHaveCount(1 + 24);
	});

	test("Import counts the albums All time does, two artists' albums of one name as two", async ({ page }) => {
		await enterDemo(page, "/top/albums");
		await showAllTime(page);
		const albums = page.getByRole("region", { name: "Your albums" });
		await expect(albums).toContainText(/\d albums played/);
		const count = /([\d,]+) albums played/.exec(await albums.innerText())?.[1];
		await expect(page.getByRole("region", { name: "All-time summary" })).toContainText(`· ${count} albums`);

		await openPage(page, "Import history");
		await expect(page.getByRole("heading", { name: "Your saved history" })).toBeVisible();
		await expect(page.getByText("Albums", { exact: true }).locator("..")).toHaveText(`Albums${count}`);
	});

	test("an artist's page ranks your most played by streams, and labels months with their year", async ({ page }) => {
		await enterDemo(page, "/top/artists");
		await page.getByRole("main").getByRole("link", { name: "The Static Atlas" }).first().click();
		const you = page.getByRole("region", { name: "You and The Static Atlas" });
		const most = you.getByRole("list", { name: "Your most played songs" }).getByRole("listitem");
		await expect(most.first()).toContainText(/\d streams?$/);
		const streams = (await most.allInnerTexts()).map((t) => Number(/([\d,]+) streams?$/.exec(t)?.[1].replace(/,/g, "")));
		expect(streams.length).toBeGreaterThan(1);
		expect(streams).toEqual([...streams].sort((a, b) => b - a));
		// "Nov 23" would read as a day.
		const chart = you.getByRole("region", { name: "Listening over time" });
		await expect(chart.getByText(/^[A-Z][a-z]{2} ’\d\d$/).first()).toBeVisible();
		await expect(chart.getByText(/^[A-Z][a-z]{2} \d\d$/)).toHaveCount(0);
	});

	test("Recently played lists the history's latest streams", async ({ page }) => {
		await enterDemo(page, "/recent");
		const latest = page
			.getByRole("table", { name: /^Played / })
			.first()
			.getByRole("row")
			.first();
		await expect(latest).toBeVisible();
		const shown = await latest.innerText();
		await page.getByRole("radio", { name: /^Saved log/ }).click();
		const log = page.getByRole("table", { name: "Most recent 300 plays in your saved log" });
		await expect(log).toBeVisible();
		await expect(log.getByRole("cell", { name: /^\d+:\d\d skipped$/ }).first()).toBeVisible();
		// Spotify lists no plays under 30 s.
		const saved = await log
			.getByRole("row")
			.evaluateAll((rows) =>
				rows
					.slice(1)
					.map((r) => Array.from(r.querySelectorAll("td"), (td) => td.innerText))
					.map(([track, when, listened]) => {
						const [, m, s] = /(\d+):(\d\d)/.exec(listened) ?? [];
						return { name: track.split("\n")[0], time: when.split(", ").at(-1), seconds: Number(m) * 60 + Number(s) };
					})
					.find((p) => p.seconds >= 30),
			);
		expect(saved).toBeTruthy();
		expect(shown).toContain(saved!.name);
		expect(shown).toContain(saved!.time);
	});
});

const API = "https://api.spotify.com/v1";

/** A song as Spotify's API sends it. */
const rawTrack = (id: string, name: string, duration: number, year: number) => ({
	id,
	type: "track",
	name,
	uri: `spotify:track:${id}`,
	duration_ms: duration,
	explicit: false,
	is_local: false,
	artists: [{ id: "solo", name: "Solo", uri: "spotify:artist:solo" }],
	album: {
		id: `${id}-album`,
		type: "album",
		album_type: "album",
		name: `${name} LP`,
		uri: `spotify:album:${id}-album`,
		release_date: `${year}-03-01`,
		images: [],
		artists: [{ id: "solo", name: "Solo", uri: "spotify:artist:solo" }],
	},
	external_urls: { spotify: `https://open.spotify.com/track/${id}` },
});

test("Recently played keeps Spotify's order and times, and says one play", async ({ page }) => {
	await page.clock.setFixedTime(NOW);
	await mockSpotify(page);
	const items = [
		// Two minutes ahead, as this device's clock may be slow.
		{ track: rawTrack("t1", "First", 200_000, 2001), played_at: new Date(NOW + 2 * 60_000).toISOString() },
		{ track: rawTrack("t2", "Second", 180_000, 2001), played_at: new Date(NOW - 60 * 60_000).toISOString() },
		{ track: rawTrack("t3", "Third", 240_000, 1999), played_at: "2025-01-09T23:30:00.000Z" },
	];
	await page.route(`${API}/me/player/recently-played**`, (route) => json(route, { items, next: null }));
	await page.route(`${API}/me/top/tracks**`, (route) =>
		json(route, { items: [items[0].track], next: null, total: 1 }),
	);
	await page.goto("/recent");
	await expect(page.getByRole("main")).toContainText("Listening time10 min3 plays");
	const today = page.getByRole("region", { name: "Today" });
	await expect(today.getByRole("heading")).toHaveText(/Today\s*2 plays · 6 min/);
	await expect(today.getByRole("row")).toHaveText([/First.*12:02 PM/, /Second.*11:00 AM/]);
	const yesterday = page.getByRole("region", { name: "Yesterday" });
	await expect(yesterday.getByRole("heading")).toHaveText(/Yesterday\s*1 play · 4 min/);
	await expect(yesterday.getByRole("row")).toHaveText([/Third.*11:30 PM/]);

	await openPage(page, "Overview");
	await expect(page.getByRole("table", { name: "Recently played" }).getByRole("row").first()).toContainText("now");

	await openPage(page, "Top charts");
	await expect(page.getByText("1 song · 1 artist · 3:20 total")).toBeVisible();
	await page.getByRole("link", { name: /Genres/ }).click();
	await expect(
		page.getByRole("img", { name: /^Top tracks by release decade\. Highest: 2000s with 1 song\./ }),
	).toBeVisible();
	await expect(page.getByRole("meter", { name: "Artist variety" })).toHaveAttribute(
		"aria-valuetext",
		"1 artist in 1 song",
	);
});

test("Recently played left open shows new plays as they are saved, and Today turns to Yesterday", async ({ page }) => {
	const evening = Date.UTC(2025, 0, 9, 22);
	await page.clock.install({ time: evening });
	await mockSpotify(page, { empty: true });
	const play = (id: string, name: string, at: number) => ({
		track: rawTrack(id, name, 200_000, 2001),
		played_at: new Date(at).toISOString(),
	});
	let items = [play("t1", "First", evening - 5 * 60_000)];
	await page.route(`${API}/me/player/recently-played**`, (route) => json(route, { items, next: null }));
	await page.goto("/recent");
	const songs = (day: string) => page.getByRole("region", { name: day }).getByRole("row");
	await expect(songs("Today")).toHaveText([/First.*9:55 PM/]);
	// Saved at start-up.
	await expect(page.getByRole("radio", { name: "Saved log (1)" })).toBeVisible();

	// Plays are saved every ten minutes.
	items = [play("t2", "Second", evening + 4 * 60_000), ...items];
	await page.clock.fastForward("10:30");
	await expect(page.getByRole("radio", { name: "Saved log (2)" })).toBeVisible();
	await expect(songs("Today")).toHaveText([/Second.*10:04 PM/, /First.*9:55 PM/]);

	await page.clock.fastForward("02:00:00");
	await expect(songs("Yesterday")).toHaveCount(2);
	await expect(page.getByRole("region", { name: "Today" })).toHaveCount(0);
	await page.getByRole("radio", { name: "Saved log (2)" }).click();
	await expect(page.getByRole("cell", { name: "Yesterday, 10:04 PM" })).toBeVisible();
});
