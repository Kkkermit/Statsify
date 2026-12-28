import { expect, test, type Page } from "@playwright/test";
import {
	argsOf,
	fakeDesktop,
	finishSignIn,
	lostLatestWrites,
	lostNewTokens,
	openedUrls,
	restartAfter,
	savedAll,
	savedHas,
	type FakeDesktop,
} from "./fake-desktop";
import {
	newFolder,
	noSeriousA11y,
	openPage,
	overviewHeading,
	setVisible,
	signOut,
	storedJson,
	trackErrors,
} from "./helpers";
import { CLIENT_ID, mockSpotify } from "./mock-spotify";
import { json, webApiError } from "./respond";

/**
 * The desktop app with a saved copy (app/lib/keptState.ts), a network or a sign-in that is slow, fails or
 * never answers, and races between them. Nobody is signed out wrongly, nothing is reset or lost, and the app
 * stays usable.
 */

const LANDING = { level: 1, name: /by the numbers/i } as const;
const SPOTIFY = /^https:\/\/(api|accounts)\.spotify\.com\//;
const DISK_FULL = "Couldn't save the settings: There is not enough space on the disk. (os error 112)";

const theme = (value: string | null | undefined) =>
	value ? (JSON.parse(value) as { state?: { theme?: string } }).state?.theme : undefined;

/** How many times the page has sent `cmd` to the shell since it last loaded. */
async function sent(desktop: FakeDesktop, cmd: string): Promise<number> {
	return (await argsOf(desktop, cmd)).length;
}

/** Record whether the landing page is ever shown, from the next page load on. */
async function watchLanding(page: Page) {
	await page.addInitScript(() => {
		const w = window as unknown as { __sawLanding?: boolean };
		new MutationObserver(() => {
			if (document.querySelector("h1")?.textContent?.includes("by the numbers")) w.__sawLanding = true;
		}).observe(document, { childList: true, subtree: true, characterData: true });
	});
}

const sawLanding = (page: Page) =>
	page.evaluate(() => Boolean((window as unknown as { __sawLanding?: boolean }).__sawLanding));

async function expectSignedIn(page: Page) {
	await expect(overviewHeading(page)).toBeVisible();
	await expect(page.getByText(/session expired/i)).toHaveCount(0);
}

const local = (page: Page, key: string) => page.evaluate((k) => localStorage.getItem(k), key);

/** Choose a theme on the Settings page. */
const chooseTheme = (page: Page, name: string) =>
	page.getByRole("radio", { name: new RegExp(`^${name}`) }).click();

const firstPlaylist = (page: Page) => page.getByRole("link", { name: /Playlist 1/ }).first();

/** For `restartAfter`: the change of theme lost. */
const lostTheme = lostLatestWrites(() => {
	const settings = JSON.parse(localStorage.getItem("ss.settings") ?? "{}");
	localStorage.setItem(
		"ss.settings",
		JSON.stringify({ ...settings, state: { ...settings.state, theme: "midnight" } }),
	);
});

/** The WebView reports no network from the start, until `setOnline`. The app itself loads from its bundle. */
async function startOffline(page: Page) {
	await page.addInitScript(() => {
		const w = window as unknown as { __online?: boolean };
		w.__online = false;
		Object.defineProperty(Navigator.prototype, "onLine", { get: () => w.__online !== false, configurable: true });
	});
}

async function setOnline(page: Page, online: boolean) {
	await page.evaluate((on) => {
		(window as unknown as { __online?: boolean }).__online = on;
		window.dispatchEvent(new Event(on ? "online" : "offline"));
	}, online);
}

/** A first start that has saved everything to the copy, Spotify having said who is signed in. */
async function firstStart(page: Page, desktop: FakeDesktop, path = "/") {
	await page.goto(path);
	await savedHas(desktop, "ss.auth", (v) => Boolean(v?.includes('"account":"me"')));
	await savedAll(page, desktop);
}

async function expectClean(desktop: FakeDesktop, errors: string[]) {
	expect(await desktop.unknown()).toEqual([]);
	expect(errors).toEqual([]);
}

