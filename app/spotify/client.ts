/**
 * Spotify Web API client: refreshes the token once on 401, waits out short 429s, retries reads and
 * maps errors to codes the UI can explain. Requests go out at the pace of `pace.ts`. In demo mode
 * `demo/api.ts` answers every call.
 */
import { log } from "../lib/devlog";
import { assertSession, AuthError, currentSession, getAccessToken, isDemo, useAuth } from "./auth";
import { takeTurn, type Urgency } from "./pace";
import { SpotifyError, type SpotifyErrorCode } from "./spotifyError";

export { QUOTA_EXCEEDED, SpotifyError, type SpotifyErrorCode } from "./spotifyError";

const API_BASE = "https://api.spotify.com/v1";

interface RequestOptions {
	method?: "GET" | "POST" | "PUT" | "DELETE";
	query?: Record<string, string | number | boolean | undefined | null>;
	body?: unknown;
	signal?: AbortSignal;
	/** The session it belongs to (by default, the current one): nothing goes out once that has ended. */
	session?: number;
	/** What it goes ahead of: by default "page" for a read and "now" for a change. */
	urgency?: Urgency;
	/** False for background work that paces itself: a 429 fails at once instead of being waited out here. */
	retryRateLimit?: boolean;
	/** Waits for that work's next turn, so retries keep to its pace too. */
	beforeRetry?: () => Promise<void>;
}

/** Whether Spotify refused a page size (`limit`), as Development Mode does with sizes others may use. */
export const isLimitRefused = (err: unknown): boolean => err instanceof SpotifyError && err.status === 400 && /limit/i.test(err.message);

/** A dropped connection (Wi-Fi changing, a laptop waking up) can otherwise hang for minutes. */
export const REQUEST_TIMEOUT_MS = 20_000;
/** 429s before a request gives up: Spotify can go on refusing one kind while it accepts the rest. */
const MOST_REFUSALS = 6;

function withDeadline(signal: AbortSignal | undefined): { signal: AbortSignal; clear: () => void } {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(new DOMException("Spotify didn't answer in time.", "TimeoutError")), REQUEST_TIMEOUT_MS);
	const forward = () => controller.abort(signal?.reason);
	if (signal?.aborted) forward();
	else signal?.addEventListener("abort", forward, { once: true });
	return {
		signal: controller.signal,
		clear: () => {
			clearTimeout(timer);
			signal?.removeEventListener("abort", forward);
		},
	};
}

/** The access token, with the accounts service's failures as the API's own. */
async function bearer(forceRefresh = false): Promise<string> {
	try {
		return await getAccessToken(forceRefresh);
	} catch (err) {
		if (err instanceof AuthError && err.code === "network") throw new SpotifyError(err.message, 0, "network");
		if (err instanceof AuthError && err.code === "unavailable") throw new SpotifyError(err.message, 0, "server");
		throw err;
	}
}

/** After a 401, how soon a token Spotify has just renewed isn't renewed again. */
const RENEW_EVERY_MS = 60_000;

/** The last token renewed after a 401, and when. */
let renewed = { token: "", at: Number.NEGATIVE_INFINITY };

/** After a 401 for `refused`: whether there's a newer token to try. */
async function renew(refused: string): Promise<boolean> {
	// Of several requests refused together, the first to hear so renewed it for all.
	if (useAuth.getState().tokens?.accessToken !== refused) return true;
	if (renewed.token === refused && performance.now() - renewed.at < RENEW_EVERY_MS) return false;
	renewed = { token: await bearer(true), at: performance.now() };
	return true;
}

/** Seconds or an HTTP date; null when Spotify doesn't expose the header to the page (CORS). */
function retryAfterSeconds(response: Response): number | null {
	const header = response.headers.get("Retry-After")?.trim();
	if (!header) return null;
	const seconds = Number(header);
	if (Number.isFinite(seconds)) return Math.max(0, seconds);
	const date = Date.parse(header);
	return Number.isFinite(date) ? Math.max(0, (date - Date.now()) / 1000) : null;
}

/** A little sooner or later, so that what failed together isn't tried again together. */
const roughly = (ms: number) => ms * (0.8 + Math.random() * 0.4);

function wait(ms: number, signal?: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) {
			reject(signal.reason);
			return;
		}
		const onAbort = () => {
			clearTimeout(timer);
			reject(signal?.reason);
		};
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, ms);
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}

/** A path relative to the API root (`next` links arrive absolute), with its query appended. */
export function buildPath(path: string, query?: RequestOptions["query"]): string {
	const clean = path.startsWith(API_BASE) ? path.slice(API_BASE.length) : path;
	if (!query) return clean;
	const params = new URLSearchParams();
	for (const [k, v] of Object.entries(query)) {
		if (v !== undefined && v !== null && v !== "") params.set(k, String(v));
	}
	const qs = params.toString();
	if (!qs) return clean;
	return clean.includes("?") ? `${clean}&${qs}` : `${clean}?${qs}`;
}

function classify(status: number, reason: string | undefined, message: string): SpotifyErrorCode {
	if (status === 401) return "unauthorized";
	if (status === 429) return "rate_limited";
	if (status >= 500) return "server";
	// How Spotify answers for an id that can't exist (a mistyped or cut-off link).
	if (status === 400 && /invalid (base62 )?id|non existing id/i.test(message)) return "not_found";
	if (status === 404 && /NO_ACTIVE_DEVICE|no active device/i.test(`${reason} ${message}`)) return "no_active_device";
	if (status === 404) return "not_found";
	if (status === 403 && /PREMIUM_REQUIRED|premium/i.test(`${reason} ${message}`)) return "premium_required";
	if (status === 403 && /restrict/i.test(`${reason} ${message}`)) return "restricted";
	if (status === 403) return "forbidden";
	return "bad_request";
}

