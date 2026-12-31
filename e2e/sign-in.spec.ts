import { expect, test, type Page } from "@playwright/test";
import { argsOf, fakeDesktop, finishSignIn, openedUrls } from "./fake-desktop";
import {
	box,
	enterDemo,
	historyFile,
	holdAnswers,
	noSeriousA11y,
	openPage,
	overviewHeading,
	playerBar,
	seedLayout,
	seedStorage,
	signOut,
	storedJson,
	toastSaying,
	trackErrors,
} from "./helpers";
import { CLIENT_ID, mockSpotify } from "./mock-spotify";
import { html, json } from "./respond";

const seedClientId = (page: Page) =>
	seedStorage(page, { "ss.settings": { state: { clientId: CLIENT_ID, motion: "reduced" }, version: 2 } });

/** Runs in the page: a sign-in that waits for Spotify's answer with `state`. Saved once per tab. */
function savePendingSignIn(state: string) {
	if (sessionStorage.getItem("pending-seeded")) return;
	sessionStorage.setItem("pending-seeded", "1");
	const pending = {
		verifier: "v".repeat(64),
		state,
		redirectUri: `${location.origin}/callback`,
		createdAt: Date.now(),
	};
	localStorage.setItem("ss.auth.pending", JSON.stringify(pending));
}

async function leaveDemo(page: Page) {
	await page.getByRole("button", { name: "Account" }).click();
	await page.getByRole("menuitem", { name: "Leave demo" }).click();
}

/** Spotify exchanging any code for tokens. Returns what it was sent. */
async function answerSignIn(page: Page) {
	const tokenBodies: URLSearchParams[] = [];
	await page.route("https://accounts.spotify.com/api/token", (route) => {
		tokenBodies.push(new URLSearchParams(route.request().postData() ?? ""));
		return json(route, { access_token: "A1", refresh_token: "R1", expires_in: 3600 });
	});
	await page.route("https://api.spotify.com/v1/**", (route) =>
		json(route, { id: "me", display_name: "New User", items: [] }),
	);
	return tokenBodies;
}

test.describe("callback", () => {
	test("denied consent, forged state and injected text show safe, clear errors", async ({ page }) => {
		await page.addInitScript(savePendingSignIn, "s1");
		await page.goto("/callback?error=access_denied&state=s1");
		await expect(page.getByRole("heading", { name: /sign-in didn't finish/i })).toBeVisible();
		await expect(page.getByText(/cancelled/i)).toBeVisible();
		await page.goto("/callback?code=abc&state=forged");
		await expect(page.getByText(/invalid or has expired/i)).toBeVisible();
		await expect(page.getByRole("link", { name: "Back to start" })).toBeVisible();
		await page.goto("/callback?error=Your%20account%20is%20locked.%20Call%20+1-555-0100");
		await expect(page.getByText(/invalid or has expired/i)).toBeVisible();
		await expect(page.getByText(/555-0100/)).toHaveCount(0);
	});

	test("a valid callback exchanges the code with PKCE and signs in", async ({ page, baseURL }) => {
		const tokenBodies = await answerSignIn(page);
		await seedClientId(page);
		await page.addInitScript(savePendingSignIn, "good-state");
		await page.goto("/callback?code=the-code&state=good-state");
		await expect(page).toHaveURL(`${baseURL}/`);
		expect(tokenBodies[0].get("code_verifier")).toBe("v".repeat(64));
		expect(tokenBodies[0].get("code")).toBe("the-code");
		// Opened again, the same address can't use the code twice.
		await page.goto("/callback?code=the-code&state=good-state");
		await expect(page.getByText(/invalid or has expired/i)).toBeVisible();
	});

	test("signing in on the web lands on the start page", async ({ page, baseURL }) => {
		await answerSignIn(page);
		await seedClientId(page);
		await seedLayout(page, { start: { kind: "page", path: "/top/tracks" } });
		await page.addInitScript(savePendingSignIn, "good-state");
		await page.goto("/callback?code=the-code&state=good-state");
		await expect(page).toHaveURL(`${baseURL}/top/tracks`);
		await expect(page.getByRole("heading", { level: 1, name: "Your top tracks" })).toBeVisible();
	});

	test("Back to Spotify and here again after signing in says the sign-in still works, not that it failed", async ({
		page,
	}) => {
		await mockSpotify(page);
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1, name: /Test$/ })).toBeVisible();
		// Asked again by Back, Spotify approves by itself: a code nobody is waiting for.
		await page.goto("/callback?code=another-code&state=used-before");
		await expect(page.getByRole("heading", { level: 1, name: "You're already signed in" })).toBeVisible();
		await expect(page.getByRole("link", { name: "Check your Client ID" })).toHaveCount(0);
		await page.getByRole("link", { name: "Open Statsify" }).click();
		await expect(page.getByRole("heading", { level: 1, name: /Test$/ })).toBeVisible();
		await page.evaluate(savePendingSignIn, "s1");
		await page.goto("/callback?error=access_denied&state=s1");
		await expect(page.getByRole("alert")).toHaveText(
			"Spotify sign-in was cancelled. You're still signed in as before.",
		);
		await page.getByRole("link", { name: "Open Statsify" }).click();
		await expect(page.getByRole("heading", { level: 1, name: /Test$/ })).toBeVisible();
	});
});