test.describe("a saved-state copy that is slow, fails or never answers", () => {
	test("slow by a second: an emptied WebView starts with everything, without the landing first", async ({ page }) => {
		const errors = trackErrors(page);
		const desktop = await fakeDesktop(page);
		await mockSpotify(page, { settings: { theme: "oled" } });
		await firstStart(page, desktop);
		await desktop.setFault("state_load", { delayMs: 1_000 });
		await watchLanding(page);

		await restartAfter(page, () => localStorage.clear());

		await expectSignedIn(page);
		await expect(page.locator("html")).toHaveAttribute("data-theme", "oled");
		expect(await sawLanding(page)).toBe(false);
		await expectClean(desktop, errors);
	});

	test("slow past the start-up wait: an emptied WebView's landing turns signed in, with nothing saved before", async ({
		page,
	}) => {
		const errors = trackErrors(page);
		const desktop = await fakeDesktop(page);
		await mockSpotify(page, { settings: { theme: "oled", lyricsOffsetMs: 300 } });
		await firstStart(page, desktop);
		const copy = new Map(desktop.savedState);
		await desktop.setFault("state_load", { delayMs: 5_000 });

		await restartAfter(page, () => localStorage.clear());

		await expect(page.getByRole("heading", LANDING)).toBeVisible();
		expect(await sent(desktop, "state_save")).toBe(0);
		expect(desktop.savedState.get("ss.settings")).toBe(copy.get("ss.settings"));
		expect(desktop.savedState.get("ss.auth")).toBe(copy.get("ss.auth"));
		// The copy answers.
		await expectSignedIn(page);
		await expect(page.locator("html")).toHaveAttribute("data-theme", "oled");
		await expect.poll(async () => (await argsOf(desktop, "history_load")).at(-1)).toEqual({ owner: "me" });
		// Focus isn't left on the landing page that went away.
		await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
		expect(await page.evaluate(() => document.activeElement?.isConnected ?? true)).toBe(true);
		await noSeriousA11y(page, "signed in by a late restore");
		expect(JSON.parse(desktop.savedState.get("ss.settings") ?? "{}").state).toMatchObject({
			clientId: CLIENT_ID,
			theme: "oled",
			lyricsOffsetMs: 300,
		});
		expect(desktop.savedState.get("ss.auth")).toBe(copy.get("ss.auth"));
		await expectClean(desktop, errors);
	});

	test("slow past the start-up wait, with a refresh token the WebView never saved: no sign-out", async ({ page }) => {
		const errors = trackErrors(page);
		const desktop = await fakeDesktop(page);
		const log = await mockSpotify(page, { expired: true, refresh: "rotating" });
		await page.goto("/");
		await savedHas(desktop, "ss.auth", (v) => Boolean(v?.includes("refresh-2")));
		await desktop.setFault("state_load", { delayMs: 5_000 });

		await restartAfter(page, lostNewTokens(-1000));

		await expect(overviewHeading(page)).toBeVisible();
		await page.waitForTimeout(6_000);
		await expectSignedIn(page);
		expect(log.tokenRequests.map((r) => r.get("refresh_token"))).toEqual(["refresh-0"]);
		expect(desktop.savedState.get("ss.auth")).toContain("refresh-2");
		expect((await storedJson(page, "ss.auth")).refreshToken).toBe("refresh-2");
		await expectClean(desktop, errors);
	});

	test("slow past the start-up wait, with a sign-out the WebView never saved: still signed out", async ({ page }) => {
		const errors = trackErrors(page);
		const desktop = await fakeDesktop(page);
		await mockSpotify(page);
		await page.goto("/settings");
		await signOut(page);
		await expect(page.getByRole("button", { name: "Connect Spotify" })).toBeVisible();
		await savedHas(desktop, "ss.auth", (v) => v === null);
		await desktop.setFault("state_load", { delayMs: 5_000 });

		await restartAfter(page, lostNewTokens(-1000));

		await expect(page.getByRole("button", { name: "Connect Spotify" })).toBeVisible({ timeout: 10_000 });
		await page.waitForTimeout(1_000);
		await expect(page.getByRole("button", { name: "Connect Spotify" })).toBeVisible();
		expect(desktop.savedState.get("ss.auth")).toBeNull();
		expect(await local(page, "ss.auth")).toBeNull();
		await expectClean(desktop, errors);
	});

	test("slow by 30 s: what is changed while waiting is kept, and nothing else is reset", async ({ page }) => {
		test.setTimeout(90_000);
		const errors = trackErrors(page);
		const desktop = await fakeDesktop(page);
		await mockSpotify(page, { settings: { theme: "oled", lyricsOffsetMs: 300 } });
		await firstStart(page, desktop);
		await desktop.setFault("state_load", { delayMs: 30_000 });

		await restartAfter(page, () => localStorage.clear());

		await page.getByRole("button", { name: "Try the demo" }).click();
		await expect(overviewHeading(page)).toBeVisible();
		await openPage(page, "Settings");
		await chooseTheme(page, "Forest");
		await expect(page.locator("html")).toHaveAttribute("data-theme", "forest");

		// The copy answers.
		await savedHas(desktop, "ss.settings", (v) => theme(v) === "forest", 40_000);
		expect(JSON.parse(desktop.savedState.get("ss.settings") ?? "{}").state).toMatchObject({
			clientId: CLIENT_ID,
			lyricsOffsetMs: 300,
		});
		await expect(page.locator("html")).toHaveAttribute("data-theme", "forest");
		await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
		expect(await local(page, "ss.demo")).toBe("true");
		expect(desktop.savedState.get("ss.auth")).toContain("refresh-0");
		await expectClean(desktop, errors);
	});

	test("failing three times, then answering: what the WebView lost comes back late", async ({ page }) => {
		const errors = trackErrors(page);
		const desktop = await fakeDesktop(page);
		await mockSpotify(page);
		await firstStart(page, desktop, "/settings");
		await chooseTheme(page, "Forest");
		await savedHas(desktop, "ss.settings", (v) => theme(v) === "forest");
		await desktop.setFault("state_load", {
			error:
				"Couldn't read the saved settings: The process cannot access the file because it is being used by another process. (os error 32)",
			times: 3,
		});

		await restartAfter(page, lostTheme);

		await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
		await expect(page.locator("html")).toHaveAttribute("data-theme", "midnight");
		await expect.poll(() => sent(desktop, "state_load"), { timeout: 10_000 }).toBe(3);
		expect(await sent(desktop, "state_save")).toBe(0);
		// The fourth read, 2, 4 and 8 s apart.
		await expect(page.locator("html")).toHaveAttribute("data-theme", "forest", { timeout: 20_000 });
		expect(await sent(desktop, "state_load")).toBe(4);
		expect(theme(desktop.savedState.get("ss.settings"))).toBe("forest");
		await expect(page.getByRole("radio", { name: "Forest" })).toBeChecked();
		await expectClean(desktop, errors);
	});

	test("never answering: the app runs on what the WebView has, and saves it once the copy answers", async ({
		page,
	}) => {
		test.setTimeout(60_000);
		const errors = trackErrors(page);
		const desktop = await fakeDesktop(page);
		await mockSpotify(page);
		await firstStart(page, desktop, "/settings");
		const saves = await sent(desktop, "state_save");
		await desktop.setFault("state_load", { hang: true });

		await restartAfter(page);

		await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
		await chooseTheme(page, "Light");
		await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
		await openPage(page, "Library");
		await expect(firstPlaylist(page)).toBeVisible();
		await page.waitForTimeout(12_000);
		expect(await sent(desktop, "state_load")).toBeLessThanOrEqual(2);
		expect(await sent(desktop, "state_save")).toBe(0);
		expect(theme(desktop.savedState.get("ss.settings"))).toBe("midnight");
		expect(saves).toBeGreaterThan(0);

		await desktop.setFault("state_load", null);
		await restartAfter(page);
		await savedHas(desktop, "ss.settings", (v) => theme(v) === "light");
		await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
		await expectClean(desktop, errors);
	});

	test("one read that never answers: the copy is asked again, and saving goes on", async ({ page }) => {
		test.setTimeout(60_000);
		const errors = trackErrors(page);
		const desktop = await fakeDesktop(page);
		await mockSpotify(page);
		await firstStart(page, desktop, "/settings");
		await desktop.setFault("state_load", { hang: true, times: 1 });

		await restartAfter(page);
		await chooseTheme(page, "Forest");

		await savedHas(desktop, "ss.settings", (v) => theme(v) === "forest", 25_000);
		expect(await sent(desktop, "state_load")).toBe(2);
		await expectClean(desktop, errors);
	});

	test("saving failing (disk full): the app works on, nothing is lost, and the copy catches up", async ({ page }) => {
		test.setTimeout(60_000);
		const errors = trackErrors(page);
		const desktop = await fakeDesktop(page);
		await mockSpotify(page);
		await firstStart(page, desktop, "/settings");
		const generation = desktop.savedGeneration();
		await desktop.setFault("state_save", { error: DISK_FULL });

		await chooseTheme(page, "Forest");
		await expect(page.locator("html")).toHaveAttribute("data-theme", "forest");
		await openPage(page, "Library");
		await newFolder(page, "Road trip");
		await expect(page.locator("#main").getByRole("link", { name: /Road trip/ })).toBeVisible();
		await expect.poll(() => sent(desktop, "state_save"), { timeout: 15_000 }).toBeGreaterThanOrEqual(3);
		expect(desktop.savedGeneration()).toBe(generation);

		// The older copy doesn't undo the WebView's changes.
		await restartAfter(page);
		await expect(page.locator("html")).toHaveAttribute("data-theme", "forest");
		await expect(page.locator("#main").getByRole("link", { name: /Road trip/ })).toBeVisible();
		await expect(page.getByText(/session expired/i)).toHaveCount(0);

		await desktop.setFault("state_save", null);
		await savedHas(desktop, "ss.settings", (v) => theme(v) === "forest", 15_000);
		await savedHas(desktop, "ss.playlist-shelf", (v) => Boolean(v?.includes("Road trip")));
		await expectClean(desktop, errors);
	});

	test("saving slowly: quick changes all land, in order, and the last one wins", async ({ page }) => {
		const errors = trackErrors(page);
		const desktop = await fakeDesktop(page);
		await mockSpotify(page);
		await firstStart(page, desktop, "/settings");
		await desktop.setFault("state_save", { delayMs: 1_500 });

		for (const [name, id] of [
			["Forest", "forest"],
			["OLED", "oled"],
			["Light", "light"],
			["High contrast", "contrast"],
		]) {
			await chooseTheme(page, name);
			await expect(page.locator("html")).toHaveAttribute("data-theme", id, { timeout: 1_000 });
		}

		await savedHas(desktop, "ss.settings", (v) => theme(v) === "contrast");
		await page.waitForTimeout(2_000);
		expect(theme(desktop.savedState.get("ss.settings"))).toBe("contrast");
		await savedAll(page, desktop);
		await expectClean(desktop, errors);
	});

	test("saving never answering: the app stays usable, and the change is saved after a restart", async ({ page }) => {
		const errors = trackErrors(page);
		const desktop = await fakeDesktop(page);
		await mockSpotify(page);
		await firstStart(page, desktop, "/settings");
		await desktop.setFault("state_save", { hang: true });

		await chooseTheme(page, "Forest");
		await expect(page.locator("html")).toHaveAttribute("data-theme", "forest");
		await openPage(page, "Library");
		await expect(page.getByRole("heading", { level: 1, name: "Library" })).toBeVisible();
		await expect(firstPlaylist(page)).toBeVisible();
		expect(theme(desktop.savedState.get("ss.settings"))).toBe("midnight");

		await desktop.setFault("state_save", null);
		await restartAfter(page);
		await savedHas(desktop, "ss.settings", (v) => theme(v) === "forest");
		await expectClean(desktop, errors);
	});

	test("one save that never answers: the next change still reaches the copy", async ({ page }) => {
		test.setTimeout(60_000);
		const errors = trackErrors(page);
		const desktop = await fakeDesktop(page);
		await mockSpotify(page);
		await firstStart(page, desktop, "/settings");
		await desktop.setFault("state_save", { hang: true, times: 1 });

		await chooseTheme(page, "Forest");
		await expect.poll(() => sent(desktop, "state_save")).toBeGreaterThan(0);
		await chooseTheme(page, "OLED");

		await savedHas(desktop, "ss.settings", (v) => theme(v) === "oled", 30_000);
		await expectClean(desktop, errors);
	});
});

