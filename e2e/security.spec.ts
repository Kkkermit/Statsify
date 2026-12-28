import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test, type Page } from "@playwright/test";
import { fakeDesktop, openedUrls } from "./fake-desktop";
import { noSeriousA11y, overviewHeading, trackErrors } from "./helpers";
import { CLIENT_ID, mockSpotify } from "./mock-spotify";

/** Abort requests to anywhere but this machine. Call before routing the ones a test expects. */
async function offline(page: Page) {
	await page.route(/^https?:\/\/(?!127\.0\.0\.1[:/])/, (route) => route.abort());
}

async function withClientId(page: Page) {
	await page.addInitScript(
		(clientId) =>
			localStorage.setItem("ss.settings", JSON.stringify({ state: { clientId, motion: "reduced" }, version: 2 })),
		CLIENT_ID,
	);
}

test.describe("clickjacking", () => {
	test("inside another site's frame the app doesn't start, so nothing there can be clicked for you", async ({
		page,
		baseURL,
	}) => {
		const log = await mockSpotify(page);
		// Served for real: Chrome doesn't let a page it can't place on the local network frame a local one.
		const evil = createServer((_req, res) => {
			res.setHeader("Content-Type", "text/html");
			res.end(
				`<!doctype html><title>Win a prize</title><p>Click the button!</p><iframe src="${baseURL}/streams" width="1000" height="600"></iframe>`,
			);
		});
		await new Promise<void>((resolve) => evil.listen(0, "127.0.0.1", resolve));
		try {
			await page.goto(`http://127.0.0.1:${(evil.address() as AddressInfo).port}/`);
			const frame = page.frameLocator("iframe");
			await expect(frame.getByRole("heading", { level: 1, name: "Statsify only runs in its own tab" })).toBeVisible();
			await expect(frame.getByRole("link", { name: "Open Statsify" })).toHaveAttribute("target", "_blank");
			await expect(frame.getByRole("navigation")).toHaveCount(0);
			await page.waitForTimeout(1_000);
			expect(log.requests).toEqual([]);
		} finally {
			evil.close();
		}
	});
});

