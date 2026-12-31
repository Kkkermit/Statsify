import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSettings } from "../settings/store";
import { completeLogin, currentSession, enterDemo, followStoredSession, getAccessToken, hasScope, PLAYLIST_SCOPE, rememberAccount, signOut, takeStoredSession, useAuth } from "./auth";

const CLIENT_ID = "0123456789abcdef0123456789abcdef";

function json(body: unknown, init: ResponseInit = {}) {
	return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" }, ...init });
}

function signIn(expiresInMs = 3_600_000) {
	useAuth.setState({
		status: "signed-in",
		tokens: { accessToken: "access-1", refreshToken: "refresh-1", expiresAt: Date.now() + expiresInMs, scope: "" },
		error: null,
	});
}

beforeEach(() => {
	useSettings.setState({ clientId: CLIENT_ID });
});

afterEach(() => {
	vi.unstubAllGlobals();
	useAuth.setState({ signingIn: false });
	signOut();
});

describe("sign-in and tokens", () => {
	it("rejects a callback whose state doesn't match", async () => {
		localStorage.setItem("ss.auth.pending", JSON.stringify({ verifier: "v", state: "expected", redirectUri: "http://127.0.0.1:5173/callback", createdAt: Date.now() }));
		await expect(completeLogin("http://127.0.0.1:5173/callback?code=abc&state=forged")).rejects.toMatchObject({ code: "state_mismatch" });
	});

	const pend = (state: string, createdAt = Date.now()) =>
		localStorage.setItem("ss.auth.pending", JSON.stringify({ verifier: "v", state, redirectUri: "http://127.0.0.1:5173/callback", createdAt }));

	it("explains a denied consent once state matches", async () => {
		pend("s1");
		await expect(completeLogin("http://127.0.0.1:5173/callback?error=access_denied&state=s1")).rejects.toThrow(/cancelled/);
	});

	it("never shows attacker-supplied error text", async () => {
		pend("s1");
		const err = (await completeLogin("http://127.0.0.1:5173/callback?error=Your%20account%20is%20locked%2C%20call%20us&state=s1").catch((e: unknown) => e)) as Error;
		expect(err.message).not.toMatch(/locked/);
		const forged = (await completeLogin("http://127.0.0.1:5173/callback?error=Call%20this%20number").catch((e: unknown) => e)) as Error;
		expect(forged.message).toMatch(/invalid or has expired/);
	});

	it("keeps the pending sign-in when a forged callback arrives", async () => {
		pend("real");
		await expect(completeLogin("http://127.0.0.1:5173/callback?code=x&state=forged")).rejects.toMatchObject({ code: "state_mismatch" });
		expect(localStorage.getItem("ss.auth.pending")).not.toBeNull();
	});

	it("expires abandoned sign-ins after 10 minutes", async () => {
		pend("old", Date.now() - 11 * 60_000);
		await expect(completeLogin("http://127.0.0.1:5173/callback?code=x&state=old")).rejects.toMatchObject({ code: "state_mismatch" });
		expect(localStorage.getItem("ss.auth.pending")).toBeNull();
	});

	it("a refresh still in flight can't sign the user back in after sign-out", async () => {
		signIn(-1000);
		let respond!: (r: Response) => void;
		vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((r) => (respond = r))));
		const pending = getAccessToken().catch((e: Error) => e);
		signOut();
		respond(json({ access_token: "new", expires_in: 3600 }));
		expect(await pending).toMatchObject({ code: "cancelled" });
		expect(useAuth.getState().status).toBe("signed-out");
		expect(localStorage.getItem("ss.auth")).toBeNull();
	});

	it("a stale refresh failure doesn't sign out the next session", async () => {
		signIn(-1000);
		let respond!: (r: Response) => void;
		vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((r) => (respond = r))));
		const pending = getAccessToken().catch((e: Error) => e);
		enterDemo();
		respond(json({ error: "invalid_grant" }, { status: 400 }));
		await pending;
		expect(useAuth.getState().status).toBe("demo");
	});

	it("signing in again (desktop) leaves the current sign-in in force, and goes on if that one is refused meanwhile", async () => {
		const pending = JSON.stringify({ verifier: "v", state: "s1", redirectUri: "http://127.0.0.1:43821/callback", createdAt: Date.now() });
		/** The token refresh, started just before "Sign in again", answered with `response`. */
		const answeredMeanwhile = async (response: Response) => {
			localStorage.removeItem("ss.auth");
			signIn(-1000);
			let answer: (r: Response) => void = () => undefined;
			vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => (answer = resolve))));
			const token = getAccessToken();
			await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
			localStorage.setItem("ss.auth.pending", pending);
			useAuth.setState({ signingIn: true });
			answer(response);
			return token;
		};
		expect(await answeredMeanwhile(json({ access_token: "access-2", refresh_token: "refresh-2", expires_in: 3600 }))).toBe("access-2");
		expect(useAuth.getState()).toMatchObject({ status: "signed-in", signingIn: true, tokens: { refreshToken: "refresh-2" } });
		expect(JSON.parse(localStorage.getItem("ss.auth") ?? "{}").refreshToken).toBe("refresh-2");

		// Refused, that session is over, but the sign-in can still be completed.
		await expect(answeredMeanwhile(json({ error: "invalid_grant" }, { status: 400 }))).rejects.toMatchObject({ code: "expired" });
		expect(useAuth.getState()).toMatchObject({ status: "signed-out", signingIn: true, tokens: null });
		expect(localStorage.getItem("ss.auth")).toBeNull();
		expect(localStorage.getItem("ss.auth.pending")).toBe(pending);
	});

	it("refuses a pending sign-in whose fields aren't what Statsify wrote, and sends nothing", async () => {
		const fetchMock = vi.fn(async () => json({ access_token: "A", refresh_token: "R", expires_in: 3600 }));
		vi.stubGlobal("fetch", fetchMock);
		for (const tampered of [{ verifier: { x: 1 } }, { redirectUri: ["https://evil.example/callback"] }, { createdAt: "now" }, { verifier: undefined }]) {
			localStorage.setItem("ss.auth.pending", JSON.stringify({ verifier: "v", state: "s1", redirectUri: "http://127.0.0.1:5173/callback", createdAt: Date.now(), ...tampered }));
			await expect(completeLogin("http://127.0.0.1:5173/callback?code=abc&state=s1"), JSON.stringify(tampered)).rejects.toMatchObject({ code: "state_mismatch" });
			expect(localStorage.getItem("ss.auth.pending")).toBeNull();
		}
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("reads stored tokens field by field (a non-text scope can't break the scope check)", async () => {
		localStorage.setItem("ss.auth", JSON.stringify({ accessToken: "A", refreshToken: "R", expiresAt: Date.now() + 3_600_000, scope: 42, extra: "<b>" }));
		vi.resetModules();
		const fresh = await import("./auth");
		expect(fresh.useAuth.getState().status).toBe("signed-in");
		expect(fresh.useAuth.getState().tokens).toEqual({ accessToken: "A", refreshToken: "R", expiresAt: expect.any(Number), scope: "" });
		expect(() => fresh.hasScope(fresh.PLAYLIST_SCOPE)).not.toThrow();
		fresh.signOut();
	});

	it("exchanges the code with the PKCE verifier and stores tokens", async () => {
		localStorage.setItem("ss.auth.pending", JSON.stringify({ verifier: "the-verifier", state: "s1", redirectUri: "http://127.0.0.1:5173/callback", createdAt: Date.now() }));
		const fetchMock = vi.fn(async () => json({ access_token: "A", refresh_token: "R", expires_in: 3600, scope: "user-top-read" }));
		vi.stubGlobal("fetch", fetchMock);
		await completeLogin("http://127.0.0.1:5173/callback?code=abc&state=s1");
		const body = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as URLSearchParams;
		expect(body.get("code_verifier")).toBe("the-verifier");
		expect(body.get("client_id")).toBe(CLIENT_ID);
		expect(body.has("client_secret")).toBe(false);
		expect(useAuth.getState().status).toBe("signed-in");
		expect(useAuth.getState().tokens?.accessToken).toBe("A");
	});

	it("blames Spotify, not the Client ID, when its sign-in service fails the exchange", async () => {
		pend("s1");
		vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>Bad gateway</html>", { status: 502 })));
		const err = (await completeLogin("http://127.0.0.1:5173/callback?code=abc&state=s1").catch((e: unknown) => e)) as Error;
		expect(err).toMatchObject({ code: "unavailable" });
		expect(err.message).not.toMatch(/Client ID/);
	});

	it("says what to do about a code Spotify refuses, not Spotify's words for developers", async () => {
		pend("s1");
		vi.stubGlobal("fetch", vi.fn(async () => json({ error: "invalid_grant", error_description: "Invalid authorization code" }, { status: 400 })));
		await expect(completeLogin("http://127.0.0.1:5173/callback?code=abc&state=s1")).rejects.toMatchObject({
			code: "exchange_failed",
			message: "Spotify didn't accept this sign-in. Please try again.",
		});
	});

	it("shares one refresh between concurrent callers", async () => {
		signIn(10_000);
		const fetchMock = vi.fn(async () => json({ access_token: "fresh", expires_in: 3600 }));
		vi.stubGlobal("fetch", fetchMock);
		const [a, b] = await Promise.all([getAccessToken(), getAccessToken()]);
		expect(a).toBe("fresh");
		expect(b).toBe("fresh");
		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(useAuth.getState().tokens?.refreshToken).toBe("refresh-1");
	});

	it("signs out when the refresh token is revoked", async () => {
		signIn(0);
		vi.stubGlobal("fetch", vi.fn(async () => json({ error: "invalid_grant" }, { status: 400 })));
		await expect(getAccessToken()).rejects.toMatchObject({ code: "expired" });
		expect(useAuth.getState().status).toBe("signed-out");
		expect(useAuth.getState().error).toMatch(/expired/);
	});

	it.each([
		["no network yet (the PC has just started or woken)", () => Promise.reject(new TypeError("Failed to fetch"))],
		["Spotify's accounts service failing", () => Promise.resolve(json({ error: "server_error" }, { status: 503 }))],
	])("stays signed in when a refresh fails for %s", async (_, answer) => {
		signIn(-60_000);
		localStorage.setItem("ss.auth", JSON.stringify(useAuth.getState().tokens));
		vi.stubGlobal("fetch", vi.fn(answer));
		await expect(getAccessToken()).rejects.toThrow();
		expect(useAuth.getState()).toMatchObject({ status: "signed-in", error: null, tokens: { refreshToken: "refresh-1" } });
		expect(localStorage.getItem("ss.auth")).toContain("refresh-1");
	});

	it("uses the token for its last minute when it can't be renewed yet, unless Spotify has refused it", async () => {
		signIn(30_000);
		vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
		await expect(getAccessToken()).resolves.toBe("access-1");
		await expect(getAccessToken(true)).rejects.toMatchObject({ code: "network" });
	});

	it("asks a failing accounts service less and less often, not once for every request", async () => {
		vi.useFakeTimers();
		try {
			signIn(-60_000);
			const fetchMock = vi.fn(async () => json({ error: "server_error" }, { status: 503 }));
			vi.stubGlobal("fetch", fetchMock);
			const refused: Promise<void>[] = [];
			for (let t = 0; t < 60_000; t += 250) {
				refused.push(expect(getAccessToken()).rejects.toMatchObject({ code: "unavailable" }));
				await vi.advanceTimersByTimeAsync(250);
			}
			// Every 4 seconds or so, once it has gone on for a while.
			expect(fetchMock.mock.calls.length).toBeLessThan(20);
			// None still waits: the last answer was for all of them.
			await vi.advanceTimersByTimeAsync(5_000);
			await Promise.all(refused);
			fetchMock.mockImplementation(async () => json({ access_token: "fresh", expires_in: 3600 }));
			// Try again, pressed before it's time to ask, waits for that instead of failing at once.
			const again = expect(getAccessToken()).resolves.toBe("fresh");
			await vi.advanceTimersByTimeAsync(5_000);
			await again;
		} finally {
			vi.useRealTimers();
		}
	});

	it("waits as long as the accounts service asks after a 429, and never holds up the next sign-in", async () => {
		vi.useFakeTimers();
		try {
			signIn(-60_000);
			const fetchMock = vi.fn(async () => json({}, { status: 429, headers: { "Retry-After": "20" } }));
			vi.stubGlobal("fetch", fetchMock);
			await expect(getAccessToken()).rejects.toMatchObject({ code: "unavailable" });
			await vi.advanceTimersByTimeAsync(14_000);
			await expect(getAccessToken()).rejects.toMatchObject({ code: "unavailable" });
			// Nearly over, it's waited out.
			await vi.advanceTimersByTimeAsync(4_000);
			const last = expect(getAccessToken()).rejects.toMatchObject({ code: "unavailable" });
			await vi.advanceTimersByTimeAsync(1_900);
			expect(fetchMock).toHaveBeenCalledTimes(1);
			await vi.advanceTimersByTimeAsync(200);
			expect(fetchMock).toHaveBeenCalledTimes(2);
			await last;
			signOut();
			signIn(-60_000);
			fetchMock.mockImplementation(async () => json({ access_token: "fresh", expires_in: 3600 }));
			await expect(getAccessToken()).resolves.toBe("fresh");
		} finally {
			vi.useRealTimers();
		}
	});

	it("remembers which account the sign-in is, through refreshes, but not from an earlier session's answer", async () => {
		signIn(-60_000);
		rememberAccount("someone-else", currentSession() - 1);
		expect(useAuth.getState().tokens?.account).toBeUndefined();
		rememberAccount("me", currentSession());
		expect(useAuth.getState().tokens?.account).toBe("me");
		expect(JSON.parse(localStorage.getItem("ss.auth") ?? "{}").account).toBe("me");
		vi.stubGlobal("fetch", vi.fn(async () => json({ access_token: "access-2", refresh_token: "refresh-2", expires_in: 3600 })));
		await getAccessToken();
		expect(useAuth.getState().tokens).toMatchObject({ refreshToken: "refresh-2", account: "me" });
		localStorage.setItem("ss.auth", JSON.stringify({ accessToken: "a", refreshToken: "r", expiresAt: Date.now() + 3_600_000, scope: "", login: "L9", account: { id: "x" } }));
		followStoredSession(false);
		expect(useAuth.getState().tokens?.account).toBeUndefined();
	});

	it("takes the sign-in put back before the first render without starting a new session", async () => {
		const { useResume } = await import("../player/resume");
		signOut();
		const session = currentSession();
		useResume.setState({ songs: { "spotify:track:a": { ms: 60_000, at: Date.now() } } });
		localStorage.setItem("ss.auth", JSON.stringify({ accessToken: "a", refreshToken: "r2", expiresAt: Date.now() + 3_600_000, scope: "", login: "L1" }));
		takeStoredSession();
		expect(useAuth.getState()).toMatchObject({ status: "signed-in", error: null, tokens: { refreshToken: "r2" } });
		expect(currentSession()).toBe(session);
		// Where songs stopped isn't cleared, as it is when someone else signs in.
		expect(Object.keys(useResume.getState().songs)).toEqual(["spotify:track:a"]);
	});

	it("takes a sign-in put back on desktop start-up, and a sign-out, without blaming another tab", () => {
		signOut();
		localStorage.setItem("ss.auth", JSON.stringify({ accessToken: "a", refreshToken: "r2", expiresAt: Date.now() + 3_600_000, scope: "", login: "L1" }));
		followStoredSession(false);
		expect(useAuth.getState()).toMatchObject({ status: "signed-in", error: null, tokens: { refreshToken: "r2" } });
		localStorage.removeItem("ss.auth");
		followStoredSession(false);
		expect(useAuth.getState()).toMatchObject({ status: "signed-out", error: null, tokens: null });
	});

	it("knows when a sign-in predates the permission", () => {
		const signInWith = (scope: string) => useAuth.setState({ status: "signed-in", tokens: { accessToken: "a", refreshToken: "r", expiresAt: Date.now() + 3_600_000, scope }, error: null });
		signInWith("user-top-read user-read-private");
		expect(hasScope(PLAYLIST_SCOPE)).toBe(false);
		signInWith(`user-top-read ${PLAYLIST_SCOPE}`);
		expect(hasScope(PLAYLIST_SCOPE)).toBe(true);
		// Not recorded: Spotify's 403 will say.
		signInWith("");
		expect(hasScope(PLAYLIST_SCOPE)).toBe(true);
		signOut();
		expect(hasScope(PLAYLIST_SCOPE)).toBe(false);
	});
});

