import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSettings } from "../settings/store";
import { followStoredSession, signOut, useAuth } from "./auth";
import { buildPath, REQUEST_TIMEOUT_MS, spotify, SpotifyError } from "./client";

function json(body: unknown, init: ResponseInit = {}) {
	return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" }, ...init });
}

/** `promise`, or a "still waiting" failure after `ms`. */
function within<T>(ms: number, promise: Promise<T>): Promise<T> {
	return Promise.race([promise, new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`still waiting after ${ms} ms`)), ms))]);
}

const tokens = (n: number, expiresInMs = 3_600_000) => ({ accessToken: `access-${n}`, refreshToken: `refresh-${n}`, expiresAt: Date.now() + expiresInMs, scope: "", login: `L${n}` });

function signIn(expiresInMs = 3_600_000) {
	useAuth.setState({ status: "signed-in", tokens: tokens(1, expiresInMs), error: null });
}

beforeEach(() => {
	useSettings.setState({ clientId: "0123456789abcdef0123456789abcdef" });
});

afterEach(() => {
	vi.unstubAllGlobals();
	signOut();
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

	it("gives up on what Spotify goes on refusing while it accepts everything else", async () => {
		vi.useFakeTimers();
		try {
			signIn();
			const fetchMock = vi.fn(async (url: string) => (url.includes("/me/top/") ? new Response("", { status: 429, headers: { "Retry-After": "1" } }) : json({ ok: true })));
			vi.stubGlobal("fetch", fetchMock);
			const failed = vi.fn();
			spotify("/me/top/artists").catch(failed);
			for (let s = 0; s < 60; s++) {
				if (s % 5 === 0) void spotify("/me/player", { urgency: "now" });
				await vi.advanceTimersByTimeAsync(1_000);
			}
			expect(failed).toHaveBeenCalledWith(expect.objectContaining({ code: "rate_limited" }));
			expect(fetchMock.mock.calls.filter(([url]) => url.includes("/me/top/"))).toHaveLength(6);
		} finally {
			vi.useRealTimers();
		}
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

	/** Like a dropped connection. */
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
			// JSON cut off half-way is asked for again too.
			fetchMock.mockImplementationOnce(async () => new Response('{"items":[{"id":', { status: 200 })).mockImplementationOnce(async () => json({ items: [] }));
			const retried = spotify("/me/top/tracks");
			await vi.advanceTimersByTimeAsync(1000);
			await expect(retried).resolves.toEqual({ items: [] });
		} finally {
			vi.useRealTimers();
		}
	});
});