test.describe("sign-in", () => {
	test("asks Spotify only for the permissions Statsify uses, with PKCE and no secret", async ({ page }) => {
		await offline(page);
		let authorize: URL | null = null;
		await page.route("https://accounts.spotify.com/authorize**", (route) => {
			authorize = new URL(route.request().url());
			return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Spotify</title>" });
		});
		await withClientId(page);
		await page.goto("/");
		await page.getByRole("button", { name: "Connect Spotify" }).first().click();
		await expect.poll(() => authorize?.searchParams.get("scope") ?? "").not.toBe("");
		const url = authorize as unknown as URL;
		const scopes = url.searchParams.get("scope")!.split(" ");
		for (const unused of ["user-read-playback-position", "user-follow-modify", "ugc-image-upload"])
			expect(scopes).not.toContain(unused);
		for (const used of [
			// Saving instant playlists, and adding a song to your private, collaborative and public playlists.
			"playlist-modify-private",
			"playlist-modify-public",
			// Liking songs.
			"user-library-modify",
			"user-top-read",
			"user-read-recently-played",
			"user-modify-playback-state",
			// Spotify's Web Playback SDK refuses a token without both.
			"streaming",
			"user-read-email",
		])
			expect(scopes).toContain(used);
		expect(url.searchParams.get("code_challenge_method")).toBe("S256");
		expect(url.searchParams.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/);
		expect(url.searchParams.get("state")).toMatch(/^[A-Za-z0-9]{32}$/);
		expect([...url.searchParams.keys()].sort()).toEqual([
			"client_id",
			"code_challenge",
			"code_challenge_method",
			"redirect_uri",
			"response_type",
			"scope",
			"state",
		]);
	});

	test("the desktop app doesn't ask for in-browser playback, which it can't do", async ({ page }) => {
		await offline(page);
		const desktop = await fakeDesktop(page);
		await withClientId(page);
		await page.goto("/");
		await page.getByRole("button", { name: "Connect Spotify" }).first().click();
		const opened = async () => (await openedUrls(desktop))[0] ?? "";
		await expect.poll(opened).toMatch(/^https:\/\/accounts\.spotify\.com\/authorize\?/);
		const scopes = new URL(await opened()).searchParams.get("scope")!.split(" ");
		expect(scopes).not.toContain("streaming");
		expect(scopes).not.toContain("user-read-email");
		expect(scopes).toContain("user-modify-playback-state");
		expect(await desktop.unknown()).toEqual([]);
	});

	test("the developer log's system info never shows a sign-in code or state, even on a failed sign-in", async ({
		page,
	}) => {
		await offline(page);
		await withClientId(page);
		await page.goto("/callback?code=AQDsecretCode123&state=secretState456");
		await expect(page.getByRole("heading", { name: /sign-in didn't finish/i })).toBeVisible();
		await page.keyboard.press("Control+Shift+L");
		const dialog = page.getByRole("dialog", { name: "Developer log" });
		await dialog.getByRole("radio", { name: "System" }).click();
		await expect(dialog.getByText("Route", { exact: true })).toBeVisible();
		const shown = await dialog.innerText();
		expect(shown).toContain("/callback?code=•••&state=•••");
		expect(shown).not.toMatch(/AQDsecretCode123|secretState456/);
		await dialog.getByRole("radio", { name: /^All/ }).click();
		expect(await dialog.innerText()).not.toMatch(/AQDsecretCode123|secretState456/);
	});
});

test.describe("developer log", () => {
	test("the system info people paste into bug reports names no one: not the account, not a device", async ({ page }) => {
		await mockSpotify(page, { devices: [{ id: "d1", name: "Sam Example's MacBook Pro", type: "Computer", is_active: true }] });
		await page.goto("/now-playing");
		await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
		await expect(page.getByText("Sam Example's MacBook Pro").first()).toBeAttached();
		await page.keyboard.press("Control+Shift+L");
		const dialog = page.getByRole("dialog", { name: "Developer log" });
		await dialog.getByRole("radio", { name: "System" }).click();
		await expect(dialog.getByText(/^(playing|paused) · .+ · on a computer$/)).toBeVisible();
		expect(await dialog.innerText()).not.toMatch(/Sam Example|Test User/);
	});
});

test.describe("instant playlists", () => {
	test("a double click saves one new private playlist, and nothing else in the library is touched", async ({
		page,
	}) => {
		const errors = trackErrors(page);
		const log = await mockSpotify(page, { scope: "user-top-read playlist-modify-private", hostile: true });
		await page.goto("/streams?range=24h");
		const group = page.getByRole("group", { name: "Top songs as a playlist" });
		await expect(group).toBeVisible({ timeout: 20_000 });
		await group.getByRole("button", { name: /^Save to Spotify/ }).dblclick();
		await expect(page.getByText(/^Saved “Top songs · .+” to your Spotify$/)).toBeVisible();
		await page.waitForTimeout(500);
		expect(log.created).toHaveLength(1);
		// Spotify's names for songs, artists and playlists stay out of both.
		expect(log.created[0]).toMatchObject({
			description: "Made with Statsify from your listening history.",
			public: false,
		});
		expect(log.created[0].name).toMatch(/^Top songs · [\w ,·–-]+$/);
		const writes = log.requests.filter((r) => r.method !== "GET" && !r.path.startsWith("/me/player"));
		expect(writes.map((r) => `${r.method} ${r.path}`)).toEqual([
			"POST /me/playlists",
			`POST /playlists/${log.created[0].id}/items`,
		]);
		expect(errors).toEqual([]);
	});
});

test.describe("tampered local storage", () => {
	test("corrupted local storage doesn't crash the app", async ({ page }) => {
		const errors = trackErrors(page);
		await page.addInitScript(() => {
			localStorage.setItem("ss.settings", "{not json");
			localStorage.setItem("ss.auth", "garbage");
			localStorage.setItem("ss.demo", "maybe");
		});
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1, name: /by the numbers/i })).toBeVisible();
		expect(errors).toEqual([]);
	});

	test("nonsense setting values fall back to safe defaults", async ({ page }) => {
		const errors = trackErrors(page);
		await page.addInitScript(() => {
			localStorage.setItem("ss.demo", "true");
			localStorage.setItem("ss.settings", JSON.stringify({ state: { theme: "hacker", accent: 42, transparency: "yes", transparencyLevel: "lots", motion: null, previewVolume: 99, defaultRange: "forever" }, version: 1 }));
		});
		await page.goto("/top/tracks");
		await expect(page.getByRole("heading", { level: 1, name: /top tracks/i })).toBeVisible();
		const html = page.locator("html");
		await expect(html).toHaveAttribute("data-theme", "midnight");
		await expect(html).toHaveAttribute("data-accent", "lime");
		const alpha = await page.evaluate(() => document.documentElement.style.getPropertyValue("--bg-alpha"));
		expect(Number.isFinite(Number(alpha))).toBe(true);
		await page.goto("/settings");
		await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
		expect(errors).toEqual([]);
	});

	test("hostile saved values can't crash pages, pollute objects or break pin moves", async ({ page }) => {
		const errors = trackErrors(page);
		await mockSpotify(page, { settings: { defaultRange: "all_time" } });
		await page.addInitScript(() => {
			if (sessionStorage.getItem("tampered")) return;
			sessionStorage.setItem("tampered", "1");
			// Written by hand, as JSON.stringify drops "__proto__" keys.
			localStorage.setItem(
				"ss.art",
				'{"v":1,"tracks":null,"artists":{"__proto__":{"img":"x"}},"names":{"__proto__":"x","constructor":7}}',
			);
			localStorage.setItem(
				"ss.lyrics-offsets",
				'{"state":{"byTrack":{"__proto__":{"ms":900,"at":1},"constructor":{"ms":"lots"}}},"version":1}',
			);
			localStorage.setItem(
				"ss.playlist-shelf",
				'{"state":{"byAccount":{"__proto__":{"pins":[]},"user:me":{"pins":[{"kind":"playlist","id":"x\\"]y"},{"kind":"playlist","id":"playlist1"}],"folders":[],"labels":{"x\\"]y":{"name":"Quoted pin"},"playlist1":{"name":"Plain pin","image":"javascript:alert(1)"},"__proto__":{"name":"p"}}}}},"version":1}',
			);
			localStorage.setItem(
				"ss.resume",
				`{"state":{"songs":{"__proto__":{"ms":1,"at":${Date.now()}}},"last":{"uri":"spotify:track:track1","contextUri":{"x":1},"positionMs":"far","durationMs":2,"at":${Date.now()},"name":{"x":1}}},"version":0}`,
			);
			localStorage.setItem(
				"ss.accentVars",
				JSON.stringify({
					theme: "midnight",
					vars: { "--accent": "red;}body{display:none", "--accent-x": "url(https://evil.example/x)", color: "#ffffff" },
				}),
			);
			localStorage.setItem("ss.sidebar-open-folders", '{"length":5}');
			const auth = JSON.parse(localStorage.getItem("ss.auth") ?? "{}");
			localStorage.setItem("ss.auth", JSON.stringify({ ...auth, scope: 42 }));
		});
		for (const [path, heading] of [
			["/", /good (morning|afternoon|evening)|up late/i],
			["/top/artists", /your top artists/i],
			["/top/tracks", /your top tracks/i],
			["/insights", /insights/i],
			["/streams", /^streams$/i],
			["/lyrics", /.+/],
		] as const) {
			await page.goto(path);
			await expect(page.getByRole("heading", { level: 1, name: heading }).first(), path).toBeVisible();
		}
		await page.waitForTimeout(1_000);
		expect(
			await page.evaluate(() => ["img", "ms", "at", "pins", "name", "x"].filter((k) => k in Object.prototype)),
		).toEqual([]);
		expect(await page.evaluate(() => document.documentElement.style.cssText)).not.toMatch(/display|evil|url\(/);

		// The pin whose id has a quote in it.
		const pinned = page.getByRole("list", { name: "Pinned" });
		const quoted = pinned.getByRole("link", { name: "Quoted pin" });
		await quoted.focus();
		await page.keyboard.press("Alt+ArrowDown");
		await expect(pinned.getByRole("link")).toHaveText(["Plain pin", "Quoted pin"]);
		await expect(quoted).toBeFocused();
		await expect(pinned.locator('img[src^="javascript:"]')).toHaveCount(0);

		// Saving a playlist reads the stored scope, here a number.
		await page.goto("/streams?range=24h");
		await page
			.getByRole("group", { name: "Top songs as a playlist" })
			.getByRole("button", { name: /^Save to Spotify/ })
			.click();
		await expect(page.getByText(/^Saved “Top songs · .+” to your Spotify$/)).toBeVisible();
		expect(errors).toEqual([]);
	});

	test("hostile values in the layout, colours, New releases' last look and colour cache reach neither the page nor what is saved next", async ({
		page,
	}) => {
		const errors = trackErrors(page);
		await mockSpotify(page, { artistCount: 3, playlistSizes: [5] });
		const deep = "[".repeat(20_000) + "]".repeat(20_000);
		const seeded = {
			// Written by hand, as JSON.stringify drops "__proto__" keys.
			"ss.layout":
				'{"state":{"__proto__":{"start":{"kind":"page","path":"/library"},"nav":{"hidden":["/top"]},"overview":[]},' +
				'"overview":[{"id":"<img src=x onerror=window.__xss=1>","type":"recent"},{"id":"evil","type":"javascript:alert(1)"},' +
				'{"id":"top-tracks","type":"top-tracks","width":"url(x)","options":{"range":"url(javascript:alert(1))","rows":1e9,"__proto__":{"rows":10}}},' +
				'{"id":"playlist-1","type":"playlist","options":{"playlistId":"../../me/player/play","playlistName":"<img src=x onerror=window.__xss=1>"}},' +
				`{"id":"recent","type":"recent","options":{"rows":10,"deep":${deep}}},` +
				Array.from({ length: 80 }, () => '{"id":"recent","type":"recent"}').join(",") +
				'],"nav":{"order":["javascript:alert(1)",5,null,{"x":1},"/settings"],"hidden":["/settings","/insights"],"tabs":["https://evil.example","/","/","/library"]},' +
				'"start":{"kind":"page","path":"javascript:alert(1)"},' +
				`"sections":${deep},"songs":"${"x".repeat(300_000)}",` +
				'"cards":{"__proto__":{"library":{"view":"list"}},"top":{"view":"<b>","size":1}},' +
				'"releases":{"days":"<b>","kinds":"expression(alert(1))","background":"yes"},"future":{"part":1}},"version":1}',
			"ss.colors":
				'{"state":{"__proto__":{"accentFrom":"album"},"accentFrom":"url(x)","tint":"choice","tintColor":"red;}body{display:none",' +
				'"tintStrength":99,"chartFrom":"expression(alert(1))","chartColor":"url(https://evil.example/x)"},"version":1}',
			"ss.releases-seen":
				'{"__proto__":5,"constructor":7,"<img src=x onerror=window.__xss=1>":1,"user:me":"yesterday","demo":-1}',
			"ss.accentVars": JSON.stringify({
				theme: "midnight",
				album: "url(x)",
				vars: {
					"--bg": "#ff0000",
					"--bg-alpha": "0",
					"--surface-1": "url(https://evil.example/x)",
					"--surface-2": "expression(alert(1))",
					"--accent": "#ff0000;}body{display:none",
					"--accent-text": "#000001",
					"--tip-key": "#000000",
					"--evil": "#123456",
					"--heat-9": "#123456",
					"--chart-1": "rgb(1 2 3) url(x)",
					__proto__: "#123456",
				},
			}),
		};
		await page.addInitScript((values) => {
			if (sessionStorage.getItem("tampered")) return;
			sessionStorage.setItem("tampered", "1");
			for (const [key, value] of Object.entries(values)) localStorage.setItem(key, value);
		}, seeded);
		const stored = (key: string) => page.evaluate((k) => localStorage.getItem(k), key);
		const sidebar = page.getByRole("navigation", { name: "Main" });

		await page.goto("/");
		await expect(overviewHeading(page)).toBeVisible();
		await expect(page.getByRole("main").locator('h2[id$="-heading"]').first()).toBeVisible();
		await noSeriousA11y(page, "overview from a hostile layout");
		// Only the variables Statsify sets reach <html>, each with a plain value.
		const style = await page.evaluate(() => {
			const s = document.documentElement.style;
			return Object.fromEntries(Array.from({ length: s.length }, (_, i) => [s.item(i), s.getPropertyValue(s.item(i))]));
		});
		const APP_SETS =
			/^(--(bg-alpha|surface-alpha|glass-blur|ui-zoom|accent(-hover|-ink|-text|-glow|-soft)?|chart-(1|ink)|heat-[1-5]|bg|surface-[123]|border(-strong)?|tip-bg)|font-size)$/;
		expect(Object.keys(style).filter((name) => !APP_SETS.test(name))).toEqual([]);
		expect(Object.values(style).join(" ")).not.toMatch(/url\(|expression|evil|display|;|\}/);
		expect(style["--bg-alpha"]).toBe("1");
		expect(style["--bg"]).not.toBe("#ff0000");
		expect(
			await page.evaluate(() =>
				["start", "nav", "overview", "accentFrom", "rows", "library", "view"].filter((k) => k in Object.prototype),
			),
		).toEqual([]);
		expect(await page.evaluate(() => (window as unknown as { __xss?: unknown }).__xss)).toBeUndefined();
		// Settings can't be hidden.
		await expect(sidebar.getByRole("link", { name: "Settings" })).toBeVisible();
		await expect(sidebar.getByRole("link", { name: "Insights" })).toHaveCount(0);
		await expect(sidebar.getByRole("link", { name: "Streams" })).toBeVisible();
		// Reading writes nothing back.
		for (const key of ["ss.layout", "ss.colors", "ss.releases-seen"])
			expect(await stored(key), key).toBe(seeded[key as keyof typeof seeded]);
		// The colour cache is worked out again.
		const cache = JSON.parse((await stored("ss.accentVars")) ?? "{}") as { vars: Record<string, string>; album?: unknown };
		expect(cache.album).toBeUndefined();
		for (const [name, value] of Object.entries(cache.vars)) {
			expect(name).toMatch(APP_SETS);
			expect(name).not.toBe("--bg-alpha");
			expect(value).toMatch(/^(#[0-9a-f]{6}|rgb\([0-9 ./]+\))$/);
		}

		await page.getByRole("button", { name: "Customise", exact: true }).first().click();
		await page.getByRole("button", { name: "Options for Recently played" }).click();
		await page.getByRole("menuitem", { name: "Move to top" }).click();
		await page.getByRole("region", { name: "Customising Overview" }).getByRole("button", { name: "Done" }).click();
		await page.goto("/settings");
		const layout = page.getByRole("region", { name: "Layout" });
		await layout.getByRole("switch", { name: "Show Streams" }).click();
		await layout.getByRole("combobox", { name: "Open on" }).selectOption({ label: "Library" });
		await page.getByRole("radiogroup", { name: "Tint strength" }).getByRole("radio", { name: "Strong" }).click();
		await page.goto("/releases");
		await expect(page.getByRole("heading", { level: 1, name: "New releases" })).toBeVisible();
		await page.locator("#main").getByLabel("Period").selectOption({ label: "Last 90 days" });
		await expect.poll(() => stored("ss.releases-seen")).not.toBe(seeded["ss.releases-seen"]);

		const written = Object.fromEntries(
			await Promise.all(["ss.layout", "ss.colors", "ss.releases-seen"].map(async (k) => [k, await stored(k)])),
		) as Record<string, string>;
		for (const [key, raw] of Object.entries(written)) expect(raw, key).not.toMatch(/__proto__|constructor|<img|url\(|expression|display|javascript:|evil/);
		expect(JSON.parse(written["ss.colors"])).toEqual({
			state: { accentFrom: "choice", tint: "choice", tintColor: "#4dabf7", tintStrength: 3, chartFrom: "accent", chartColor: "#4dabf7" },
			version: 1,
		});
		expect(Object.keys(JSON.parse(written["ss.releases-seen"]))).toEqual(["user:me"]);
		const state = (JSON.parse(written["ss.layout"]) as { state: Record<string, unknown> }).state;
		// The parts too deep or too long to write back are gone.
		expect(Object.keys(state).sort()).toEqual(["cards", "future", "nav", "overview", "releases", "start"]);
		expect(state.overview).toEqual([
			{ id: "recent", type: "recent", width: "full", options: { rows: 10 } },
			{ id: "top-tracks", type: "top-tracks", width: "full", options: {} },
			{ id: "playlist-1", type: "playlist", width: "full", options: {} },
		]);
		expect(state.nav).toEqual({
			order: ["/", "/top", "/streams", "/recent", "/insights", "/library", "/releases", "/search", "/now-playing", "/import", "/settings"],
			hidden: ["/insights", "/streams"],
			tabs: ["/", "/top", "/search", "/library"],
		});
		expect(state.start).toEqual({ kind: "page", path: "/library" });
		expect(state.releases).toEqual({ days: 90, kinds: "all", background: true });
		// A part nothing has changed stays as stored, as a newer version may have written it. What reads it checks it.
		expect(state.cards).toEqual({ top: { view: "<b>", size: 1 } });
		expect(errors).toEqual([]);
	});
});