test.describe("the page asked for while signed out", () => {
	const ASKED = "/streams?range=custom&from=2024-01-01&to=2024-02-01#top";
	const promise = (page: Page) => page.getByText("Signing in opens the page you asked for.");
	const connect = (page: Page) => page.getByRole("button", { name: "Connect Spotify" });

	/** Spotify's page, approving at once: back to `/callback` with a code. */
	const approveAtOnce = (page: Page) =>
		page.route("https://accounts.spotify.com/authorize**", (route) => {
			const asked = new URL(route.request().url()).searchParams;
			const back = `${asked.get("redirect_uri")}?code=code&state=${asked.get("state")}`;
			return html(route, `<script>location.replace(${JSON.stringify(back)})</script>`);
		});

	test("opens once signed in, by way of the set-up page and back too", async ({ page, baseURL }) => {
		await answerSignIn(page);
		await approveAtOnce(page);
		await page.goto(ASKED);
		await expect(page).toHaveURL(`${baseURL}/`);
		await expect(promise(page)).toBeVisible();
		await noSeriousA11y(page, "landing with a page asked for");
		// There's no Client ID yet.
		await connect(page).click();
		await expect(page).toHaveURL(`${baseURL}/setup`);
		await page.getByRole("link", { name: "Back" }).click();
		await page.reload();
		await expect(promise(page)).toBeVisible();
		await connect(page).click();
		await page.getByRole("textbox", { name: "Client ID", exact: true }).fill(CLIENT_ID);
		await page.getByRole("button", { name: "Save and sign in" }).click();
		await expect(page).toHaveURL(`${baseURL}${ASKED}`);
		await expect(page.getByText("New User")).toBeVisible();
	});

	test("is still kept when Spotify refuses the first try", async ({ page, baseURL }) => {
		await answerSignIn(page);
		await seedClientId(page);
		await page.goto(ASKED);
		await page.route("https://accounts.spotify.com/authorize**", (route) => {
			const state = new URL(route.request().url()).searchParams.get("state");
			const back = `${baseURL}/callback?error=access_denied&state=${state}`;
			return html(route, `<script>location.replace(${JSON.stringify(back)})</script>`);
		});
		await connect(page).click();
		await page.getByRole("link", { name: "Back to start" }).click();
		await expect(promise(page)).toBeVisible();
		await approveAtOnce(page);
		await connect(page).click();
		await expect(page).toHaveURL(`${baseURL}${ASKED}`);
	});

	test("a session that expired goes back to its page, but not one the user signed out of", async ({ page, baseURL }) => {
		await mockSpotify(page, { expired: true, refresh: "revoked" });
		await approveAtOnce(page);
		await page.goto("/insights?tab=music");
		await expect(page.getByText(/session expired/i)).toBeVisible();
		await expect(promise(page)).toBeVisible();
		await connect(page).click();
		await expect(page).toHaveURL(`${baseURL}/insights?tab=music`);

		await openPage(page, "Settings");
		await signOut(page);
		await expect(connect(page)).toBeVisible();
		await expect(promise(page)).toHaveCount(0);
		await connect(page).click();
		await expect(overviewHeading(page)).toBeVisible();
		await expect(page).toHaveURL(`${baseURL}/`);
	});

	test("signing in again for a permission comes back to the page it was asked on", async ({ page, baseURL }) => {
		const log = await mockSpotify(page, { scope: "user-library-read user-top-read playlist-modify-private" });
		await approveAtOnce(page);
		await page.goto("/playlist/playlist1");
		await playerBar(page).getByRole("button", { name: "Like", exact: true }).click();
		await page.getByRole("button", { name: "Sign in again" }).click();
		await expect.poll(() => log.tokenRequests.map((r) => r.get("grant_type"))).toEqual(["authorization_code"]);
		await expect(page).toHaveURL(`${baseURL}/playlist/playlist1`);
	});

	test("on the desktop opens too, and a tampered sign-in never leaves the app", async ({ page, context, baseURL }) => {
		const desktop = await fakeDesktop(page);
		await mockSpotify(page, { expired: true, refresh: "revoked" });
		await page.goto("/library?q=mix");
		await expect(promise(page)).toBeVisible();
		await connect(page).click();
		await expect.poll(async () => (await openedUrls(desktop)).length).toBe(1);
		await expect(promise(page)).toBeVisible();
		await finishSignIn(desktop);
		await expect(page).toHaveURL(`${baseURL}/library?q=mix`);
		await expect(page.getByRole("heading", { level: 1, name: "Library" })).toBeVisible();

		const web = await context.newPage();
		await answerSignIn(web);
		await seedClientId(web);
		await web.addInitScript(savePendingSignIn, "good-state");
		await web.addInitScript(() => {
			const pending = JSON.parse(localStorage.getItem("ss.auth.pending") ?? "null") as object | null;
			if (pending) localStorage.setItem("ss.auth.pending", JSON.stringify({ ...pending, page: "//evil.example/" }));
		});
		await web.goto("/callback?code=the-code&state=good-state");
		await expect(web).toHaveURL(`${baseURL}/`);
	});
});

