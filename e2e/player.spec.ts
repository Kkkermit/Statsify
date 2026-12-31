import { expect, test, type Page } from "@playwright/test";
import { fakeDesktop } from "./fake-desktop";
import { enterDemo, holdAnswers, playerBar, seedDemo, setVisible, trackErrors } from "./helpers";
import { mockSpotify, type MockLog } from "./mock-spotify";
import { apiPath, json, webApiError } from "./respond";

const button = (page: Page, name: string) => playerBar(page).getByRole("button", { name, exact: true });

/** No error toast, now or a moment later. A retrying assertion would wait for one to go. */
async function noErrorToast(page: Page) {
	await page.waitForTimeout(300);
	const errors = page.getByText(
		/Not available on this device|Spotify had a problem|Spotify didn't allow this|Something went wrong/i,
	);
	expect(await errors.count()).toBe(0);
}

const lastIndex = (log: MockLog, match: (r: MockLog["requests"][number]) => boolean) =>
	log.requests.findLastIndex(match);

test.describe("the player bar", () => {
	test("a slider with nothing to control looks disabled, like the buttons beside it", async ({ page }) => {
		await mockSpotify(page, { empty: true });
		await page.goto("/");
		const player = playerBar(page);
		const volume = player.getByRole("slider", { name: "Volume" });
		await expect(volume).toBeDisabled();
		await expect(volume).toHaveCSS("opacity", "0.4");
		await expect(player.getByRole("button", { name: "Mute" })).toBeDisabled();
	});

	test("the player bar's volume slider is its own width, not the rest of the row", async ({ page }) => {
		await enterDemo(page, "/");
		const volume = playerBar(page).getByRole("slider", { name: "Volume" });
		await expect(volume).toBeVisible();
		expect((await volume.boundingBox())!.width).toBe(96);
	});

	test("at the largest interface size, a phone's player bar still has room for the song's name", async ({ page }) => {
		await page.setViewportSize({ width: 360, height: 740 });
		await seedDemo(page, { uiScale: 1.5 });
		await page.goto("/");
		const name = playerBar(page).getByText("Cherry Cola").filter({ visible: true });
		await expect(name).toBeVisible();
		expect(await name.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
	});

	test("the player bar's song name is a 24 px target, clear of the artist under it (WCAG 2.5.8)", async ({ page }) => {
		await enterDemo(page, "/");
		const player = playerBar(page);
		const name = player.getByRole("link", { name: "Cherry Cola" });
		const artist = player.getByRole("link", { name: "The Static Atlas" });
		await expect(artist).toBeVisible();
		const [n, a] = [(await name.boundingBox())!, (await artist.boundingBox())!];
		expect(n.height).toBeGreaterThanOrEqual(24);
		expect(n.width).toBeGreaterThanOrEqual(24);
		// The artist's link is smaller, so a 24 px circle round its middle must not reach the name.
		expect(a.y + a.height / 2 - 12).toBeGreaterThanOrEqual(n.y + n.height);
	});

	test("the player bar's notice keeps its icon beside its first line on a 320 px phone", async ({ page }) => {
		await page.setViewportSize({ width: 320, height: 640 });
		await mockSpotify(page, { restricted: true });
		await page.goto("/settings");
		const notice = playerBar(page).getByRole("status");
		const text = await notice.getByText(/doesn't let apps control/).boundingBox();
		const icon = await notice.locator("svg").first().boundingBox();
		expect(text!.height).toBeGreaterThan(30);
		expect(Math.abs(icon!.y + icon!.height / 2 - (text!.y + 10))).toBeLessThanOrEqual(3);
	});
});

test.describe("Premium and devices", () => {
	test("playback without Premium explains why", async ({ page }) => {
		await mockSpotify(page, { premium: false });
		await page.goto("/now-playing");
		await page.locator("#main").getByRole("button", { name: "Play", exact: true }).click();
		await expect(page.getByText(/needs spotify premium/i)).toBeVisible();
	});

	test("with no active device, playback picks an available one", async ({ page }) => {
		const log = await mockSpotify(page, {
			devices: [{ id: "d9", name: "Kitchen Speaker", type: "Speaker", is_active: false }],
		});
		await page.goto("/top/tracks");
		await page.getByRole("button", { name: "Play all" }).click();
		await expect.poll(() => log.playBodies.length).toBeGreaterThan(0);
		expect(log.requests.some((r) => r.method === "PUT" && r.path === "/me/player")).toBe(true);
		await expect(page.getByText(/no active spotify device/i)).toHaveCount(0);
	});

	test("with no devices at all, the user is told how to fix it", async ({ page }) => {
		await mockSpotify(page, { devices: [] });
		await page.goto("/top/tracks");
		await page.getByRole("button", { name: "Play all" }).click();
		await expect(page.getByText(/no active spotify device/i)).toBeVisible();
		await expect(page.getByRole("button", { name: "Open Spotify" })).toBeVisible();
	});

	test("a device Spotify lets no app control says so, and another device can take over", async ({ page }) => {
		const log = await mockSpotify(page, {
			restricted: true,
			devices: [
				{ id: "d1", name: "Hotel TV", type: "TV", is_active: true },
				{ id: "d2", name: "Kitchen Speaker", type: "Speaker", is_active: false },
			],
		});
		await page.goto("/");
		await expect(playerBar(page).getByRole("status")).toHaveText(/Spotify doesn't let apps control Hotel TV/);
		for (const name of ["Play", "Next", "Previous", "Shuffle", "Repeat"])
			await expect(button(page, name)).toBeDisabled();
		await page.keyboard.press("Space");
		await page.keyboard.press("Shift+ArrowRight");
		await playerBar(page).getByRole("button", { name: "Choose a device" }).click();
		await page
			.getByRole("dialog", { name: "Connect to a device" })
			.getByRole("button", { name: /Kitchen Speaker/ })
			.click();
		await expect(button(page, "Play")).toBeEnabled();
		await expect(playerBar(page).getByText(/doesn't let apps control/)).toHaveCount(0);
		const commands = log.requests.filter((r) => r.method !== "GET" && r.path.startsWith("/me/player"));
		expect(commands.map((r) => `${r.method} ${r.path}`)).toEqual(["PUT /me/player"]);
		await noErrorToast(page);
	});
});

test.describe("staying in step with Spotify", () => {
	test("a song that is in the playlist twice plays from the row chosen, and the playlist goes on from there", async ({
		page,
	}) => {
		const log = await mockSpotify(page, { playlistSizes: [30] });
		log.editPlaylist("playlist0", (ids) => {
			ids[8] = ids[2];
		});
		await page.goto("/playlist/playlist0");
		const rows = page.getByRole("table", { name: "Tracks in Playlist 1" }).getByRole("row");
		await expect(rows).toHaveCount(30);
		const nameOf = async (row: number) =>
			(
				await rows
					.nth(row)
					.getByText(/^Track \d+$/)
					.innerText()
			).trim();
		const [twice, next] = [await nameOf(8), await nameOf(9)];
		expect(await nameOf(2)).toBe(twice);
		await rows.nth(8).hover();
		await rows
			.nth(8)
			.getByRole("button", { name: `Play ${twice}` })
			.click();
		const player = playerBar(page);
		await expect(player).toContainText(twice);
		await player.getByRole("button", { name: "Next", exact: true }).click();
		await expect(player).toContainText(next);
		expect(log.playBodies.at(-1)).toEqual({ context_uri: "spotify:playlist:playlist0", offset: { position: 8 } });
	});

	test("rapid player clicks settle on a consistent state", async ({ page }) => {
		const errors = trackErrors(page);
		await mockSpotify(page);
		await page.goto("/now-playing");
		const main = page.locator("#main");
		await expect(main.getByRole("button", { name: "Play", exact: true })).toBeVisible();
		for (let i = 0; i < 9; i++) await main.getByRole("button", { name: /^(Play|Pause)$/ }).click({ delay: 0 });
		await page.waitForTimeout(2500);
		// An odd number of presses, from paused.
		await expect(main.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
		for (let i = 0; i < 5; i++) await main.getByRole("button", { name: "Next", exact: true }).click({ delay: 0 });
		await page.waitForTimeout(2500);
		await expect(main.getByRole("heading", { level: 1 })).toHaveText(/Track \d+/);
		expect(errors).toEqual([]);
	});

	test("the tray's Play/Pause after a while in the tray does what is heard, not what was last shown", async ({
		page,
	}) => {
		const errors = trackErrors(page);
		await page.clock.install();
		const desktop = await fakeDesktop(page);
		const log = await mockSpotify(page);
		await page.goto("/");
		const looks = () => log.requests.filter((r) => r.method === "GET" && r.path.startsWith("/me/player?")).length;
		// The app looks at the player once as it starts, and twice after the press.
		await expect.poll(looks).toBe(1);
		const player = playerBar(page);
		await player.getByRole("button", { name: "Play", exact: true }).click();
		await expect(player.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
		await page.clock.runFor(2_000);
		await expect.poll(looks).toBe(3);
		// Hidden, it looks once more, then every 30 s.
		await setVisible(page, false);
		await expect.poll(looks).toBe(4);
		// Paused on a phone; the tray is used 15 s later.
		await page.evaluate(() => fetch("https://api.spotify.com/v1/me/player/pause", { method: "PUT" }));
		await page.clock.runFor(15_000);
		await expect.poll(() => desktop.emit("tray-action", "play-pause")).toBe(1);
		await expect.poll(() => log.requests.filter((r) => r.path.startsWith("/me/player/play")).length).toBe(2);
		expect(log.requests.filter((r) => r.path.startsWith("/me/player/pause")).length).toBe(1);
		expect(errors).toEqual([]);
	});

	test("Pause on a song another device has just paused says nothing, and Play then plays", async ({ page }) => {
		const log = await mockSpotify(page);
		await page.goto("/");
		await button(page, "Play").click();
		await expect(button(page, "Pause")).toBeVisible();
		// Paused on a phone between two of this window's looks at the player.
		await page.route(
			"https://api.spotify.com/v1/me/player/pause**",
			async (route) => {
				log.setPlaying(false);
				await route.fallback();
			},
			{ times: 1 },
		);
		await button(page, "Pause").click();
		// Spotify refuses, and the player looks again.
		const pauses = () => lastIndex(log, (r) => r.path.startsWith("/me/player/pause"));
		await expect
			.poll(() => lastIndex(log, (r) => r.method === "GET" && r.path.startsWith("/me/player?")) > pauses())
			.toBe(true);
		await expect(button(page, "Play")).toBeVisible();
		await noErrorToast(page);
		await button(page, "Play").click();
		await expect(button(page, "Pause")).toBeVisible();
	});
});

test.describe("a press is answered at once", () => {
	const announced = (page: Page) => page.locator('[aria-live="polite"][aria-atomic="true"]');
	const songsPlayed = (log: MockLog) => log.requests.filter((r) => r.path.startsWith("/me/player/next")).length;

	test("a song chosen shows before Spotify answers, and the one that still plays comes back if it refuses", async ({
		page,
	}) => {
		const log = await mockSpotify(page);
		await page.goto("/playlist/playlist0");
		const row = page.getByRole("table", { name: "Tracks in Playlist 1" }).getByRole("row").nth(5);
		const song = (await row.locator("p").first().textContent())!;
		const shown = playerBar(page).getByText(song, { exact: true }).filter({ visible: true });
		const before = playerBar(page).getByText("0:30", { exact: true });
		await expect(before).toBeVisible();
		const play = row.getByRole("button", { name: `Play ${song}` });
		await page.route(
			apiPath("/me/player/play"),
			async (route) => {
				await answered;
				return webApiError(route, 503, "Service unavailable");
			},
			{ times: 1 },
		);
		let answer = () => {};
		const answered = new Promise<void>((resolve) => (answer = resolve));
		await row.hover();
		await play.click();
		await expect(shown).toBeVisible();
		await expect(playerBar(page).getByText("0:00", { exact: true })).toBeVisible();
		answer();
		await expect(page.getByText("Spotify had a problem")).toBeVisible();
		await expect(shown).toBeHidden();
		await expect(before).toBeVisible();

		await play.click();
		await expect(shown).toBeVisible();
		await expect(announced(page)).toHaveText(new RegExp(`^Playing ${song} by `));
		expect(log.playBodies).toHaveLength(1);
	});

	test("Next says it is working until the song is known, keeps focus, and takes another press", async ({ page }) => {
		const log = await mockSpotify(page);
		log.setPlaying(true);
		await page.goto("/");
		const player = playerBar(page);
		await expect(button(page, "Pause")).toBeVisible();
		const next = button(page, "Next");
		const place = await next.boundingBox();
		const answer = await holdAnswers(page, apiPath("/me/player/next"));
		await next.focus();
		await page.keyboard.press("Enter");
		await expect(next).toHaveAttribute("aria-busy", "true");
		await expect(next).toBeFocused();
		expect(await next.boundingBox()).toEqual(place);
		await page.keyboard.press("Enter");
		answer();
		await expect.poll(() => songsPlayed(log)).toBe(2);
		await expect(next).not.toHaveAttribute("aria-busy");
		await expect(next).toBeFocused();
		await expect(announced(page)).toHaveText(/^Playing Track .+ by /);
		const song = /^Playing (.+) by /.exec((await announced(page).textContent())!)![1];
		await expect(player.getByText(song, { exact: true }).filter({ visible: true })).toBeVisible();
	});

	test("the tooltip a press puts away stays away while the button works", async ({ page }) => {
		await mockSpotify(page);
		await page.goto("/");
		await expect(playerBar(page).getByText("0:30", { exact: true })).toBeVisible();
		const next = button(page, "Next");
		await holdAnswers(page, apiPath("/me/player/next"));
		await next.hover();
		await expect(page.getByRole("tooltip", { includeHidden: true })).toBeVisible();
		await next.click();
		await expect(next).toHaveAttribute("aria-busy", "true");
		await page.waitForTimeout(600);
		await expect(page.getByRole("tooltip", { includeHidden: true })).toBeHidden();
	});

	test("Shuffle on a playlist says it is working, and then which song plays", async ({ page }) => {
		await mockSpotify(page);
		await page.goto("/playlist/playlist0");
		const [play, shuffle] = ["Play", "Shuffle"].map((name) =>
			page.getByRole("main").getByRole("button", { name, exact: true }),
		);
		const answer = await holdAnswers(page, apiPath("/me/player/play"));
		await shuffle.click();
		await expect(shuffle).toHaveAttribute("aria-busy", "true");
		await expect(shuffle).toBeFocused();
		await expect(play).not.toHaveAttribute("aria-busy");
		answer();
		await expect(shuffle).not.toHaveAttribute("aria-busy");
		await expect(announced(page)).toHaveText(/^Playing Track .+ by /);
	});
});

test.describe("Previous", () => {
	const skipsBack = (log: MockLog) =>
		log.requests.filter((r) => r.method === "POST" && r.path.startsWith("/me/player/previous")).length;
	const seeksToStart = (log: MockLog) =>
		log.requests.filter((r) => r.method === "PUT" && r.path.startsWith("/me/player/seek?position_ms=0")).length;

	test("starts the first song of a playlist again instead of failing, a second in or thirty", async ({ page }) => {
		const log = await mockSpotify(page);
		await page.goto("/");
		await expect(playerBar(page).getByText("0:30", { exact: true })).toBeVisible();
		await button(page, "Previous").click();
		await expect.poll(() => log.position()).toBe(0);
		expect(skipsBack(log)).toBe(0);
		await button(page, "Previous").click();
		await expect.poll(() => seeksToStart(log)).toBe(2);
		expect(skipsBack(log)).toBe(0);
		await noErrorToast(page);
	});

	test("starts the song again when Spotify refuses a skip back it didn't warn about", async ({ page }) => {
		const log = await mockSpotify(page, { allowsPreviousAtStart: true });
		await page.goto("/");
		await expect(playerBar(page).getByText("0:30", { exact: true })).toBeVisible();
		await page.evaluate(() => fetch("https://api.spotify.com/v1/me/player/seek?position_ms=1000", { method: "PUT" }));
		await expect.poll(() => log.position()).toBe(1000);
		await page.reload();
		await expect(playerBar(page).getByText("0:01", { exact: true })).toBeVisible();
		await button(page, "Previous").click();
		await expect.poll(() => skipsBack(log)).toBe(1);
		await expect.poll(() => log.position()).toBe(0);
		await noErrorToast(page);
	});

	test("goes back a song when pressed just after Next, before the player shows the next one", async ({ page }) => {
		const log = await mockSpotify(page, { clocked: true, latency: 300 });
		await page.goto("/");
		const player = playerBar(page);
		await player.getByRole("button", { name: "Play", exact: true }).click();
		// The first song, half a minute in, stays on show until Spotify is asked again.
		await expect(player.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
		await player.getByRole("button", { name: "Next", exact: true }).click();
		await expect.poll(() => log.requests.filter((r) => r.path.startsWith("/me/player/next")).length).toBe(1);
		await button(page, "Previous").click();
		await expect.poll(() => skipsBack(log)).toBe(1);
		expect(seeksToStart(log)).toBe(0);
	});

	test("goes back a song from the start of the second one", async ({ page }) => {
		const log = await mockSpotify(page, { clocked: true });
		await page.goto("/");
		const player = playerBar(page);
		await player.getByRole("button", { name: "Next", exact: true }).click();
		await expect(player.getByText("0:00", { exact: true })).toBeVisible();
		await button(page, "Previous").click();
		await expect.poll(() => skipsBack(log)).toBe(1);
		expect(seeksToStart(log)).toBe(0);
		await noErrorToast(page);
	});
});

test.describe("controls Spotify refuses", () => {
	test("what Spotify disallows (an ad, a podcast) is greyed out, and its key sends nothing", async ({ page }) => {
		const log = await mockSpotify(page, { disallows: { skipping_next: true, seeking: true, toggling_shuffle: true } });
		await page.goto("/");
		await expect(button(page, "Next")).toBeDisabled();
		await expect(button(page, "Shuffle")).toBeDisabled();
		await expect(playerBar(page).getByRole("slider", { name: "Seek" })).toBeDisabled();
		await expect(button(page, "Repeat")).toBeEnabled();
		await page.keyboard.press("Shift+ArrowRight");
		await page.keyboard.press("s");
		await button(page, "Repeat").click();
		await expect.poll(() => log.requests.some((r) => r.path.startsWith("/me/player/repeat"))).toBe(true);
		expect(log.requests.filter((r) => /^\/me\/player\/(next|shuffle)/.test(r.path))).toEqual([]);
		await noErrorToast(page);
	});

	test("Shuffle on a playlist plays it shuffled while a podcast that can't be shuffled plays", async ({ page }) => {
		const log = await mockSpotify(page, { disallows: { toggling_shuffle: true } });
		let podcast = true;
		await page.route(/\/v1\/me\/player\/(shuffle|play)\b/, (route) => {
			if (/\/player\/play\b/.test(route.request().url())) podcast = false;
			else if (podcast) {
				return webApiError(route, 403, "Player command failed: Restriction violated");
			}
			return route.fallback();
		});
		await page.goto("/playlist/playlist1");
		await page.locator("#main").getByRole("button", { name: "Shuffle", exact: true }).click();
		await expect
			.poll(() => log.playBodies)
			.toEqual([expect.objectContaining({ context_uri: "spotify:playlist:playlist1" })]);
		const play = lastIndex(log, (r) => r.path.startsWith("/me/player/play"));
		await expect
			.poll(() => lastIndex(log, (r) => r.path.startsWith("/me/player/shuffle?state=true")))
			.toBeGreaterThan(play);
		await noErrorToast(page);
	});

	test("a control Spotify stops allowing keeps keyboard focus, and says why when pressed", async ({ page }) => {
		await page.clock.install();
		const log = await mockSpotify(page);
		let refused = false;
		const song = {
			type: "track",
			id: "track0",
			name: "Track 1",
			uri: "spotify:track:track0",
			duration_ms: 200_000,
			artists: [{ id: "artist0", name: "Artist 1", uri: "spotify:artist:artist0" }],
			album: { id: "album0", name: "Album 1", uri: "spotify:album:album0", images: [] },
		};
		await page.route(
			apiPath("/me/player"),
			(route) =>
				route.request().method() !== "GET"
					? route.fallback()
					: json(route, {
							device: {
								id: "d1",
								name: "Test PC",
								type: "Computer",
								is_active: true,
								is_restricted: false,
								volume_percent: 50,
								supports_volume: true,
							},
							is_playing: false,
							progress_ms: 30_000,
							shuffle_state: false,
							repeat_state: "off",
							item: song,
							context: null,
							actions: { disallows: refused ? { skipping_next: true } : {} },
						}),
		);
		await page.goto("/");
		await expect(playerBar(page).getByText("Track 1", { exact: true }).filter({ visible: true })).toBeVisible();
		await button(page, "Next").focus();
		refused = true;
		await page.clock.runFor(5_000);
		await expect(button(page, "Next")).toBeDisabled();
		await expect(button(page, "Next")).toBeFocused();
		await page.keyboard.press("Enter");
		await expect(page.getByText("Spotify doesn't allow skipping right now")).toBeAttached();
		expect(log.requests.filter((r) => r.path.startsWith("/me/player/next"))).toEqual([]);
	});

	test("a podcast episode can't be shuffled or repeated, and leads to no album or artist page", async ({ page }) => {
		await mockSpotify(page, { episode: true });
		await page.goto("/");
		await expect(button(page, "Shuffle")).toBeDisabled();
		await expect(button(page, "Repeat")).toBeDisabled();
		await playerBar(page).getByRole("link", { name: "Episode 1: Starting out" }).click();
		await expect(page.getByRole("heading", { level: 1, name: "Episode 1: Starting out" })).toBeVisible();
		await expect(page.locator("#main").getByText("The Test Show")).toBeVisible();
		await expect(page.getByRole("link", { name: /The Test Show/ })).toHaveCount(0);
	});
});