/** Answer token requests with a fault while `mode` is set; otherwise the fake Spotify answers. */
async function faultTokens(page: Page, initial: "hang" | "abort" | number) {
	const ctl = { mode: initial as "hang" | "abort" | number | null, faulted: 0 };
	await page.route("https://accounts.spotify.com/api/token", async (route) => {
		const mode = ctl.mode;
		if (mode === null) return route.fallback();
		ctl.faulted += 1;
		if (mode === "hang") return;
		if (mode === "abort") return route.abort("internetdisconnected");
		const body =
			mode === 400
				? { error: "invalid_grant", error_description: "Refresh token revoked" }
				: { error: "server_error", error_description: "Something broke" };
		return json(route, body, mode, mode === 429 ? { "retry-after": "1" } : {});
	});
	return ctl;
}

test.describe("a bad network and a failing sign-in", () => {
	test("Spotify answering slowly: loading shapes, then the pages, signed in throughout", async ({ page }) => {
		test.setTimeout(60_000);
		const errors = trackErrors(page);
		const desktop = await fakeDesktop(page);
		await mockSpotify(page, { latency: 4_000 });
		await page.goto("/library");
		await expect(page.getByRole("heading", { level: 1, name: "Library" })).toBeVisible();
		await expect(page.locator('[aria-busy="true"], .skeleton').first()).toBeVisible();
		await expect(firstPlaylist(page)).toBeVisible({ timeout: 20_000 });
		await openPage(page, "Overview");
		await expectSignedIn(page);
		await savedHas(desktop, "ss.auth", (v) => Boolean(v?.includes('"account":"me"')), 20_000);
		await expectClean(desktop, errors);
	});

	test("Spotify answering after 10 s: still under the deadline, the page loads", async ({ page }) => {
		test.setTimeout(60_000);
		const errors = trackErrors(page);
		const desktop = await fakeDesktop(page);
		await mockSpotify(page, { latency: 10_000 });
		await page.goto("/library");
		await expect(page.getByRole("heading", { level: 1, name: "Library" })).toBeVisible();
		await expect(firstPlaylist(page)).toBeVisible({ timeout: 30_000 });
		await expect(page.getByText(/session expired/i)).toHaveCount(0);
		await expectClean(desktop, errors);
	});

	test("offline at start, then online: no sign-out, and the views load by themselves", async ({ page }) => {
		const errors = trackErrors(page);
		const desktop = await fakeDesktop(page);
		await mockSpotify(page, { expired: true });
		await startOffline(page);
		await page.route(SPOTIFY, (route) => route.abort("internetdisconnected"));
		await page.goto("/library");

		await expect(page.getByRole("alert").filter({ hasText: "You're offline" }).first()).toBeVisible({
			timeout: 15_000,
		});
		expect((await storedJson(page, "ss.auth")).refreshToken).toBe("refresh-0");

		await page.unroute(SPOTIFY);
		await setOnline(page, true);
		await expect(firstPlaylist(page)).toBeVisible({ timeout: 15_000 });
		await expect(page.getByText(/session expired/i)).toHaveCount(0);
		await savedHas(desktop, "ss.auth", (v) => Boolean(v?.includes("refresh-2")));
		await expectClean(desktop, errors);
	});

	test("a flapping network: no sign-out, no errors, and the pages load once it settles", async ({ page }) => {
		const errors = trackErrors(page);
		const desktop = await fakeDesktop(page);
		const log = await mockSpotify(page, { expired: true, refresh: "rotating" });
		let up = false;
		await page.route(SPOTIFY, (route) => (up ? route.fallback() : route.abort("internetdisconnected")));
		const flap = setInterval(() => {
			up = !up;
			void setOnline(page, up).catch(() => undefined);
		}, 350);
		try {
			await page.goto("/");
			for (const name of ["Top charts", "Library", "Recently played", "Overview"]) {
				await page.getByRole("link", { name, exact: true }).first().click();
				await page.waitForTimeout(700);
			}
		} finally {
			clearInterval(flap);
		}
		up = true;
		await setOnline(page, false);
		await setOnline(page, true);
		await openPage(page, "Library");
		await expect(firstPlaylist(page)).toBeVisible({ timeout: 15_000 });
		await expect(page.getByText(/session expired/i)).toHaveCount(0);

		// The copy has a refresh token Spotify hasn't replaced.
		const latest = JSON.parse(desktop.savedState.get("ss.auth") ?? "{}").refreshToken;
		expect(latest).toBe((await storedJson(page, "ss.auth")).refreshToken);
		expect(log.tokenRequests.filter((r) => r.get("refresh_token") === latest)).toHaveLength(0);
		await restartAfter(
			page,
			lostLatestWrites(() => localStorage.clear()),
		);
		await expect(firstPlaylist(page)).toBeVisible({ timeout: 15_000 });
		await expectClean(desktop, errors);
	});

	for (const fault of ["abort", 500, 503, 429] as const) {
		test(`a token refresh that fails (${fault === "abort" ? "no network" : fault}) keeps the sign-in, and the next one works`, async ({
			page,
		}) => {
			const errors = trackErrors(page);
			const desktop = await fakeDesktop(page);
			await mockSpotify(page, { expired: true });
			const tokens = await faultTokens(page, fault);
			await page.goto("/library");

			await expect(page.getByRole("button", { name: "Try again" }).first()).toBeVisible({ timeout: 20_000 });
			expect(tokens.faulted).toBeGreaterThan(0);
			await expect(page.getByRole("heading", { level: 1, name: "Library" })).toBeVisible();
			await expect(page.getByText(/session expired/i)).toHaveCount(0);
			expect((await storedJson(page, "ss.auth")).refreshToken).toBe("refresh-0");
			await savedHas(desktop, "ss.auth", (v) => Boolean(v?.includes("refresh-0")));

			tokens.mode = null;
			await page.getByRole("button", { name: "Try again" }).first().click();
			await expect(firstPlaylist(page)).toBeVisible();
			await savedHas(desktop, "ss.auth", (v) => Boolean(v?.includes("refresh-2")));
			await expectClean(desktop, errors);
		});
	}

	test("a token refresh that is slow (3 s) just takes longer", async ({ page }) => {
		const errors = trackErrors(page);
		const desktop = await fakeDesktop(page);
		await mockSpotify(page, { expired: true });
		await page.route("https://accounts.spotify.com/api/token", async (route) => {
			await new Promise((r) => setTimeout(r, 3_000));
			await route.fallback();
		});
		await page.goto("/library");
		await expect(firstPlaylist(page)).toBeVisible({ timeout: 15_000 });
		await expect(page.getByRole("alert")).toHaveCount(0);
		await expectClean(desktop, errors);
	});

	test("a token refresh that never answers fails as offline after its deadline, signed in still", async ({ page }) => {
		test.setTimeout(75_000);
		const errors = trackErrors(page);
		const desktop = await fakeDesktop(page);
		await mockSpotify(page, { expired: true });
		const tokens = await faultTokens(page, "hang");
		await page.goto("/library");

		await expect(page.getByRole("alert").filter({ hasText: "You're offline" }).first()).toBeVisible({
			timeout: 45_000,
		});
		await expect(page.getByRole("button", { name: "Try again" }).first()).toBeVisible({ timeout: 30_000 });
		await expect(page.getByText(/session expired/i)).toHaveCount(0);
		expect((await storedJson(page, "ss.auth")).refreshToken).toBe("refresh-0");

		tokens.mode = null;
		await page.getByRole("button", { name: "Try again" }).first().click();
		await expect(firstPlaylist(page)).toBeVisible();
		await expectClean(desktop, errors);
	});

	test("only a refresh token Spotify has really revoked signs out, and the copy keeps the sign-out", async ({
		page,
	}) => {
		const errors = trackErrors(page);
		const desktop = await fakeDesktop(page);
		await mockSpotify(page, { expired: true, refresh: "revoked" });
		await page.goto("/library");
		await expect(page.getByText(/session expired/i)).toBeVisible();
		await expect(page.getByRole("button", { name: "Connect Spotify" })).toBeVisible();
		await savedHas(desktop, "ss.auth", (v) => v === null);
		expect(JSON.parse(desktop.savedState.get("ss.settings") ?? "{}").state?.clientId).toBe(CLIENT_ID);
		await expectClean(desktop, errors);
	});

	for (const status of [500, 429]) {
		test(`/me failing (${status}) at start: the history and folders open with the remembered account`, async ({
			page,
		}) => {
			const errors = trackErrors(page);
			const desktop = await fakeDesktop(page);
			await mockSpotify(page);
			await firstStart(page, desktop, "/library");
			await newFolder(page, "Road trip");
			await savedHas(desktop, "ss.playlist-shelf", (v) => Boolean(v?.includes("Road trip")));

			await page.route("https://api.spotify.com/v1/me", (route) =>
				webApiError(route, status, "Something broke", { headers: { "retry-after": "1" } }),
			);
			await restartAfter(page);

			await expect(page.locator("#main").getByRole("link", { name: /Road trip/ })).toBeVisible();
			await openPage(page, "Streams");
			await expect.poll(async () => (await argsOf(desktop, "history_load")).at(-1)).toEqual({ owner: "me" });
			await expect(page.getByRole("region", { name: "Totals" })).toBeVisible();
			await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
			await expectClean(desktop, errors);
		});
	}

	test("the recently-played sync failing: nothing on screen, nothing written, and the next sync works", async ({
		page,
	}) => {
		const errors = trackErrors(page);
		const desktop = await fakeDesktop(page);
		await mockSpotify(page);
		let failing = true;
		let asked = 0;
		await page.route("https://api.spotify.com/v1/me/player/recently-played**", (route) =>
			++asked && failing ? webApiError(route, 502, "Bad gateway") : route.fallback(),
		);
		await page.goto("/streams");
		await expect.poll(() => asked).toBeGreaterThan(0);
		await expect(page.getByText("No listening history yet")).toBeVisible();
		await page.waitForTimeout(2_000);
		await expect(page.getByRole("alert")).toHaveCount(0);
		expect(await sent(desktop, "history_apply")).toBe(0);
		await expect(page.getByText(/session expired/i)).toHaveCount(0);

		// Showing the window syncs again.
		failing = false;
		await setVisible(page, false);
		await setVisible(page, true);
		await expect.poll(() => sent(desktop, "history_apply"), { timeout: 15_000 }).toBeGreaterThan(0);
		await expectClean(desktop, errors);
	});
});