test.describe("a wrong Client ID", () => {
	const RIGHT_ID = "fedcba9876543210fedcba9876543210";
	// Exact: the landing page's "Change Client ID" matches otherwise.
	const clientIdField = (page: Page) => page.getByRole("textbox", { name: "Client ID", exact: true });

	/** Spotify shows an error page of its own for a Client ID it doesn't know, and never comes back. */
	async function signedOutWithUnknownId(page: Page) {
		await page.route(/^https:\/\/(?!127\.0\.0\.1)/, (route) => route.abort());
		const authorized: URL[] = [];
		await page.route("https://accounts.spotify.com/authorize**", (route) => {
			authorized.push(new URL(route.request().url()));
			return html(route, "<!doctype html><title>Error</title><p>INVALID_CLIENT: Invalid client</p>");
		});
		await seedClientId(page);
		return authorized;
	}

	test("back from Spotify's error page, the landing page leads to the saved ID, and the new one is used", async ({
		page,
	}) => {
		const authorized = await signedOutWithUnknownId(page);
		await page.goto("/");
		await expect(page.getByText("0123…cdef")).toBeVisible();
		await page.getByRole("button", { name: "Connect Spotify" }).click();
		await expect(page.getByText("INVALID_CLIENT: Invalid client")).toBeVisible();
		expect(authorized[0].searchParams.get("client_id")).toBe(CLIENT_ID);

		await page.goBack();
		const hint = page.getByRole("status").filter({ hasText: "Sign-in didn't finish" });
		await expect(hint).toBeInViewport({ ratio: 1 });
		await expect(hint).toContainText("Invalid redirect URI");
		await noSeriousA11y(page, "landing after a failed sign-in");
		await hint.getByRole("button", { name: "Check your Client ID" }).click();
		await expect(page).toHaveURL(/\/setup$/);
		const field = clientIdField(page);
		await expect(field).toHaveValue(CLIENT_ID);
		await expect(field).toBeFocused();
		// It is selected, so pasting the right one replaces it.
		await page.keyboard.insertText(RIGHT_ID);
		await expect(field).toHaveValue(RIGHT_ID);
		await page.getByRole("button", { name: "Save and sign in" }).click();
		await expect.poll(() => authorized.length).toBe(2);
		expect(authorized[1].searchParams.get("client_id")).toBe(RIGHT_ID);
	});

	test("mashing Connect while Spotify is slow starts one sign-in, and coming back can start another", async ({
		page,
	}) => {
		const authorized = await signedOutWithUnknownId(page);
		await page.goto("/");
		const answer = await holdAnswers(page, "https://accounts.spotify.com/authorize**");
		const { x, y } = await box(page.getByRole("button", { name: "Connect Spotify" }));
		for (let i = 0; i < 6; i++) await page.mouse.click(x + 20, y + 20, { delay: 30 });
		answer();
		await expect(page.getByText("INVALID_CLIENT: Invalid client")).toBeVisible();
		expect(authorized.length).toBe(1);

		await page.goBack();
		await page.getByRole("button", { name: "Connect Spotify" }).click();
		await expect.poll(() => authorized.length).toBe(2);
	});

	test("on the set-up page, Try again signs in with the ID in the field, and says so in view when it can't be right", async ({
		page,
	}) => {
		const authorized = await signedOutWithUnknownId(page);
		await page.goto("/");
		await page.getByRole("button", { name: "Connect Spotify" }).click();
		await expect(page.getByText("INVALID_CLIENT: Invalid client")).toBeVisible();
		await page.goBack();
		await page.getByRole("button", { name: "Check your Client ID" }).click();
		await expect(clientIdField(page)).toBeFocused();
		await page.getByRole("button", { name: "Clear saved ID" }).click();
		await page.getByRole("button", { name: "Try again" }).click();
		await expect(page.getByText(/Paste your Client ID here first/)).toBeInViewport({ ratio: 1 });
		await expect(clientIdField(page)).toBeFocused();
		await page.keyboard.insertText(RIGHT_ID);
		await page.getByRole("button", { name: "Try again" }).click();
		await expect.poll(() => authorized.length).toBe(2);
		expect(authorized[1].searchParams.get("client_id")).toBe(RIGHT_ID);
	});

	test("a Client ID that can't be right is explained in view on a laptop, not below the window's edge", async ({
		page,
	}) => {
		await page.goto("/setup");
		await clientIdField(page).fill('"0123456789abcdef"');
		await page.getByRole("button", { name: "Save and sign in" }).click();
		await expect(page.getByText(/doesn't look right/)).toBeInViewport({ ratio: 1 });
	});

	test("the landing page's Change link edits the ID; Clear and Back leave none saved", async ({ page }) => {
		await signedOutWithUnknownId(page);
		await page.goto("/");
		await page.getByRole("link", { name: "Change Client ID" }).click();
		await expect(page.getByRole("heading", { level: 1, name: "Connect to Spotify" })).toBeVisible();
		await expect(clientIdField(page)).toHaveValue(CLIENT_ID);
		await page.getByRole("button", { name: "Clear saved ID" }).click();
		await expect(clientIdField(page)).toHaveValue("");
		await expect(clientIdField(page)).toBeFocused();
		await page.getByRole("link", { name: "Back" }).click();
		await expect(page.getByRole("heading", { level: 1, name: /by the numbers/i })).toBeVisible();
		await expect(page.getByRole("link", { name: "Change Client ID" })).toHaveCount(0);
		await page.getByRole("button", { name: "Connect Spotify" }).click();
		await expect(page).toHaveURL(/\/setup$/);
	});

	test("desktop: waiting for the browser, Wrong Client ID? stops waiting; a failed sign-in offers to check it", async ({
		page,
	}) => {
		const desktop = await fakeDesktop(page);
		await signedOutWithUnknownId(page);
		await page.goto("/");
		await page.getByRole("button", { name: "Connect Spotify" }).click();
		const waiting = page.getByRole("status").filter({ hasText: "Finish signing in" });
		await expect(waiting).toContainText("0123…cdef");
		await waiting.getByRole("button", { name: "Wrong Client ID?" }).click();
		await expect(page).toHaveURL(/\/setup$/);
		await expect(clientIdField(page)).toBeFocused();
		await expect.poll(async () => (await desktop.calls()).map((c) => c.cmd)).toContain("oauth_cancel");

		await page.keyboard.insertText(RIGHT_ID);
		await page.getByRole("button", { name: "Save and sign in" }).click();
		await expect.poll(async () => (await openedUrls(desktop)).length).toBe(2);
		const second = new URL((await openedUrls(desktop))[1]);
		expect(second.searchParams.get("client_id")).toBe(RIGHT_ID);
		// Cancelled on Spotify's consent screen.
		await desktop.emit("oauth-callback", {
			url: `http://127.0.0.1:43821/callback?error=access_denied&state=${second.searchParams.get("state")}`,
		});
		const alert = page.getByRole("alert").filter({ hasText: "sign-in was cancelled" });
		await expect(alert).toContainText("http://127.0.0.1:43821/callback");
		await alert.getByRole("button", { name: "Check your Client ID" }).click();
		await expect(clientIdField(page)).toBeFocused();
		await expect(clientIdField(page)).toHaveValue(RIGHT_ID);
		expect(await desktop.unknown()).toEqual([]);
	});

	test("desktop: the wait started on the set-up page is in view there, and once cancelled isn't called unfinished", async ({
		page,
	}) => {
		await fakeDesktop(page);
		await signedOutWithUnknownId(page);
		await page.goto("/setup");
		await clientIdField(page).press("Enter");
		const waiting = page.getByRole("status").filter({ hasText: "Finish signing in" });
		await expect(waiting.getByRole("button", { name: "Cancel" })).toBeInViewport({ ratio: 1 });
		await page.getByRole("link", { name: "Back" }).click();
		await waiting.getByRole("button", { name: "Cancel" }).click();
		await expect(page.getByRole("button", { name: "Connect Spotify" })).toBeFocused();
		await expect(page.getByText("Sign-in didn't finish")).toHaveCount(0);
	});

	test("desktop: a port another app has isn't blamed on the Client ID, and Cancel works while waiting for it", async ({
		page,
	}) => {
		const desktop = await fakeDesktop(page);
		await signedOutWithUnknownId(page);
		await page.goto("/");
		await desktop.setFault("oauth_listen", {
			error: "Could not open the sign-in listener on 127.0.0.1:43821. Is another app using that port?",
			times: 1,
		});
		await page.getByRole("button", { name: "Connect Spotify" }).click();
		const alert = page.getByRole("alert").filter({ hasText: "Is another app using that port?" });
		await expect(alert).toBeVisible();
		await expect(alert).not.toContainText("INVALID_CLIENT");
		await expect(alert.getByRole("button", { name: "Check your Client ID" })).toHaveCount(0);

		await desktop.setFault("oauth_listen", { delayMs: 1_000, times: 1 });
		await page.getByRole("button", { name: "Connect Spotify" }).click();
		await page.getByRole("button", { name: "Cancel" }).click();
		await expect(page.getByRole("button", { name: "Connect Spotify" })).toBeVisible();
		const calls = (await desktop.calls()).map((c) => c.cmd);
		expect(calls).toContain("oauth_cancel");
		expect(calls).not.toContain("plugin:opener|open_url");
	});

	test("Spotify's sign-in service failing isn't blamed on the Client ID, on the web or the desktop", async ({
		page,
		context,
	}) => {
		const failing = (target: Page) =>
			target.route("https://accounts.spotify.com/api/token", (route) => json(route, { error: "server_error" }, 503));
		await signedOutWithUnknownId(page);
		await failing(page);
		await page.addInitScript(savePendingSignIn, "s1");
		await page.goto("/callback?code=c1&state=s1");
		await expect(page.getByRole("alert")).toContainText("couldn't finish signing you in just now");
		await expect(page.getByRole("link", { name: "Back to start" })).toBeVisible();
		await expect(page.getByRole("link", { name: "Check your Client ID" })).toHaveCount(0);

		const app = await context.newPage();
		const desktop = await fakeDesktop(app);
		await signedOutWithUnknownId(app);
		await failing(app);
		await app.goto("/");
		await app.getByRole("button", { name: "Connect Spotify" }).click();
		await expect.poll(async () => (await openedUrls(desktop)).length).toBe(1);
		await finishSignIn(desktop);
		const alert = app.getByRole("alert").filter({ hasText: "couldn't finish signing you in just now" });
		await expect(alert).toBeVisible();
		await expect(alert).not.toContainText("INVALID_CLIENT");
		await expect(alert.getByRole("button", { name: "Check your Client ID" })).toHaveCount(0);
	});

	test("desktop: Cancel stops waiting quietly and puts focus back on Connect Spotify", async ({ page }) => {
		const desktop = await fakeDesktop(page);
		await signedOutWithUnknownId(page);
		await page.goto("/");
		await page.getByRole("button", { name: "Connect Spotify" }).click();
		await page.getByRole("button", { name: "Cancel" }).click();
		await expect(page.getByRole("button", { name: "Connect Spotify" }).first()).toBeFocused();
		await expect(page.getByRole("alert")).toHaveCount(0);
		await expect(page.getByText("Sign-in didn't finish")).toHaveCount(0);
		await expect.poll(async () => (await desktop.calls()).map((c) => c.cmd)).toContain("oauth_cancel");
	});
});

test.describe("waiting for Spotify", () => {
	test("the sign-in hint's Dismiss button sits in its corner", async ({ page }) => {
		await seedClientId(page);
		await page.addInitScript(savePendingSignIn, "s1");
		await page.goto("/");
		const hint = page.getByRole("status").filter({ hasText: "Sign-in didn't finish" });
		await expect(hint).toBeVisible();
		const [h, d] = await Promise.all([box(hint), box(hint.getByRole("button", { name: "Dismiss" }))]);
		expect(h.x + h.width - (d.x + d.width)).toBeLessThanOrEqual(12);
		expect(d.y - h.y).toBeLessThanOrEqual(12);
	});

	test("desktop: the wait takes the focus from Connect Spotify and shows Cancel", async ({ page }) => {
		await fakeDesktop(page);
		await seedClientId(page);
		await page.goto("/");
		await page.getByRole("button", { name: "Connect Spotify" }).focus();
		await page.keyboard.press("Enter");
		const waiting = page.getByRole("status").filter({ hasText: "Finish signing in" });
		await expect(waiting).toBeFocused();
		await expect(waiting.getByRole("button", { name: "Cancel" })).toBeInViewport({ ratio: 1 });
		await page.keyboard.press("Tab");
		await expect(waiting.getByRole("button", { name: "Wrong Client ID?" })).toBeFocused();
	});

	test("desktop: opening the demo ends the wait, also while Spotify's answer is on its way", async ({ page }) => {
		const desktop = await fakeDesktop(page);
		await answerSignIn(page);
		await seedClientId(page);
		await page.goto("/");
		const connect = page.getByRole("button", { name: "Connect Spotify" });
		const demo = page.getByRole("button", { name: "Try the demo" });
		await connect.click();
		await expect.poll(async () => (await openedUrls(desktop)).length).toBe(1);
		await demo.click();
		await expect(overviewHeading(page)).toBeVisible();
		await expect.poll(() => argsOf(desktop, "oauth_cancel")).toHaveLength(1);

		await leaveDemo(page);
		// Cancelled, so it isn't called unfinished.
		await expect(connect).toBeVisible();
		await expect(page.getByText("Sign-in didn't finish")).toHaveCount(0);
		const answer = await holdAnswers(page, "https://accounts.spotify.com/api/token");
		await connect.click();
		await expect.poll(async () => (await openedUrls(desktop)).length).toBe(2);
		const exchange = page.waitForRequest("https://accounts.spotify.com/api/token");
		await finishSignIn(desktop);
		await exchange;
		await demo.click();
		await expect(overviewHeading(page)).toBeVisible();
		const answered = page.waitForResponse("https://accounts.spotify.com/api/token");
		answer();
		await answered;
		await expect(page.getByRole("button", { name: "Use my Spotify" })).toBeVisible();
		expect(await storedJson(page, "ss.demo")).toBe(true);
		expect(await page.evaluate(() => localStorage.getItem("ss.auth"))).toBeNull();
	});

	test("desktop: Cancel works while Spotify's answer is on its way, which then signs nobody in", async ({ page }) => {
		const desktop = await fakeDesktop(page);
		await answerSignIn(page);
		await seedClientId(page);
		await page.goto("/");
		const answer = await holdAnswers(page, "https://accounts.spotify.com/api/token");
		await page.getByRole("button", { name: "Connect Spotify" }).click();
		await expect.poll(async () => (await openedUrls(desktop)).length).toBe(1);
		const exchange = page.waitForRequest("https://accounts.spotify.com/api/token");
		await finishSignIn(desktop);
		await exchange;
		await page.getByRole("button", { name: "Cancel" }).click();
		await expect(page.getByRole("button", { name: "Connect Spotify" })).toBeFocused();
		// Signing in again already: the first answer is still not the one being waited for.
		await page.getByRole("button", { name: "Connect Spotify" }).click();
		await expect.poll(async () => (await openedUrls(desktop)).length).toBe(2);
		const answered = page.waitForResponse("https://accounts.spotify.com/api/token");
		answer();
		await answered;
		await finishSignIn(desktop);
		await expect(overviewHeading(page)).toBeVisible();
		expect(await page.evaluate(() => localStorage.getItem("ss.auth.pending"))).toBeNull();
	});

	test("desktop: signing in again leaves the page as it is, whether cancelled, refused or completed", async ({
		page,
		baseURL,
	}) => {
		const desktop = await fakeDesktop(page);
		await mockSpotify(page, { scope: "user-library-read user-top-read playlist-modify-private" });
		await page.goto("/playlist/playlist1?from=here");
		const heading = page.locator("h1", { hasText: "Playlist 2" });
		await expect(heading).toBeVisible();
		await heading.evaluate((h1) => (h1.dataset.asItWas = "true"));
		const heart = playerBar(page).getByRole("button", { name: "Like", exact: true });
		await expect(heart).not.toHaveAttribute("aria-busy", "true");
		const again = async () => {
			await heart.click();
			const dialog = page.getByRole("dialog", { name: "Allow Statsify to like songs" });
			await dialog.getByRole("button", { name: "Sign in again" }).click();
		};
		const wait = page.getByRole("dialog", { name: "Sign in with Spotify" });
		const untouched = async () => {
			await expect(page).toHaveURL(`${baseURL}/playlist/playlist1?from=here`);
			await expect(page.locator("h1[data-as-it-was]")).toBeVisible();
		};

		await again();
		await expect(wait.getByRole("status")).toBeFocused();
		await noSeriousA11y(page, "signing in again");
		await untouched();
		await wait.getByRole("button", { name: "Cancel" }).click();
		await expect(wait).toBeHidden();
		await expect(heart).toBeFocused();
		await untouched();

		await again();
		await expect(wait).toBeVisible();
		// Cancelled any sooner, the browser never opens.
		await expect.poll(async () => (await openedUrls(desktop)).length).toBe(2);
		await page.keyboard.press("Escape");
		await expect(wait).toBeHidden();
		await expect.poll(() => argsOf(desktop, "oauth_cancel")).toHaveLength(2);

		await again();
		await expect.poll(async () => (await openedUrls(desktop)).length).toBe(3);
		const state = new URL((await openedUrls(desktop))[2]).searchParams.get("state");
		await desktop.emit("oauth-callback", {
			url: `http://127.0.0.1:43821/callback?error=access_denied&state=${state}`,
		});
		const failed = page.getByRole("dialog", { name: "Sign-in didn't finish" });
		await expect(failed.getByRole("alert")).toContainText("Spotify sign-in was cancelled.");
		await expect(failed.getByRole("alert")).toBeFocused();
		await untouched();
		await failed.getByRole("button", { name: "Try again" }).click();
		await expect(wait).toBeVisible();
		await expect.poll(async () => (await openedUrls(desktop)).length).toBe(4);
		await finishSignIn(desktop);
		await expect(page.getByRole("dialog")).toHaveCount(0);
		await expect.poll(async () => (await storedJson(page, "ss.auth")).accessToken).not.toBe("access-0");
		await expect(page).toHaveURL(`${baseURL}/playlist/playlist1?from=here`);
		await expect(heading).toBeVisible();
		await expect(page.getByRole("button", { name: "More options for Track 102" })).toBeVisible();
	});

	test("desktop: an import that signing in again cuts short says so", async ({ page }) => {
		const desktop = await fakeDesktop(page);
		await mockSpotify(page, { scope: "user-library-read user-top-read playlist-modify-private" });
		await page.goto("/import");
		await expect.poll(() => argsOf(desktop, "history_load")).toHaveLength(1);
		await holdAnswers(page, "**/import.worker-*.js");
		await page.locator('input[type="file"]').setInputFiles(historyFile(40));
		await expect(page.getByText("Reading your export…")).toBeVisible();
		await playerBar(page).getByRole("button", { name: "Like", exact: true }).click();
		await page.getByRole("button", { name: "Sign in again" }).click();
		await expect.poll(async () => (await openedUrls(desktop)).length).toBe(1);
		await finishSignIn(desktop);
		await expect(toastSaying(page, "Your import was stopped")).toContainText("Add your files again.");
		await expect(page.getByRole("button", { name: "Choose files" })).toBeVisible();
	});

	test("desktop: an import goes on, and says how it ended, while signing in again waits", async ({ page }) => {
		const desktop = await fakeDesktop(page, { faults: { history_apply: { delayMs: 3_000 } } });
		await mockSpotify(page, { scope: "user-library-read user-top-read playlist-modify-private" });
		await page.goto("/import");
		await expect.poll(() => argsOf(desktop, "history_load")).toHaveLength(1);
		await page.locator('input[type="file"]').setInputFiles(historyFile(40));
		const heart = playerBar(page).getByRole("button", { name: "Like", exact: true });
		await heart.click();
		await page.getByRole("button", { name: "Sign in again" }).click();
		const wait = page.getByRole("dialog", { name: "Sign in with Spotify" });
		await expect(wait).toBeVisible();
		await expect(toastSaying(page, /^Imported 40 plays/)).toBeVisible({ timeout: 15_000 });
		await wait.getByRole("button", { name: "Cancel" }).click();
		await expect(page.getByRole("heading", { name: "Import complete" })).toBeVisible();
	});

	test("desktop: signing in from the demo waits over it, and Cancel stays in it", async ({ page, baseURL }) => {
		const desktop = await fakeDesktop(page);
		await answerSignIn(page);
		await seedClientId(page);
		await enterDemo(page, "/insights");
		await page.getByRole("button", { name: "Use my Spotify" }).click();
		const wait = page.getByRole("dialog", { name: "Sign in with Spotify" });
		await wait.getByRole("button", { name: "Cancel" }).click();
		await expect(wait).toBeHidden();
		await expect(page).toHaveURL(`${baseURL}/insights`);
		await expect(page.getByRole("button", { name: "Use my Spotify" })).toBeFocused();

		await page.getByRole("button", { name: "Use my Spotify" }).click();
		await expect.poll(async () => (await openedUrls(desktop)).length).toBe(2);
		await finishSignIn(desktop);
		// An account has none of the demo's playlists, albums and artists.
		await expect(page).toHaveURL(`${baseURL}/`);
		await expect(page.getByText("New User")).toBeVisible();
	});

	test("desktop: a session that expires while signing in again leaves that sign-in to be completed", async ({ page }) => {
		const desktop = await fakeDesktop(page);
		await mockSpotify(page, { scope: "user-library-read", refresh: "revoked" });
		await page.goto("/library");
		await playerBar(page).getByRole("button", { name: "Like", exact: true }).click();
		await page.getByRole("button", { name: "Sign in again" }).click();
		await expect.poll(async () => (await openedUrls(desktop)).length).toBe(1);
		await page.route("https://api.spotify.com/v1/**", (route) => json(route, { error: { status: 401 } }, 401), {
			times: 1,
		});
		const waiting = page.getByRole("status").filter({ hasText: "Finish signing in" });
		await expect(page.getByRole("heading", { level: 1, name: /by the numbers/i })).toBeVisible({ timeout: 15_000 });
		await expect(waiting).toBeVisible();
		await finishSignIn(desktop);
		await expect(page.getByRole("link", { name: "Library" }).first()).toBeVisible();
	});

	test("opening the demo while Spotify's page is still loading stays in the demo", async ({ page, baseURL }) => {
		await seedClientId(page);
		await page.route("https://accounts.spotify.com/authorize**", (route) => html(route, "<p>Spotify</p>"));
		await page.goto("/");
		const answer = await holdAnswers(page, "https://accounts.spotify.com/authorize**");
		const demo = await box(page.getByRole("button", { name: "Explore the demo" }));
		const asked = page.waitForRequest("https://accounts.spotify.com/authorize**");
		const { x, y } = await box(page.getByRole("button", { name: "Connect Spotify" }));
		// The raw mouse: Playwright's own clicks wait for the page to have loaded.
		await page.mouse.click(x + 20, y + 20);
		await asked;
		await page.mouse.click(demo.x + 20, demo.y + 20);
		answer();
		await expect(overviewHeading(page)).toBeVisible();
		await expect(page).toHaveURL(`${baseURL}/`);
		await leaveDemo(page);
		await expect(page.getByRole("button", { name: "Connect Spotify" })).toBeVisible();
		await expect(page.getByText("Sign-in didn't finish")).toHaveCount(0);
	});
});

test.describe("the session", () => {
	test("an expired token is refreshed before use", async ({ page }) => {
		const log = await mockSpotify(page, { expired: true });
		await page.goto("/");
		await expect(overviewHeading(page)).toBeVisible();
		expect(log.tokenRequests[0]?.get("grant_type")).toBe("refresh_token");
		expect(log.tokenRequests[0]?.get("client_id")).toBe(CLIENT_ID);
		expect(log.requests.some((r) => r.auth === "Bearer access-0")).toBe(false);
		const stored = await storedJson(page, "ss.auth");
		expect(stored.refreshToken).toBe("refresh-2");
	});

	test("a revoked session signs out with an explanation", async ({ page }) => {
		await mockSpotify(page, { expired: true, refresh: "revoked" });
		await page.goto("/insights");
		await expect(page.getByRole("heading", { level: 1, name: /by the numbers/i })).toBeVisible();
		await expect(page.getByText(/session expired/i)).toBeVisible();
		expect(await page.evaluate(() => localStorage.getItem("ss.auth"))).toBeNull();
	});

	test("changing the Client ID in Settings asks first, then signs out cleanly", async ({ page }) => {
		const errors = trackErrors(page);
		await mockSpotify(page);
		await page.goto("/settings");
		const field = page.getByRole("textbox", { name: "Spotify Client ID" });
		const form = page.locator("form").filter({ has: field });
		const fresh = "f".repeat(32);
		await field.fill(fresh);
		await form.getByRole("button", { name: "Save" }).click();
		const dialog = page.getByRole("dialog", { name: "Change the Client ID?" });
		await dialog.getByRole("button", { name: "Keep the current ID" }).click();
		await expect(dialog).toBeHidden();
		expect(await page.evaluate(() => localStorage.getItem("ss.auth"))).not.toBeNull();

		await form.getByRole("button", { name: "Save" }).click();
		await dialog.getByRole("button", { name: "Change and sign out" }).click();
		await expect(page.getByText("Client ID changed. Sign in again to use the new one.")).toBeVisible();
		expect(await page.evaluate(() => localStorage.getItem("ss.auth"))).toBeNull();
		expect((await storedJson(page, "ss.settings")).state.clientId).toBe(
			fresh,
		);
		expect(errors).toEqual([]);
	});

	test("a token refresh lost on a dropped connection doesn't freeze the app", async ({ page }) => {
		await page.clock.install();
		await mockSpotify(page, { expired: true });
		let refreshes = 0;
		await page.route("https://accounts.spotify.com/api/token", async (route) => {
			const answered = refreshes++ > 0;
			if (answered) await route.fallback();
		});
		await page.goto("/");
		await expect.poll(() => refreshes).toBe(1);
		// The app gives a token request 20 s to answer.
		await page.clock.fastForward(20_000);
		await expect(page.getByRole("table", { name: "Top tracks this month" })).toBeVisible({ timeout: 15_000 });
		expect(refreshes).toBe(2);
	});

	test("desktop: the tray stops naming the last account's song once it's signed out", async ({ page }) => {
		const desktop = await fakeDesktop(page);
		await mockSpotify(page);
		await page.goto("/");
		const tooltip = async () =>
			(await argsOf<{ text: string }>(desktop, "set_tray_tooltip")).at(-1)?.text;
		await expect.poll(tooltip).toBe("Track 1 · Artist 1");
		await page.getByRole("button", { name: "Sign out" }).first().click();
		await expect(page.getByRole("button", { name: "Connect Spotify" })).toBeVisible();
		await expect.poll(tooltip).toBe("Statsify");
	});
});