describe("requests out while another account signs in", () => {
	const switchAccounts = (expiresInMs?: number) => {
		localStorage.setItem("ss.auth", JSON.stringify(tokens(5, expiresInMs)));
		followStoredSession();
	};

	it("a write waiting out a 429 isn't sent with the token of an account that signed in meanwhile", async () => {
		signIn();
		const fetchMock = vi.fn(async () => {
			switchAccounts();
			return new Response("", { status: 429, headers: { "Retry-After": "0" } });
		});
		vi.stubGlobal("fetch", fetchMock);
		await expect(spotify("/me/library", { method: "PUT", query: { uris: "spotify:track:x" } })).rejects.toMatchObject({ code: "cancelled" });
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it("a write waiting its turn when another account signs in is never sent, nor that account's token refreshed for it", async () => {
		vi.useFakeTimers();
		try {
			signIn();
			const sent: string[] = [];
			const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
				if (new URL(String(url)).host === "accounts.spotify.com") {
					sent.push("refresh");
					return json({ access_token: "access-9", refresh_token: "refresh-9", expires_in: 3600 });
				}
				sent.push(`${init?.method} ${(init?.headers as Record<string, string>).Authorization}`);
				return sent.length === 1 ? new Response("", { status: 429, headers: { "Retry-After": "1" } }) : json({ ok: true });
			});
			vi.stubGlobal("fetch", fetchMock);
			const like = spotify("/me/library", { method: "PUT", query: { uris: "spotify:track:x" } }).catch((e: unknown) => e);
			await vi.advanceTimersByTimeAsync(500);
			switchAccounts(-1000);
			await vi.advanceTimersByTimeAsync(1000);
			expect(sent).toEqual(["PUT Bearer access-1"]);
			expect(await like).toMatchObject({ code: "cancelled" });
		} finally {
			vi.useRealTimers();
		}
	});

	it("a request told to wait just as another account signs in gives up at once, and the next account's requests don't wait for it", async () => {
		signIn();
		const fetchMock = vi
			.fn()
			.mockImplementationOnce(async () => {
				switchAccounts();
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
			signIn();
			let answerFirst: (response: Response) => void = () => undefined;
			const fetchMock = vi
				.fn()
				.mockImplementationOnce(() => new Promise<Response>((resolve) => (answerFirst = resolve)))
				.mockImplementationOnce(async () => new Response("", { status: 429, headers: { "Retry-After": "2" } }))
				.mockImplementation(async () => json({ ok: true }));
			vi.stubGlobal("fetch", fetchMock);
			const stale = spotify("/me/top/tracks").catch((e: unknown) => e);
			await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
			switchAccounts();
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
		signIn();
		const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
			if (new URL(String(url)).host === "accounts.spotify.com") return json({ access_token: "access-9", refresh_token: "refresh-9", expires_in: 3600 });
			switchAccounts();
			return json({ error: { status: 401, message: "The access token expired" } }, { status: 401 });
		});
		vi.stubGlobal("fetch", fetchMock);
		await expect(spotify("/me")).rejects.toMatchObject({ code: "cancelled" });
		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(useAuth.getState().tokens?.refreshToken).toBe("refresh-5");
	});

	it("a read tried again after a dropped connection doesn't refresh the token of an account that signed in meanwhile", async () => {
		signIn();
		const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
			if (new URL(String(url)).host === "accounts.spotify.com") return json({ access_token: "access-9", refresh_token: "refresh-9", expires_in: 3600 });
			switchAccounts(-1000);
			throw new TypeError("Failed to fetch");
		});
		vi.stubGlobal("fetch", fetchMock);
		await expect(spotify("/me")).rejects.toMatchObject({ code: "cancelled" });
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});
});

describe("a token Spotify refuses (401)", () => {
	const isRefresh = (url: unknown) => new URL(String(url)).host === "accounts.spotify.com";
	const refreshes = (fetchMock: ReturnType<typeof vi.fn>) => fetchMock.mock.calls.filter(([url]) => isRefresh(url)).length;
	const spotifyThat = (accepts: (token: string) => boolean) => {
		let n = 1;
		const fetchMock = vi.fn(async (url: unknown, init?: RequestInit) => {
			await new Promise((resolve) => setTimeout(resolve, 5));
			if (isRefresh(url)) return json({ access_token: `renewed-${++n}`, expires_in: 3600 });
			const token = String((init?.headers as Record<string, string>).Authorization).replace("Bearer ", "");
			return accepts(token) ? json({ ok: true }) : json({ error: { status: 401, message: "The access token expired" } }, { status: 401 });
		});
		vi.stubGlobal("fetch", fetchMock);
		return fetchMock;
	};

	it("is renewed once for all the requests refused with it", async () => {
		signIn();
		const fetchMock = spotifyThat((token) => token !== "access-1");
		await Promise.all(Array.from({ length: 5 }, (_, i) => spotify(`/artists/${i}`)));
		expect(refreshes(fetchMock)).toBe(1);
	});

	it("isn't renewed over and over when Spotify refuses the new one too", async () => {
		signIn();
		const fetchMock = spotifyThat(() => false);
		for (let i = 0; i < 6; i++) await expect(spotify(`/artists/${i}`)).rejects.toMatchObject({ code: "unauthorized" });
		expect(refreshes(fetchMock)).toBeLessThanOrEqual(2);
	});
});

describe("reads tried again after a server error", () => {
	it("don't all come back at the same moment", async () => {
		vi.useFakeTimers();
		try {
			signIn();
			const times: number[] = [];
			vi.stubGlobal(
				"fetch",
				vi.fn(async () => {
					times.push(performance.now());
					return json({ error: { status: 503, message: "Service unavailable" } }, { status: 503 });
				}),
			);
			const all = Promise.allSettled(Array.from({ length: 6 }, (_, i) => spotify(`/artists/${i}`)));
			await vi.advanceTimersByTimeAsync(10_000);
			await all;
			expect(times).toHaveLength(18);
			expect(new Set(times.slice(6, 12)).size).toBeGreaterThan(3);
		} finally {
			vi.useRealTimers();
		}
	});
});
