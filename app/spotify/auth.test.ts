import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSettings } from "../settings/store";
import { completeLogin, currentSession, enterDemo, followStoredSession, getAccessToken, rememberAccount, signOut, takeStoredSession, useAuth } from "./auth";
import { buildPath, collectPages, REQUEST_TIMEOUT_MS, spotify, SpotifyError } from "./client";
import * as N from "./normalize";
import { base64Url, codeChallenge, randomString } from "./pkce";

const CLIENT_ID = "0123456789abcdef0123456789abcdef";

function json(body: unknown, init: ResponseInit = {}) {
	return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" }, ...init });
}

/** `promise`, or a "still waiting" failure after `ms`. */
function within<T>(ms: number, promise: Promise<T>): Promise<T> {
	return Promise.race([promise, new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`still waiting after ${ms} ms`)), ms))]);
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
	signOut();
});

describe("PKCE", () => {
	it("matches the RFC 7636 test vector", async () => {
		expect(await codeChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
	});

	it("generates verifiers from the unreserved character set", () => {
		const v = randomString(128);
		expect(v).toHaveLength(128);
		expect(v).toMatch(/^[A-Za-z0-9\-._~]+$/);
	});

	it("base64url-encodes without padding", () => {
		expect(base64Url(new Uint8Array([251, 255]).buffer)).toBe("-_8");
	});
});

describe("auth", () => {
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

	it("a refresh answered while signing in again (desktop) leaves that sign-in waiting, renewed or refused", async () => {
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
			useAuth.setState({ status: "signing-in" });
			answer(response);
			return token;
		};
		expect(await answeredMeanwhile(json({ access_token: "access-2", refresh_token: "refresh-2", expires_in: 3600 }))).toBe("access-2");
		expect(useAuth.getState()).toMatchObject({ status: "signing-in", tokens: { refreshToken: "refresh-2" } });
		expect(JSON.parse(localStorage.getItem("ss.auth") ?? "{}").refreshToken).toBe("refresh-2");

		// Refused, there's no session left to go back to, but the sign-in can still be completed.
		await expect(answeredMeanwhile(json({ error: "invalid_grant" }, { status: 400 }))).rejects.toMatchObject({ code: "expired" });
		expect(useAuth.getState()).toMatchObject({ status: "signing-in", tokens: null });
		expect(localStorage.getItem("ss.auth")).toBeNull();
		expect(localStorage.getItem("ss.auth.pending")).toBe(pending);
	});

	it("only accepts known-safe external links", async () => {
		const { isSafeExternalUrl } = await import("../lib/platform");
		expect(isSafeExternalUrl("https://open.spotify.com/track/abc")).toBe(true);
		expect(isSafeExternalUrl("spotify:track:4uLU6hMCjMI75M1A2tKUQC")).toBe(true);
		expect(isSafeExternalUrl("spotify:")).toBe(true);
		for (const bad of ["javascript:alert(1)", "data:text/html,x", "file:///etc/passwd", "http://example.com", "spotify:track:a b", "  javascript:alert(1)", "vbscript:x"]) {
			expect(isSafeExternalUrl(bad), bad).toBe(false);
		}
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

	it("shares one refresh between concurrent callers", async () => {
		signIn(10_000); // inside the 60 s refresh window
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
		// Storage may hold anything: an account that isn't a sane id is left out.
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
		// Where songs stopped, put back with it, isn't cleared as if someone else had signed in.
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
});

describe("auth across tabs", () => {
	const tokens = (n: number, login = "L1", expiresInMs = 3_600_000) => ({ accessToken: `access-${n}`, refreshToken: `refresh-${n}`, expiresAt: Date.now() + expiresInMs, scope: "", login });
	/** This tab signed in with `t`, as stored. */
	const signedInWith = (t: ReturnType<typeof tokens>) => {
		localStorage.setItem("ss.auth", JSON.stringify(t));
		useAuth.setState({ status: "signed-in", tokens: t, error: null });
	};
	/** What another tab does to storage: the change, then the event this tab gets. */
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
				// The other tab's refresh with the same token got there first; Spotify rotates refresh
				// tokens, so refresh-1 is spent by the time this one arrives.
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
		// Every tab holds the lock (shared) until its refresh is answered: asked for alone, it is this
		// tab's once the other one has stored its tokens.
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
					// The desktop app's saved copy, read late, put back the sign-in's newer tokens.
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
		// This tab missed the storage event (the browser had frozen it).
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
		// A new ID is saved (on the setup page) and that sign-in is never finished.
		useSettings.setState({ clientId: "f".repeat(32) });
		await getAccessToken(true);
		const body = (fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1].body as URLSearchParams;
		expect(body.get("grant_type")).toBe("refresh_token");
		expect(body.get("client_id")).toBe(CLIENT_ID);
		expect(JSON.parse(localStorage.getItem("ss.auth") ?? "{}").clientId).toBe(CLIENT_ID);
	});

	it("a write waiting out a 429 isn't sent with the token of an account that signed in meanwhile", async () => {
		signedInWith(tokens(1));
		const fetchMock = vi.fn(async () => {
			otherTab("ss.auth", tokens(5, "L2"));
			return new Response("", { status: 429, headers: { "Retry-After": "0" } });
		});
		vi.stubGlobal("fetch", fetchMock);
		await expect(spotify("/me/library", { method: "PUT", query: { uris: "spotify:track:x" } })).rejects.toMatchObject({ code: "cancelled" });
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it("a request told to wait just as another account signs in gives up at once, and the next account's requests don't wait for it", async () => {
		signedInWith(tokens(1));
		const fetchMock = vi
			.fn()
			.mockImplementationOnce(async () => {
				otherTab("ss.auth", tokens(5, "L2"));
				return new Response("", { status: 429, headers: { "Retry-After": "20" } });
			})
			.mockImplementation(async () => json({ ok: true }));
		vi.stubGlobal("fetch", fetchMock);
		await expect(within(500, spotify("/me/top/tracks"))).rejects.toMatchObject({ code: "cancelled" });
		await expect(within(500, spotify("/me"))).resolves.toEqual({ ok: true });
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it("a wait Spotify asks of the previous account's request doesn't lift the one it asked of the next account", async () => {
		vi.useFakeTimers();
		try {
			signedInWith(tokens(1));
			let answerFirst: (response: Response) => void = () => undefined;
			const fetchMock = vi
				.fn()
				.mockImplementationOnce(() => new Promise<Response>((resolve) => (answerFirst = resolve)))
				.mockImplementationOnce(async () => new Response("", { status: 429, headers: { "Retry-After": "2" } }))
				.mockImplementation(async () => json({ ok: true }));
			vi.stubGlobal("fetch", fetchMock);
			const stale = spotify("/me/top/tracks").catch((e: unknown) => e);
			await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
			otherTab("ss.auth", tokens(5, "L2"));
			const held = spotify("/me/top/artists");
			await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
			answerFirst(new Response("", { status: 429, headers: { "Retry-After": "0" } }));
			await vi.advanceTimersByTimeAsync(10);
			const next = spotify("/me");
			await vi.advanceTimersByTimeAsync(1500);
			expect(fetchMock).toHaveBeenCalledTimes(2);
			await vi.advanceTimersByTimeAsync(600);
			await expect(Promise.all([held, next])).resolves.toEqual([{ ok: true }, { ok: true }]);
			expect(await stale).toMatchObject({ code: "cancelled" });
		} finally {
			vi.useRealTimers();
		}
	});

	it("a 401 answered after another account signed in doesn't refresh that account's token", async () => {
		signedInWith(tokens(1));
		const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
			if (new URL(String(url)).host === "accounts.spotify.com") return json({ access_token: "access-9", refresh_token: "refresh-9", expires_in: 3600 });
			otherTab("ss.auth", tokens(5, "L2"));
			return json({ error: { status: 401, message: "The access token expired" } }, { status: 401 });
		});
		vi.stubGlobal("fetch", fetchMock);
		await expect(spotify("/me")).rejects.toMatchObject({ code: "cancelled" });
		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(useAuth.getState().tokens?.refreshToken).toBe("refresh-5");
	});

	it("a read tried again after a dropped connection doesn't refresh the token of an account that signed in meanwhile", async () => {
		signedInWith(tokens(1));
		const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
			if (new URL(String(url)).host === "accounts.spotify.com") return json({ access_token: "access-9", refresh_token: "refresh-9", expires_in: 3600 });
			otherTab("ss.auth", tokens(5, "L2", -1000));
			throw new TypeError("Failed to fetch");
		});
		vi.stubGlobal("fetch", fetchMock);
		await expect(spotify("/me")).rejects.toMatchObject({ code: "cancelled" });
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it("a list being paged stops when another account signs in, instead of reading that account's pages", async () => {
		signedInWith(tokens(1));
		let page = 0;
		const fetchMock = vi.fn(async () => {
			otherTab("ss.auth", tokens(5, "L2"));
			page += 1;
			return json({ items: [page], next: page < 3 ? `https://api.spotify.com/v1/me/tracks?offset=${page}` : null, total: 3 });
		});
		vi.stubGlobal("fetch", fetchMock);
		await expect(collectPages("/me/tracks")).rejects.toMatchObject({ code: "cancelled" });
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it("keeps the sign-in it belongs to through a refresh", async () => {
		signedInWith(tokens(1, "L1", 0));
		vi.stubGlobal("fetch", vi.fn(async () => json({ access_token: "access-3", refresh_token: "refresh-3", expires_in: 3600 })));
		await getAccessToken();
		expect(JSON.parse(localStorage.getItem("ss.auth") ?? "{}")).toMatchObject({ refreshToken: "refresh-3", login: "L1" });
	});
});

describe("API client", () => {
	it("builds paths with only defined query params", () => {
		expect(buildPath("/me/top/tracks", { time_range: "short_term", limit: 50, after: undefined })).toBe("/me/top/tracks?time_range=short_term&limit=50");
		expect(buildPath("https://api.spotify.com/v1/me/tracks?offset=50&limit=50")).toBe("/me/tracks?offset=50&limit=50");
	});

	it("refreshes once on 401 and retries", async () => {
		signIn();
		const fetchMock = vi
			.fn()
			.mockResolvedValueOnce(json({ error: { message: "expired" } }, { status: 401 }))
			.mockResolvedValueOnce(json({ access_token: "new", expires_in: 3600 }))
			.mockResolvedValueOnce(json({ id: "me" }));
		vi.stubGlobal("fetch", fetchMock);
		await expect(spotify("/me")).resolves.toEqual({ id: "me" });
		expect(fetchMock).toHaveBeenCalledTimes(3);
		expect((fetchMock.mock.calls[2][1] as RequestInit).headers).toMatchObject({ Authorization: "Bearer new" });
	});

	it("waits for Retry-After on 429", async () => {
		signIn();
		const fetchMock = vi
			.fn()
			.mockResolvedValueOnce(new Response("", { status: 429, headers: { "Retry-After": "0" } }))
			.mockResolvedValueOnce(json({ ok: true }));
		vi.stubGlobal("fetch", fetchMock);
		await expect(spotify("/me")).resolves.toEqual({ ok: true });
	});

	it("fails at once instead of retrying early when Retry-After is long", async () => {
		signIn();
		const fetchMock = vi.fn(async () => json({ error: { status: 429, message: "API rate limit exceeded" } }, { status: 429, headers: { "Retry-After": "3600" } }));
		vi.stubGlobal("fetch", fetchMock);
		await expect(within(500, spotify("/me"))).rejects.toMatchObject({ code: "rate_limited" });
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it("says how long Spotify asked to wait, as seconds or a date", async () => {
		signIn();
		vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 429, headers: { "Retry-After": "7200" } })));
		expect(await spotify("/me").catch((e: unknown) => e)).toMatchObject({ code: "rate_limited", retryAfter: 7200 });
		signOut();
		signIn();
		const inAnHour = new Date(Date.now() + 3_600_000).toUTCString();
		vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 429, headers: { "Retry-After": inAnHour } })));
		const err = (await spotify("/me").catch((e: unknown) => e)) as SpotifyError;
		expect(err.retryAfter).toBeGreaterThan(3500);
		expect(err.retryAfter).toBeLessThanOrEqual(3600);
	});

	it("sends nothing more for a while when the wait is long or the quota is used up, then asks again", async () => {
		vi.useFakeTimers();
		try {
			signIn();
			const used = { error: { status: 429, message: "Quota exceeded", reason: "QUOTA_EXCEEDED" } };
			const fetchMock = vi.fn(async () => json(used, { status: 429, headers: { "Retry-After": "68167" } }));
			vi.stubGlobal("fetch", fetchMock);
			const usedUp = { code: "rate_limited", reason: "QUOTA_EXCEEDED", retryAfter: 68167 };
			await expect(spotify("/me")).rejects.toMatchObject(usedUp);
			await expect(spotify("/me/player")).rejects.toMatchObject(usedUp);
			expect(fetchMock).toHaveBeenCalledTimes(1);

			await vi.advanceTimersByTimeAsync(5 * 60_000);
			fetchMock.mockResolvedValue(json({ ok: true }));
			await expect(spotify("/me")).resolves.toEqual({ ok: true });
			expect(fetchMock).toHaveBeenCalledTimes(2);
		} finally {
			vi.useRealTimers();
		}
	});

	it("doesn't try a used-up quota again even when Spotify gives no wait, nor hold the next account to it", async () => {
		signIn();
		const fetchMock = vi.fn(async () => json({ error: { status: 429, message: "Quota exceeded", reason: "QUOTA_EXCEEDED" } }, { status: 429 }));
		vi.stubGlobal("fetch", fetchMock);
		await expect(within(500, spotify("/me"))).rejects.toMatchObject({ reason: "QUOTA_EXCEEDED" });
		expect(fetchMock).toHaveBeenCalledTimes(1);
		signOut();
		signIn();
		fetchMock.mockResolvedValue(json({ ok: true }));
		await expect(spotify("/me")).resolves.toEqual({ ok: true });
	});

	it("holds every request while Spotify asks one to wait, rather than letting each run into a 429", async () => {
		vi.useFakeTimers();
		try {
			signIn();
			const fetchMock = vi
				.fn()
				.mockResolvedValueOnce(new Response("", { status: 429, headers: { "Retry-After": "2" } }))
				.mockImplementation(async () => json({ ok: true }));
			vi.stubGlobal("fetch", fetchMock);
			const first = spotify("/me/top/tracks");
			await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
			await vi.advanceTimersByTimeAsync(10);
			const second = spotify("/me/top/artists");
			await vi.advanceTimersByTimeAsync(1500);
			expect(fetchMock).toHaveBeenCalledTimes(1);
			await vi.advanceTimersByTimeAsync(600);
			await expect(Promise.all([first, second])).resolves.toEqual([{ ok: true }, { ok: true }]);
			expect(fetchMock).toHaveBeenCalledTimes(3);
		} finally {
			vi.useRealTimers();
		}
	});

	it("stops waiting to retry as soon as the request is aborted", async () => {
		signIn();
		const fetchMock = vi.fn(async () => new Response("", { status: 429, headers: { "Retry-After": "20" } }));
		vi.stubGlobal("fetch", fetchMock);
		const controller = new AbortController();
		const request = spotify("/me", { signal: controller.signal });
		await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
		controller.abort();
		await expect(within(500, request)).rejects.toMatchObject({ name: "AbortError" });
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	/** Like a dropped connection: no answer, ever, until the request is aborted. */
	const neverAnswers = (_url: unknown, init?: RequestInit) =>
		new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("The operation was aborted.", "AbortError"))));

	it("gives up on a read Spotify never answers instead of waiting forever", async () => {
		vi.useFakeTimers();
		try {
			signIn();
			const fetchMock = vi.fn(neverAnswers);
			vi.stubGlobal("fetch", fetchMock);
			const request = spotify("/me").catch((e: unknown) => e);
			await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS + 100);
			expect(await request).toMatchObject({ code: "network" });
			expect(fetchMock).toHaveBeenCalledTimes(1);
		} finally {
			vi.useRealTimers();
		}
	});

	it("a token refresh that never answers fails as offline, and the next request refreshes again", async () => {
		vi.useFakeTimers();
		try {
			signIn(-1000);
			const fetchMock = vi
				.fn()
				.mockImplementationOnce(neverAnswers)
				.mockResolvedValueOnce(json({ access_token: "new", expires_in: 3600 }))
				.mockResolvedValueOnce(json({ id: "me" }));
			vi.stubGlobal("fetch", fetchMock);
			const first = spotify("/me").catch((e: unknown) => e);
			await vi.advanceTimersByTimeAsync(25_000);
			expect(await first).toMatchObject({ code: "network" });
			await expect(spotify("/me")).resolves.toEqual({ id: "me" });
			expect((fetchMock.mock.calls[2][1] as RequestInit).headers).toMatchObject({ Authorization: "Bearer new" });
		} finally {
			vi.useRealTimers();
		}
	});

	it.each([
		[404, "NO_ACTIVE_DEVICE", "Player command failed: No active device found", "no_active_device"],
		[403, "PREMIUM_REQUIRED", "Player command failed: Premium required", "premium_required"],
		[403, undefined, "Forbidden", "forbidden"],
		[404, undefined, "Resource not found", "not_found"],
	])("maps %i %s to %s", async (status, reason, message, code) => {
		signIn();
		vi.stubGlobal("fetch", vi.fn(async () => json({ error: { status, message, reason } }, { status })));
		const err = (await spotify("/me/player/play", { method: "PUT" }).catch((e: unknown) => e)) as SpotifyError;
		expect(err).toBeInstanceOf(SpotifyError);
		expect(err.code).toBe(code);
	});

	it.each([
		[400, "invalid id", "not_found"],
		[400, "Invalid base62 id", "not_found"],
		[400, "Invalid limit", "bad_request"],
		[405, "Method not allowed", "bad_request"],
		[503, "Service unavailable", "server"],
	])("maps %i %s to %s", async (status, message, code) => {
		signIn();
		vi.stubGlobal("fetch", vi.fn(async () => json({ error: { status, message } }, { status })));
		expect(await spotify("/albums/x", { method: "POST" }).catch((e: unknown) => e)).toMatchObject({ status, code });
	});

	it("a token refresh Spotify fails is Spotify having a problem, not something unexplained", async () => {
		signIn(-1000);
		vi.stubGlobal("fetch", vi.fn(async () => json({ error: "server_error" }, { status: 503 })));
		expect(await spotify("/me").catch((e: unknown) => e)).toMatchObject({ name: "SpotifyError", code: "server" });
		expect(useAuth.getState().status).toBe("signed-in");
	});

	it("treats 204 as an empty result", async () => {
		signIn();
		vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 204 })));
		await expect(spotify("/me/player")).resolves.toBeUndefined();
	});

	it("follows next links across pages", async () => {
		signIn();
		const fetchMock = vi
			.fn()
			.mockResolvedValueOnce(json({ items: [1, 2], next: "https://api.spotify.com/v1/me/tracks?offset=2", total: 3 }))
			.mockResolvedValueOnce(json({ items: [3], next: null, total: 3 }));
		vi.stubGlobal("fetch", fetchMock);
		const progress: number[] = [];
		const { items, total } = await collectPages<number>("/me/tracks", { onPage: (n) => progress.push(n) });
		expect(items).toEqual([1, 2, 3]);
		expect(total).toBe(3);
		expect(progress).toEqual([2, 3]);
		expect(fetchMock.mock.calls[1][0]).toBe("https://api.spotify.com/v1/me/tracks?offset=2");
	});

	it("doesn't take a web page answering instead of Spotify (a Wi-Fi sign-in page) for data", async () => {
		vi.useFakeTimers();
		try {
			signIn();
			const portal = () => new Response("<!doctype html><title>Sign in to Wi-Fi</title>", { status: 200, headers: { "Content-Type": "text/html" } });
			const fetchMock = vi.fn(async () => portal());
			vi.stubGlobal("fetch", fetchMock);
			const request = spotify("/me/top/tracks").catch((e: unknown) => e);
			await vi.advanceTimersByTimeAsync(5000);
			expect(await request).toMatchObject({ code: "network" });
			expect(fetchMock).toHaveBeenCalledTimes(3);
			// JSON cut off mid-way is tried again, and the whole answer is used.
			fetchMock.mockImplementationOnce(async () => new Response('{"items":[{"id":', { status: 200 })).mockImplementationOnce(async () => json({ items: [] }));
			const retried = spotify("/me/top/tracks");
			await vi.advanceTimersByTimeAsync(1000);
			await expect(retried).resolves.toEqual({ items: [] });
		} finally {
			vi.useRealTimers();
		}
	});

	it("stops at an empty page even when its next link leads back to itself", async () => {
		signIn();
		let calls = 0;
		// Gives up on its own after 20 pages, so the test ends either way.
		const fetchMock = vi.fn(async () => json({ items: [], next: ++calls < 20 ? "https://api.spotify.com/v1/me/tracks?offset=0" : null, total: 0 }));
		vi.stubGlobal("fetch", fetchMock);
		await expect(collectPages("/me/tracks", { max: 10_000 })).resolves.toEqual({ items: [], total: 0 });
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it("never sends the token anywhere but the Web API, whatever a next link says", async () => {
		signIn();
		const fetchMock = vi
			.fn()
			.mockResolvedValueOnce(json({ items: [1], next: "https://evil.example/steal?x=1" }))
			.mockResolvedValueOnce(json({ items: [2], next: "//evil.example/steal" }))
			.mockResolvedValueOnce(json({ items: [3], next: "https://api.spotify.com/v1@evil.example/" }))
			.mockResolvedValueOnce(json({ items: [4], next: null }));
		vi.stubGlobal("fetch", fetchMock);
		await collectPages("/me/tracks");
		for (const [url] of fetchMock.mock.calls as [string][]) expect(new URL(url).origin).toBe("https://api.spotify.com");
	});
});