describe("tabs that share a sign-in", () => {
	const tokens = (n: number, login = "L1", expiresInMs = 3_600_000) => ({ accessToken: `access-${n}`, refreshToken: `refresh-${n}`, expiresAt: Date.now() + expiresInMs, scope: "", login });
	const signedInWith = (t: ReturnType<typeof tokens>) => {
		localStorage.setItem("ss.auth", JSON.stringify(t));
		useAuth.setState({ status: "signed-in", tokens: t, error: null });
	};
	const otherTab = (key: string, value: unknown) => {
		if (value === null) localStorage.removeItem(key);
		else localStorage.setItem(key, JSON.stringify(value));
		window.dispatchEvent(new StorageEvent("storage", { key, newValue: value === null ? null : JSON.stringify(value) }));
	};

	it("a sign-out in another tab signs this tab out, and its next refresh can't sign the browser back in", async () => {
		signedInWith(tokens(1));
		const session = currentSession();
		otherTab("ss.auth", null);
		expect(useAuth.getState().status).toBe("signed-out");
		expect(useAuth.getState().tokens).toBeNull();
		expect(currentSession()).not.toBe(session);
		const fetchMock = vi.fn(async () => json({ access_token: "access-9", refresh_token: "refresh-9", expires_in: 3600 }));
		vi.stubGlobal("fetch", fetchMock);
		await expect(getAccessToken(true)).rejects.toMatchObject({ code: "expired" });
		expect(fetchMock).not.toHaveBeenCalled();
		expect(localStorage.getItem("ss.auth")).toBeNull();
	});

	it("takes the same sign-in's refreshed tokens from another tab, in the same session", () => {
		signedInWith(tokens(1));
		const session = currentSession();
		otherTab("ss.auth", tokens(2));
		expect(useAuth.getState()).toMatchObject({ status: "signed-in", tokens: { accessToken: "access-2", refreshToken: "refresh-2" } });
		expect(currentSession()).toBe(session);
	});

	it("another tab signing in as someone else starts a new session here", () => {
		signedInWith(tokens(1));
		const before = useAuth.getState().session;
		otherTab("ss.auth", tokens(5, "L2"));
		expect(useAuth.getState()).toMatchObject({ status: "signed-in", tokens: { accessToken: "access-5" } });
		expect(useAuth.getState().session).not.toBe(before);
	});

	it("follows another tab into and out of the demo", () => {
		signOut();
		otherTab("ss.demo", true);
		expect(useAuth.getState().status).toBe("demo");
		otherTab("ss.demo", null);
		expect(useAuth.getState().status).toBe("signed-out");
	});

	it("a refresh beaten by another tab's refresh carries on with that tab's tokens instead of signing out", async () => {
		signedInWith(tokens(1, "L1", -1000));
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => {
				// The other tab was first, and Spotify rotates refresh tokens: refresh-1 is spent.
				localStorage.setItem("ss.auth", JSON.stringify(tokens(2)));
				return json({ error: "invalid_grant" }, { status: 400 });
			}),
		);
		expect(await getAccessToken()).toBe("access-2");
		expect(useAuth.getState().status).toBe("signed-in");
		expect(useAuth.getState().tokens?.refreshToken).toBe("refresh-2");
	});

	it("refused while another tab's refresh is still on its way, waits for its tokens instead of signing both out", async () => {
		signedInWith(tokens(1, "L1", -1000));
		// Asked for alone (not shared), the lock is this tab's once the other one has stored its tokens.
		const request = vi.fn(async (_name: string, { mode }: LockOptions, held: () => unknown) => {
			if (mode !== "shared") localStorage.setItem("ss.auth", JSON.stringify(tokens(2)));
			return held();
		});
		Object.defineProperty(navigator, "locks", { configurable: true, value: { request } });
		vi.stubGlobal("fetch", vi.fn(async () => json({ error: "invalid_grant" }, { status: 400 })));
		try {
			expect(await getAccessToken()).toBe("access-2");
			expect(useAuth.getState()).toMatchObject({ status: "signed-in", tokens: { refreshToken: "refresh-2" } });
		} finally {
			Reflect.deleteProperty(navigator, "locks");
		}
	});

	it("refused while a tab that never answers holds the lock, signs out rather than wait for it for ever", async () => {
		vi.useFakeTimers();
		signedInWith(tokens(1, "L1", -1000));
		const request = (_name: string, options: { signal?: AbortSignal }, _held: () => unknown) =>
			new Promise((_, reject) => options.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))));
		Object.defineProperty(navigator, "locks", { configurable: true, value: { request } });
		vi.stubGlobal("fetch", vi.fn(async () => json({ error: "invalid_grant" }, { status: 400 })));
		try {
			const outcome = expect(getAccessToken()).rejects.toMatchObject({ code: "expired" });
			await vi.advanceTimersByTimeAsync(25_000);
			expect(useAuth.getState().status).toBe("signed-out");
			await outcome;
		} finally {
			Reflect.deleteProperty(navigator, "locks");
			vi.useRealTimers();
		}
	});

	it("refreshes with a newer refresh token that arrived meanwhile, even when its access token has expired", async () => {
		signedInWith(tokens(1, "L1", -1000));
		const sent: string[] = [];
		vi.stubGlobal(
			"fetch",
			vi.fn(async (_url: string, init: RequestInit) => {
				const used = new URLSearchParams(init.body as string).get("refresh_token") ?? "";
				sent.push(used);
				if (used === "refresh-1") {
					// Put back by the desktop app's saved copy.
					localStorage.setItem("ss.auth", JSON.stringify(tokens(2, "L1", -1000)));
					return json({ error: "invalid_grant" }, { status: 400 });
				}
				return json({ access_token: "access-3", refresh_token: "refresh-3", expires_in: 3600 });
			}),
		);
		expect(await getAccessToken()).toBe("access-3");
		expect(sent).toEqual(["refresh-1", "refresh-2"]);
		expect(useAuth.getState()).toMatchObject({ status: "signed-in", tokens: { refreshToken: "refresh-3" } });
	});

	it("uses a token another tab already refreshed instead of refreshing again", async () => {
		signedInWith(tokens(1, "L1", -1000));
		// Without the event: the browser had frozen this tab.
		localStorage.setItem("ss.auth", JSON.stringify(tokens(2)));
		const fetchMock = vi.fn(async () => json({ error: "invalid_grant" }, { status: 400 }));
		vi.stubGlobal("fetch", fetchMock);
		expect(await getAccessToken()).toBe("access-2");
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("refreshes with the Client ID that issued the tokens, after a new one is saved to sign in with", async () => {
		localStorage.setItem("ss.auth.pending", JSON.stringify({ verifier: "v", state: "s1", redirectUri: "http://127.0.0.1:5173/callback", createdAt: Date.now() }));
		const fetchMock = vi.fn(async () => json({ access_token: "A", refresh_token: "R", expires_in: 3600 }));
		vi.stubGlobal("fetch", fetchMock);
		await completeLogin("http://127.0.0.1:5173/callback?code=abc&state=s1");
		// Saved on the set-up page, for a sign-in that is never finished.
		useSettings.setState({ clientId: "f".repeat(32) });
		await getAccessToken(true);
		const body = (fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1].body as URLSearchParams;
		expect(body.get("grant_type")).toBe("refresh_token");
		expect(body.get("client_id")).toBe(CLIENT_ID);
		expect(JSON.parse(localStorage.getItem("ss.auth") ?? "{}").clientId).toBe(CLIENT_ID);
	});

	it("keeps the sign-in it belongs to through a refresh", async () => {
		signedInWith(tokens(1, "L1", 0));
		vi.stubGlobal("fetch", vi.fn(async () => json({ access_token: "access-3", refresh_token: "refresh-3", expires_in: 3600 })));
		await getAccessToken();
		expect(JSON.parse(localStorage.getItem("ss.auth") ?? "{}")).toMatchObject({ refreshToken: "refresh-3", login: "L1" });
	});
});