test.describe("races", () => {
	test("a storm of restarts while saves are slow: the last change is the one kept", async ({ page }) => {
		test.setTimeout(60_000);
		const errors = trackErrors(page);
		const desktop = await fakeDesktop(page);
		await mockSpotify(page);
		await firstStart(page, desktop, "/settings");
		await desktop.setFault("state_save", { delayMs: 1_500 });

		for (const name of ["Forest", "Light", "OLED", "High contrast"]) {
			await chooseTheme(page, name);
			await restartAfter(page);
			await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
		}

		await expect(page.locator("html")).toHaveAttribute("data-theme", "contrast");
		await savedHas(desktop, "ss.settings", (v) => theme(v) === "contrast");
		await desktop.setFault("state_save", null);
		await restartAfter(page, () => localStorage.clear());
		await expect(page.locator("html")).toHaveAttribute("data-theme", "contrast");
		await expectClean(desktop, errors);
	});

	test("signing out while the copy is slow to answer: still signed out once it has", async ({ page }) => {
		const errors = trackErrors(page);
		const desktop = await fakeDesktop(page);
		const log = await mockSpotify(page);
		await firstStart(page, desktop, "/settings");
		await chooseTheme(page, "Forest");
		await savedHas(desktop, "ss.settings", (v) => theme(v) === "forest");
		await desktop.setFault("state_load", { delayMs: 6_000 });

		await restartAfter(page, lostTheme);
		await signOut(page);
		await expect(page.getByRole("button", { name: "Connect Spotify" })).toBeVisible();

		await expect(page.locator("html")).toHaveAttribute("data-theme", "forest", { timeout: 10_000 });
		await savedHas(desktop, "ss.auth", (v) => v === null);
		await expect(page.getByRole("button", { name: "Connect Spotify" })).toBeVisible();
		expect(await local(page, "ss.auth")).toBeNull();
		expect(log.tokenRequests).toHaveLength(0);
		await expectClean(desktop, errors);
	});

	test("trying the demo while the copy is slow to answer: still in the demo, with the settings back", async ({
		page,
	}) => {
		const errors = trackErrors(page);
		const desktop = await fakeDesktop(page);
		await mockSpotify(page, { settings: { theme: "oled" } });
		await firstStart(page, desktop);
		await desktop.setFault("state_load", { delayMs: 5_000 });

		await restartAfter(page, () => localStorage.clear());
		await page.getByRole("button", { name: "Try the demo" }).click();
		await expect(overviewHeading(page)).toBeVisible();

		await expect(page.locator("html")).toHaveAttribute("data-theme", "oled", { timeout: 10_000 });
		await savedHas(desktop, "ss.demo", (v) => v === "true");
		await expect(overviewHeading(page)).toBeVisible();
		expect(await local(page, "ss.demo")).toBe("true");
		expect(desktop.savedState.get("ss.auth")).toContain("refresh-0");
		await expectClean(desktop, errors);
	});

	test("switching account while the history loads: the new account's history and folders only", async ({ page }) => {
		const errors = trackErrors(page);
		const desktop = await fakeDesktop(page);
		await mockSpotify(page);
		let me = "me";
		await page.route("https://api.spotify.com/v1/me", (route) =>
			json(route, { id: me, display_name: me, images: [], external_urls: {} }),
		);
		await firstStart(page, desktop, "/library");
		await newFolder(page, "Mine only");
		await savedHas(desktop, "ss.playlist-shelf", (v) => Boolean(v?.includes("Mine only")));
		await desktop.setFault("history_load", { delayMs: 4_000 });

		await restartAfter(page);
		await expect.poll(() => sent(desktop, "history_load")).toBeGreaterThan(0);
		await openPage(page, "Settings");
		await signOut(page);
		me = "someone-else";
		await page.getByRole("button", { name: "Connect Spotify" }).click();
		await expect.poll(() => openedUrls(desktop)).toHaveLength(1);
		await finishSignIn(desktop);
		await expectSignedIn(page);

		await expect
			.poll(async () => (await argsOf(desktop, "history_load")).at(-1), {
				timeout: 15_000,
			})
			.toEqual({ owner: "someone-else" });
		await savedHas(desktop, "ss.auth", (v) => Boolean(v?.includes('"account":"someone-else"')));
		await openPage(page, "Library");
		await expect(page.getByRole("heading", { level: 1, name: "Library" })).toBeVisible();
		await expect(page.getByRole("link", { name: /Mine only/ })).toHaveCount(0);
		await expectClean(desktop, errors);
	});

	test("two quick sign-in attempts make one sign-in", async ({ page }) => {
		const errors = trackErrors(page);
		const desktop = await fakeDesktop(page);
		const log = await mockSpotify(page);
		await page.goto("/settings");
		await signOut(page);

		await page.getByRole("button", { name: "Connect Spotify" }).dblclick();
		await expect.poll(() => openedUrls(desktop)).toHaveLength(1);
		const waiting = page.getByRole("status").filter({ hasText: "Finish signing in" });
		await waiting.getByRole("button", { name: "Cancel" }).click();
		await page.getByRole("button", { name: "Connect Spotify" }).click();
		await expect.poll(() => openedUrls(desktop)).toHaveLength(2);
		expect(await sent(desktop, "oauth_listen")).toBe(2);

		await finishSignIn(desktop);
		await expectSignedIn(page);
		expect(log.tokenRequests.filter((r) => r.get("grant_type") === "authorization_code")).toHaveLength(1);
		await savedHas(desktop, "ss.auth", (v) => Boolean(v && JSON.parse(v).accessToken !== "access-0"));
		await expectClean(desktop, errors);
	});

	test("signing in while the copy is slow, then cancelling: the sign-in it put back is used", async ({ page }) => {
		const errors = trackErrors(page);
		const desktop = await fakeDesktop(page);
		await mockSpotify(page);
		await firstStart(page, desktop);
		await desktop.setFault("state_load", { delayMs: 6_000 });

		await restartAfter(
			page,
			lostLatestWrites(() => localStorage.removeItem("ss.auth")),
		);
		await page.getByRole("button", { name: "Connect Spotify" }).click();
		const waiting = page.getByRole("status").filter({ hasText: "Finish signing in" });
		await expect(waiting).toBeVisible();
		// The copy answers while the browser is open.
		await expect.poll(() => local(page, "ss.auth"), { timeout: 10_000 }).not.toBeNull();
		await waiting.getByRole("button", { name: "Cancel" }).click();

		await expectSignedIn(page);
		expect(desktop.savedState.get("ss.auth")).toContain("refresh-0");
		await expectClean(desktop, errors);
	});

	test("hiding the window to the tray saves a change waiting for its retry at once", async ({ page }) => {
		const errors = trackErrors(page);
		const desktop = await fakeDesktop(page);
		await mockSpotify(page);
		await firstStart(page, desktop, "/settings");
		const saves = await sent(desktop, "state_save");
		await desktop.setFault("state_save", { error: DISK_FULL, times: 1 });

		await chooseTheme(page, "Forest");
		await expect.poll(() => sent(desktop, "state_save")).toBe(saves + 1);
		// The next try would be 5 s from now.
		await setVisible(page, false);
		await savedHas(desktop, "ss.settings", (v) => theme(v) === "forest", 2_500);
		await setVisible(page, true);
		await expectClean(desktop, errors);
	});

	test("leaving the page (pagehide) saves a change waiting for its retry at once", async ({ page }) => {
		const errors = trackErrors(page);
		const desktop = await fakeDesktop(page);
		await mockSpotify(page);
		await firstStart(page, desktop, "/settings");
		const saves = await sent(desktop, "state_save");
		await desktop.setFault("state_save", { error: DISK_FULL, times: 1 });

		await chooseTheme(page, "OLED");
		await expect.poll(() => sent(desktop, "state_save")).toBe(saves + 1);
		await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: false })));
		await savedHas(desktop, "ss.settings", (v) => theme(v) === "oled", 2_500);
		await expectClean(desktop, errors);
	});

	test("quick changes and an immediate restart: the last change survives, in the copy too", async ({ page }) => {
		const errors = trackErrors(page);
		const desktop = await fakeDesktop(page);
		await mockSpotify(page);
		await firstStart(page, desktop, "/settings");

		for (const name of ["Forest", "OLED", "Light", "Midnight", "High contrast"]) await chooseTheme(page, name);
		await restartAfter(page);

		await expect(page.locator("html")).toHaveAttribute("data-theme", "contrast");
		await expect(page.getByRole("radio", { name: "High contrast" })).toBeChecked();
		await savedHas(desktop, "ss.settings", (v) => theme(v) === "contrast");
		await restartAfter(page, () => localStorage.clear());
		await expect(page.locator("html")).toHaveAttribute("data-theme", "contrast");
		await expectClean(desktop, errors);
	});
});
