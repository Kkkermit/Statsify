import { readdirSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import {
	chunkOf,
	coloursApplied,
	enterDemo,
	EVERY_WIDGET,
	lastWidget,
	playerBar,
	ROUTES,
	seedColours,
	seedDemo,
	seedLayout,
	seedStorage,
	settled,
	setVisible,
	visit,
	widget,
	type Widget,
} from "./helpers";
import { mockSpotify } from "./mock-spotify";

/** The performance budget in AGENTS.md: memory, start-up code, and rest while idle or hidden. */

/** The id of the demo's Focus Flow, read on a page of its own. */
async function demoPlaylistId(browser: Browser): Promise<string> {
	const context = await browser.newContext();
	const page = await context.newPage();
	await enterDemo(page, "/library");
	const href = await page.getByRole("link", { name: "Focus Flow", exact: true }).first().getAttribute("href");
	await context.close();
	return href!.replace("/playlist/", "");
}

/** The layout holding every widget there is, as saved. */
async function everyWidget(browser: Browser) {
	const playlist: Widget = {
		...widget("playlist"),
		options: { playlistId: await demoPlaylistId(browser), playlistName: "Focus Flow" },
	};
	return { overview: [...EVERY_WIDGET, playlist] };
}

/** "Check once a day" on, for an account that has opened New releases before: the check runs in the background. */
const CHECK_DAILY = { releases: { days: 30, kinds: "all", background: true } };
const LAST_LOOK = Date.UTC(2026, 0, 1);

/** The chunks the page fetches from now on. */
function chunksFetched(page: Page): string[] {
	const fetched: string[] = [];
	page.on("request", (request) => {
		const chunk = chunkOf(request.url());
		if (chunk) fetched.push(chunk);
	});
	return fetched;
}

/** Code is fetched ahead for the pages likely to open next, but not for someone saving data. */
const saveData = (page: Page) =>
	page.addInitScript(() => Object.defineProperty(navigator, "connection", { value: { saveData: true } }));

interface Script {
	chunk: string | undefined;
	kb: number;
}

/** Open the Overview's address, and list the JavaScript that takes, with its gzipped size. */
async function openCounting(page: Page, heading: Locator): Promise<Script[]> {
	await saveData(page);
	const scripts: Promise<Script>[] = [];
	page.on("response", (response) => {
		if (!response.url().endsWith(".js")) return;
		scripts.push(
			response.body().then((body) => ({ chunk: chunkOf(response.url()), kb: gzipSync(body).length / 1024 })),
		);
	});
	await enterDemo(page);
	await expect(heading).toBeVisible();
	await page.waitForLoadState("networkidle");
	await settled(page);
	return Promise.all(scripts);
}

/** Go to a page inside the app, as a link does. */
const follow = (page: Page, path: string) =>
	page.evaluate((to) => {
		history.pushState(null, "", to);
		dispatchEvent(new PopStateEvent("popstate"));
	}, path);

/**
 * Chunks start-up must not fetch: customise mode, the extra widgets, New releases' page and scan, what
 * View options needs and the full-screen player's lyrics.
 */
const LATER = [
	"customiseMode",
	"extraWidgets",
	"Releases",
	"useReleases",
	"releases",
	"keptArtists",
	"pageOptions",
	"LyricsPanel",
];

test("the chunks these tests look out for are in the build", () => {
	const built = readdirSync("dist/assets").map((file) => chunkOf(`/assets/${file}`));
	expect(built).toEqual(expect.arrayContaining([...LATER, "tint", "Overview", "EntitySheet"]));
});

test("stays light on memory after browsing every page, the Overview with every widget", async ({ page, browser }) => {
	await seedLayout(page, await everyWidget(browser));
	await enterDemo(page);
	await expect(lastWidget(page)).toBeVisible();
	await settled(page);
	// Without reloads, so that whatever a page leaves behind adds up.
	for (const [path, heading] of [...ROUTES, ROUTES[0]]) {
		await follow(page, path);
		await expect(page.getByRole("heading", { level: 1, name: heading })).toBeAttached();
		await settled(page);
	}
	await expect(lastWidget(page)).toBeVisible();
	const cdp = await page.context().newCDPSession(page);
	await cdp.send("HeapProfiler.collectGarbage");
	const heapMb = (await cdp.send("Runtime.getHeapUsage")).usedSize / 1_048_576;
	console.log(`JS heap after full tour: ${heapMb.toFixed(1)} MB`);
	// It takes about 10 MB; three times that is a leak.
	expect(heapMb).toBeLessThan(30);
});

test("rests while hidden, even with music playing, album colours, the daily releases check and every widget", async ({
	page,
	browser,
}) => {
	await seedLayout(page, { ...CHECK_DAILY, ...(await everyWidget(browser)) });
	await seedStorage(page, { "ss.releases-seen": { demo: LAST_LOOK } });
	await seedColours(page, { accentFrom: "album", tint: "album" });
	const fetched = chunksFetched(page);
	await page.clock.install();
	await enterDemo(page);
	await expect(lastWidget(page)).toBeVisible();
	const player = playerBar(page);
	await player.getByRole("button", { name: "Play", exact: true }).click();
	await expect(player.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
	await coloursApplied(page);
	await player.getByRole("slider", { name: "Seek" }).evaluate((seek) => {
		const counts = { ticks: 0, html: [] as string[] };
		(window as unknown as { counts: typeof counts }).counts = counts;
		new MutationObserver((records) => (counts.ticks += records.length)).observe(seek, {
			attributeFilter: ["aria-valuetext"],
		});
		new MutationObserver((records) => counts.html.push(...records.map((r) => r.attributeName ?? ""))).observe(
			document.documentElement,
			{ attributes: true },
		);
	});
	await setVisible(page, false);
	for (let minute = 0; minute < 10; minute++) {
		await page.clock.runFor(60_000);
		await page.waitForTimeout(50);
	}
	// The daily releases check woke two minutes in, and waits for the window to show.
	expect(fetched).toContain("useReleases");
	const counts = await page.evaluate(() => (window as unknown as { counts: { ticks: number; html: string[] } }).counts);
	console.log(`Updates in ten hidden minutes: ${counts.ticks}`);
	// The position moves with each poll, every 30 s while hidden: about 20 times. Every second would be 600.
	expect(counts.ticks).toBeLessThan(40);
	expect(counts.html).toEqual([]);
});

test("asks Spotify for nothing but the player while hidden, with the daily releases check due and album colours", async ({
	page,
}) => {
	const log = await mockSpotify(page, { artistCount: 3, playlistSizes: [5], clocked: true });
	await seedLayout(page, CHECK_DAILY);
	await seedStorage(page, { "ss.releases-seen": { "user:me": LAST_LOOK } });
	await seedColours(page, { accentFrom: "album" });
	const fetched = chunksFetched(page);
	await page.clock.install();
	await visit(page);
	log.setPlaying(true);
	// The Overview asks for the playlists last, after reading the ones kept on this device.
	await expect.poll(() => log.requests.some((r) => r.path.startsWith("/me/playlists"))).toBe(true);
	await setVisible(page, false);
	const from = log.requests.length;
	for (let minute = 0; minute < 10; minute++) {
		await page.clock.runFor(60_000);
		await page.waitForTimeout(100);
	}
	expect(fetched).toContain("useReleases");
	const hidden = log.requests.slice(from).map((r) => r.path.replace(/\?.*/, ""));
	console.log(`Requests in ten hidden minutes: ${hidden.length}`);
	expect(log.artistAlbums).toEqual([]);
	// The player's poll every 30 s, and the history sync every 10 minutes.
	expect(hidden.filter((path) => !/^\/me\/player(\/|$)/.test(path))).toEqual([]);
	expect(hidden.length).toBeLessThanOrEqual(25);
	await setVisible(page, true);
	await page.clock.runFor(5_000);
	await expect.poll(() => log.artistAlbums.length, { timeout: 15_000 }).toBeGreaterThan(0);
});

test("stays idle with every widget on the Overview: next to no work in 30 quiet seconds", async ({ page, browser }) => {
	await seedLayout(page, await everyWidget(browser));
	// Without the waves, whose frames would drown the app's own work.
	await seedDemo(page, { albumBackground: "never", ambient: false });
	await page.goto("/");
	await expect(lastWidget(page)).toBeVisible();
	await page.waitForLoadState("networkidle");
	await settled(page);
	// Covers, the idle preload and entrance animations are over by then.
	await page.waitForTimeout(5_000);
	const cdp = await page.context().newCDPSession(page);
	await cdp.send("Performance.enable");
	const taskSeconds = async () =>
		(await cdp.send("Performance.getMetrics")).metrics.find((m) => m.name === "TaskDuration")!.value;
	const before = await taskSeconds();
	await page.waitForTimeout(30_000);
	const busy = (await taskSeconds()) - before;
	console.log(`Main-thread work in 30 idle seconds, every widget: ${(busy * 1000).toFixed(0)} ms`);
	// It takes about 0.05 s. A widget that redraws every second, or an animation that never stops, costs several
	// times 0.3 s.
	expect(busy).toBeLessThan(0.3);
});

const STARTUP: {
	name: string;
	seed?: (page: Page, browser: Browser) => Promise<void>;
	heading?: RegExp;
	later: string[];
}[] = [
	{ name: "the Overview", later: [...LATER, "tint"] },
	{
		name: "a playlist as the start page",
		seed: async (page, browser) =>
			seedLayout(page, {
				start: { kind: "playlist", id: await demoPlaylistId(browser), name: "Focus Flow", account: "demo" },
			}),
		heading: /^Focus Flow$/,
		// A playlist has View options, so their code comes with it.
		later: [...LATER.filter((chunk) => chunk !== "pageOptions"), "tint", "Overview"],
	},
	{
		name: "album colours",
		seed: (page) => seedColours(page, { accentFrom: "album" }),
		later: [...LATER, "tint"],
	},
	{
		name: "a background tint",
		seed: (page) => seedColours(page, { tint: "choice", tintColor: "#e64980", tintStrength: 3 }),
		later: LATER,
	},
	{
		name: "the daily releases check",
		seed: async (page) => {
			await seedLayout(page, CHECK_DAILY);
			await seedStorage(page, { "ss.releases-seen": { demo: LAST_LOOK } });
		},
		later: [...LATER, "tint"],
	},
];

const report = (scripts: Script[]) => scripts.map(({ chunk, kb }) => `${chunk}: ${kb.toFixed(1)} KB`).join("\n");
const totalKb = (scripts: Script[]) => scripts.reduce((sum, { kb }) => sum + kb, 0);

for (const { name, seed, heading = ROUTES[0][1], later } of STARTUP) {
	test(`starts with only the code its first page needs: ${name}`, async ({ page, browser }) => {
		await seed?.(page, browser);
		const scripts = await openCounting(page, page.getByRole("heading", { level: 1, name: heading }));
		console.log(`JavaScript to open ${name}: ${totalKb(scripts).toFixed(1)} KB gzip in ${scripts.length} files`);
		// The Overview takes about 230 KB in 25 files, the full-screen player's code included. Code that
		// only some pages or dialogs need belongs with them.
		expect(totalKb(scripts), report(scripts)).toBeLessThan(240);
		expect(scripts.length, report(scripts)).toBeLessThanOrEqual(30);
		expect(scripts.map(({ chunk }) => chunk).filter((chunk) => chunk && later.includes(chunk))).toEqual([]);
	});
}

test("an Overview with every widget opens without customise mode's code or New releases' page", async ({
	page,
	browser,
}) => {
	await seedLayout(page, await everyWidget(browser));
	const scripts = await openCounting(page, lastWidget(page));
	// People choose these widgets, so their size has no limit.
	console.log(`JavaScript to open every widget: ${totalKb(scripts).toFixed(1)} KB gzip in ${scripts.length} files`);
	const chunks = scripts.map(({ chunk }) => chunk);
	expect(chunks).toContain("extraWidgets");
	expect(chunks).not.toContain("customiseMode");
	expect(chunks).not.toContain("Releases");
});

test("brings the details sheet's code when one opens, not with the pages that list songs", async ({ page }) => {
	await saveData(page);
	const fetched = chunksFetched(page);
	await enterDemo(page, "/insights");
	await expect(page.getByRole("heading", { level: 1, name: "Insights" })).toBeVisible();
	await settled(page);
	await follow(page, "/streams");
	const song = page.getByRole("region", { name: "Your songs" }).locator("[data-row-button]").first();
	await expect(song).toBeVisible();
	await settled(page);
	expect(fetched).not.toContain("EntitySheet");

	await song.click();
	await expect(page.getByRole("dialog").getByRole("region", { name: "All-time stats" })).toBeVisible();
	expect(fetched).toContain("EntitySheet");
});

test("a page scrolls on a layer of its own, opaque only where nothing shows through it", async ({ page }) => {
	// Without the layer every scrolled frame is laid out in layers and painted again (a third of the work on a long
	// list, and dropped frames on a slow computer); without the canvas behind it, its text loses its sharpness on Windows.
	const scroller = () =>
		page.locator("#main").evaluate((main) => {
			const { willChange, backgroundColor } = getComputedStyle(main);
			return { willChange, opaque: /^rgb\(/.test(backgroundColor) };
		});
	await seedDemo(page);
	await visit(page, "/streams");
	await expect.poll(scroller).toEqual({ willChange: "scroll-position", opaque: true });
	await page.evaluate(() =>
		localStorage.setItem("ss.settings", JSON.stringify({ state: { transparency: true, transparencyLevel: 60 }, version: 2 })),
	);
	await visit(page, "/streams");
	await expect.poll(scroller).toEqual({ willChange: "scroll-position", opaque: false });
});
