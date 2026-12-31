import { expect, test } from "@playwright/test";
import { argsOf, fakeDesktop, lostNewTokens, restartAfter, savedHas } from "./fake-desktop";
import { newFolder, overviewHeading, signOut, storedJson, trackErrors } from "./helpers";
import { CLIENT_ID, mockSpotify } from "./mock-spotify";

/**
 * The desktop app after Windows restarts or the installer updates it. Both end the app abruptly, and the
 * WebView can lose its latest writes, or all of its storage: the shell's copy puts them back
 * (app/lib/keptState.ts, src-tauri/src/app_state.rs).
 */

test.describe("restarts and updates on the desktop", () => {
	test("a WebView that lost all its storage starts signed in, with the settings and the history", async ({ page }) => {
		const errors = trackErrors(page);
		const desktop = await fakeDesktop(page);
		await mockSpotify(page, { settings: { theme: "oled", lyricsOffsetMs: 300 } });
		await page.goto("/");
		await expect(overviewHeading(page)).toBeVisible();
		await savedHas(desktop, "ss.auth", (v) => Boolean(v?.includes("refresh-0")));
		await savedHas(desktop, "ss.settings", (v) => Boolean(v?.includes('"theme":"oled"')));

		await restartAfter(page, () => localStorage.clear());

		await expect(overviewHeading(page)).toBeVisible();
		await expect(page.locator("html")).toHaveAttribute("data-theme", "oled");
		await expect.poll(async () => (await argsOf(desktop, "history_load")).at(-1)).toEqual({ owner: "me" });
		await page.goto("/settings");
		await expect(page.getByRole("textbox", { name: "Spotify Client ID" })).toHaveValue(CLIENT_ID);
		expect((await storedJson(page, "ss.settings")).state.lyricsOffsetMs).toBe(300);
		expect(await desktop.unknown()).toEqual([]);
		expect(errors).toEqual([]);
	});

	test("a refresh token the WebView never saved doesn't sign out: the copy has it", async ({ page }) => {
		const desktop = await fakeDesktop(page);
		const log = await mockSpotify(page, { expired: true, refresh: "rotating" });
		await page.goto("/");
		await expect(overviewHeading(page)).toBeVisible();
		expect(log.tokenRequests.map((r) => r.get("refresh_token"))).toEqual(["refresh-0"]);
		await savedHas(desktop, "ss.auth", (v) => Boolean(v?.includes("refresh-2")));

		// The WebView has the spent tokens.
		await restartAfter(page, lostNewTokens(-1000));

		await expect(overviewHeading(page)).toBeVisible();
		await expect(page.getByText(/session expired/i)).toHaveCount(0);
		expect(log.tokenRequests.map((r) => r.get("refresh_token"))).toEqual(["refresh-0"]);
		expect((await storedJson(page, "ss.auth")).refreshToken).toBe("refresh-2");
	});

	test("a copy that answers late still beats a spent refresh token", async ({ page }) => {
		const errors = trackErrors(page);
		const desktop = await fakeDesktop(page);
		const log = await mockSpotify(page, { expired: true, refresh: "rotating" });
		await page.goto("/");
		await expect(overviewHeading(page)).toBeVisible();
		await savedHas(desktop, "ss.auth", (v) => Boolean(v?.includes("refresh-2")));

		// The copy answers after the app is on screen with the spent tokens.
		await desktop.setFault("state_load", { delayMs: 5_000, times: 1 });
		await restartAfter(page, lostNewTokens(-1000));

		await expect(overviewHeading(page)).toBeVisible({ timeout: 15_000 });
		await expect(page.getByText(/session expired/i)).toHaveCount(0);
		expect(log.tokenRequests.map((r) => r.get("refresh_token"))).toEqual(["refresh-0"]);
		await savedHas(desktop, "ss.auth", (v) => Boolean(v?.includes("refresh-2")));
		expect(errors).toEqual([]);
	});

	test("a sign-out the WebView never saved stays signed out", async ({ page }) => {
		const desktop = await fakeDesktop(page);
		await mockSpotify(page);
		await page.goto("/settings");
		await signOut(page);
		await expect(page.getByRole("button", { name: "Connect Spotify" })).toBeVisible();
		await savedHas(desktop, "ss.auth", (v) => v === null);

		await restartAfter(page, lostNewTokens(3_600_000));

		await expect(page.getByRole("button", { name: "Connect Spotify" })).toBeVisible();
		expect(await page.evaluate(() => localStorage.getItem("ss.auth"))).toBeNull();
		expect((await storedJson(page, "ss.settings")).state.clientId).toBe(CLIENT_ID);
	});

	test("starting before the network is up opens the history kept on this device", async ({ page }) => {
		const desktop = await fakeDesktop(page);
		await mockSpotify(page);
		await page.goto("/");
		await expect(overviewHeading(page)).toBeVisible();
		await savedHas(desktop, "ss.auth", (v) => Boolean(v?.includes('"account":"me"')));
		await expect.poll(() => desktop.history.plays("me")?.length ?? 0).toBeGreaterThan(0);
		const saved = desktop.history.plays("me")!.length;

		await page.route("https://api.spotify.com/**", (route) => route.abort("internetdisconnected"));
		await page.goto("/streams");

		await expect.poll(async () => (await argsOf(desktop, "history_load")).at(-1)).toEqual({ owner: "me" });
		await expect(page.getByText(`${saved} plays, short ones included, newest first`)).toBeVisible();
		await expect(page.getByRole("button", { name: /try again/i })).toHaveCount(0);
	});

	test("switching to an older version and back keeps what the older version changed", async ({ page }) => {
		const desktop = await fakeDesktop(page);
		await mockSpotify(page, { settings: { theme: "oled" } });
		await page.goto("/");
		await expect(overviewHeading(page)).toBeVisible();
		// Start-up saves can follow the first page by a moment. The next would land while the older version
		// runs, so wait for the copy to stay as it is across two looks.
		let previous = -1;
		await expect
			.poll(
				async () => {
					const kept = await page.evaluate(() => Number(localStorage.getItem("ss.kept")));
					const settled = kept === desktop.savedGeneration() && kept === previous;
					previous = kept;
					return settled;
				},
				{ intervals: [300, 600] },
			)
			.toBe(true);
		expect(desktop.savedGeneration()).toBeGreaterThan(0);

		// The older version keeps no copy.
		await restartAfter(page, () => {
			const auth = JSON.parse(localStorage.getItem("ss.auth") ?? "{}");
			localStorage.setItem("ss.auth", JSON.stringify({ ...auth, refreshToken: "refresh-from-the-older-version" }));
			const settings = JSON.parse(localStorage.getItem("ss.settings") ?? "{}");
			localStorage.setItem(
				"ss.settings",
				JSON.stringify({ ...settings, state: { ...settings.state, theme: "forest" } }),
			);
		});

		await expect(overviewHeading(page)).toBeVisible();
		await expect(page.locator("html")).toHaveAttribute("data-theme", "forest");
		expect((await storedJson(page, "ss.auth")).refreshToken).toBe("refresh-from-the-older-version");
		await savedHas(desktop, "ss.auth", (v) => Boolean(v?.includes("refresh-from-the-older-version")));
		await savedHas(desktop, "ss.settings", (v) => Boolean(v?.includes('"theme":"forest"')));
	});

	test("playlist folders come back too", async ({ page }) => {
		const desktop = await fakeDesktop(page);
		await mockSpotify(page);
		await page.goto("/library");
		await newFolder(page, "Road trip");
		const folder = page.locator("#main").getByRole("link", { name: /Road trip/ });
		await expect(folder).toBeVisible();
		await savedHas(desktop, "ss.playlist-shelf", (v) => Boolean(v?.includes("Road trip")));

		await restartAfter(page, () => localStorage.clear());

		await expect(folder).toBeVisible();
	});
});