describe("normalisers (Spotify 2026 shapes)", () => {
	const rawTrack = {
		id: "t1",
		type: "track",
		name: "Song",
		uri: "spotify:track:t1",
		duration_ms: 180000,
		explicit: true,
		artists: [{ id: "a1", name: "Artist", uri: "spotify:artist:a1" }],
		album: { id: "al1", name: "Album", release_date: "1999-03-04", images: [{ url: "x", width: 64, height: 64 }] },
	};

	it("lists the queue up to an entry it can't read, so each song's place still counts the skips to it", () => {
		const second = { ...rawTrack, id: "t2", uri: "spotify:track:t2" };
		const q = N.queue({ currently_playing: rawTrack, queue: [second, null, rawTrack] });
		expect(q.upcoming.map((t) => t.uri)).toEqual(["spotify:track:t2"]);
		expect(q.currentUri).toBe("spotify:track:t1");
		expect(N.queue({ queue: Array.from({ length: 20 }, () => rawTrack) }).full).toBe(true);
		expect(N.queue({ queue: "nonsense" })).toEqual({ upcoming: [], currentUri: null, full: false });
	});

	it("keeps the song a relinked one plays in place of, so the player and the queue can be matched", () => {
		const relinked = { ...rawTrack, id: "t9", uri: "spotify:track:t9", linked_from: { id: "t1", uri: "spotify:track:t1", type: "track" } };
		expect(N.track(relinked)?.linkedFromUri).toBe("spotify:track:t1");
		expect(N.track(rawTrack)).not.toHaveProperty("linkedFromUri");
		expect(N.track({ ...rawTrack, linked_from: { uri: 7 } })).not.toHaveProperty("linkedFromUri");
		expect(N.queue({ currently_playing: relinked, queue: [] })).toEqual({ upcoming: [], currentUri: "spotify:track:t9", full: false, currentLinkedFrom: "spotify:track:t1" });
	});

	it("tolerates removed fields (popularity, followers, product)", () => {
		const t = N.track(rawTrack)!;
		expect(t.popularity).toBeNull();
		expect(t.album.releaseYear).toBe(1999);
		expect(N.artist({ id: "a", name: "A" }).followers).toBeNull();
		expect(N.user({ id: "u1", display_name: "U" })).toEqual({ id: "u1", displayName: "U", images: [] });
	});

	it("reads playlist totals from `items` (new) and `tracks` (legacy)", () => {
		expect(N.playlist({ id: "p", name: "P", items: { total: 12 } }).trackCount).toBe(12);
		expect(N.playlist({ id: "p", name: "P", tracks: { total: 7 } }).trackCount).toBe(7);
	});

	it("reads playlist entries from `item` (new) and `track` (legacy)", () => {
		expect(N.playlistItem({ added_at: "2024-01-01T00:00:00Z", item: rawTrack })?.track.id).toBe("t1");
		expect(N.playlistItem({ added_at: null, track: rawTrack })?.track.id).toBe("t1");
		expect(N.playlistItem({ track: null })).toBeNull();
	});

	it("maps podcast episodes to playable items", () => {
		const ep = N.track({ type: "episode", id: "e1", name: "Ep", uri: "spotify:episode:e1", duration_ms: 1000, show: { id: "s1", name: "Show" }, images: [] })!;
		expect(ep.kind).toBe("episode");
		expect(ep.artists[0].name).toBe("Show");
	});

	it("reads what the player refuses from `actions.disallows`, only where Spotify says true", () => {
		const state = (disallows: unknown) => N.playbackState({ is_playing: true, item: rawTrack, actions: { disallows } });
		expect(state({ skipping_next: true, seeking: true, toggling_shuffle: false, interrupting_playback: true })?.disallows).toEqual({ next: true, seek: true });
		expect(state({ resuming: true, skipping_prev: true, toggling_repeat_track: true })?.disallows).toEqual({ resume: true, previous: true, repeatTrack: true });
		expect(state({})).not.toHaveProperty("disallows");
		expect(state("all")).not.toHaveProperty("disallows");
	});

	it("strips HTML from playlist descriptions", () => {
		expect(N.decodeEntities('Chill &amp; <a href="spotify:x">focus</a> &#x27;n&#x27; study')).toBe("Chill & focus 'n' study");
	});

	it("leaves no tag behind in a description, however it is nested or cut off", () => {
		expect(N.decodeEntities("a<scr<script>ipt>alert(1)</script>b")).toBe("aipt>alert(1)b");
		expect(N.decodeEntities("<<script>script>x")).toBe("script>x");
		expect(N.decodeEntities("before <script src=x")).toBe("before");
		for (const raw of ["a<scr<script>ipt>b", "<<script>script>", "x <iframe", "<!--<script>-->"]) expect(N.decodeEntities(raw)).not.toContain("<");
		// Escaped characters are the author's text, so they come back literally.
		expect(N.decodeEntities("Rock &lt;3 &amp; roll")).toBe("Rock <3 & roll");
	});
});