/** Parsed JSON, the text when it isn't JSON, or undefined when empty. */
async function readBody(response: Response): Promise<unknown> {
	const text = await response.text();
	if (!text) return undefined;
	try {
		return JSON.parse(text);
	} catch {
		return text;
	}
}

function errorFor(response: Response, body: unknown, retryAfter: number | null = null): SpotifyError {
	const error = typeof body === "object" && body !== null ? (body as { error?: { message?: unknown; reason?: unknown } }).error : undefined;
	// A gateway's HTML error page isn't a message.
	const text = typeof body === "string" && body.length <= 300 && !body.trimStart().startsWith("<") ? body : "";
	const message = typeof error?.message === "string" ? error.message : text || response.statusText;
	const reason = typeof error?.reason === "string" ? error.reason : undefined;
	return new SpotifyError(message || `Spotify error ${response.status}`, response.status, classify(response.status, reason, message), retryAfter, reason ?? null);
}

/** Demo calls never reach `fetch`, which the developer log records, so they log themselves. */
async function demoCall<T>(path: string, method: string, body: unknown): Promise<T> {
	const { demoRequest } = await import("./demo/api");
	const started = performance.now();
	const entry = { kind: "api", source: "spotify (demo)", method, url: path } as const;
	try {
		const result = await demoRequest<T>(path, method, body);
		log({ ...entry, message: `${method} ${path} → 200`, status: 200, ok: true, ms: Math.round(performance.now() - started), data: { request: { body }, response: { body: result } } });
		return result;
	} catch (err) {
		const status = err instanceof SpotifyError ? err.status : "error";
		log({ ...entry, message: `${method} ${path} → ${status}`, status, ok: false, ms: Math.round(performance.now() - started), data: { request: { body }, error: err } });
		throw err;
	}
}

interface Answer {
	response: Response;
	body: unknown;
	/** What it was asked with. */
	token: string;
	/** For a 429, and whether it's worth waiting out. */
	limited?: { error: SpotifyError; again: boolean };
}

/** Sends a request in its turn. Without an answer: whether the connection failed, or the deadline passed. */
async function send(path: string, method: string, session: number, options: RequestOptions): Promise<Answer | "failed" | "timeout"> {
	const reads = method === "GET";
	const turn = await takeTurn(options.urgency ?? (reads ? "page" : "now"), session, options.signal, !reads);
	try {
		// Before the token: a retry must not refresh the next session's.
		assertSession(session);
		const token = await bearer();
		assertSession(session);
		const deadline = withDeadline(options.signal);
		let response: Response;
		let body: unknown;
		try {
			response = await fetch(`${API_BASE}${path}`, {
				method,
				signal: deadline.signal,
				headers: {
					Authorization: `Bearer ${token}`,
					...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
				},
				body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
			});
			// Under the same deadline: a stalled connection can hang while the body arrives, too.
			body = response.status === 204 || response.status === 202 ? undefined : await readBody(response);
		} catch (err) {
			if (options.signal?.aborted) throw err;
			return deadline.signal.aborted ? "timeout" : "failed";
		} finally {
			deadline.clear();
		}
		if (!response.ok) assertSession(session);
		if (response.status !== 429) {
			turn.accepted();
			return { response, body, token };
		}
		const error = errorFor(response, body, retryAfterSeconds(response));
		return { response, body, token, limited: { error, again: turn.refused(error) } };
	} finally {
		turn.over();
	}
}

export async function spotify<T = unknown>(path: string, options: RequestOptions = {}): Promise<T> {
	const fullPath = buildPath(path, options.query);
	const method = options.method ?? "GET";
	const session = options.session ?? currentSession();
	// Under the next account's token, or in the demo, a write would land there.
	assertSession(session);
	if (isDemo()) return demoCall<T>(fullPath, method, options.body);

	let failures = 0;
	/** Waits before the next try, or says there's none: a read gets three, a write (which may have been applied) one. */
	const tryAgain = async (ms: number): Promise<boolean> => {
		if (method !== "GET" || ++failures > 2) return false;
		await wait(roughly(ms * failures), options.signal);
		return true;
	};
	let refreshed = false;
	let refusals = 0;
	for (let first = true; ; first = false) {
		if (!first) {
			await options.beforeRetry?.();
			assertSession(session);
		}
		const answer = await send(fullPath, method, session, options);
		if (typeof answer === "string") {
			if (answer === "failed" && (await tryAgain(600))) continue;
			throw new SpotifyError("Can't reach Spotify. Check your internet connection.", 0, "network");
		}
		const { response, body, limited } = answer;
		if (limited) {
			if (limited.again && options.retryRateLimit !== false && ++refusals < MOST_REFUSALS) continue;
			throw limited.error;
		}
		if (response.status === 401 && !refreshed) {
			refreshed = true;
			if (await renew(answer.token)) continue;
		}
		if (response.status >= 500 && (await tryAgain(800))) continue;
		if (response.status === 204 || response.status === 202) return undefined as T;
		if (!response.ok) throw errorFor(response, body);
		// A Wi-Fi sign-in page answering instead of Spotify, or JSON cut off by a dropped connection:
		// read as data, it would look like an empty library.
		if (method === "GET" && typeof body === "string") {
			if (await tryAgain(600)) continue;
			throw new SpotifyError("Spotify's answer didn't arrive intact.", 0, "network");
		}
		return body as T;
	}
}
