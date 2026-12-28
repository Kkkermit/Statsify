/**
 * Spotify Web API client: refreshes the token once on 401, waits out short 429s, retries reads and
 * maps errors to codes the UI can explain. In demo mode `demo/api.ts` answers every call.
 */
import { log } from "../lib/devlog";
import { assertSession, AuthError, currentSession, getAccessToken, isDemo } from "./auth";

const API_BASE = "https://api.spotify.com/v1";

export type SpotifyErrorCode =
	| "unauthorized"
	| "forbidden"
	| "premium_required"
	| "no_active_device"
	| "not_found"
	| "rate_limited"
	| "bad_request"
	| "server"
	| "network"
	| "restricted";

export class SpotifyError extends Error {
	constructor(
		message: string,
		public readonly status: number,
		public readonly code: SpotifyErrorCode,
		/** For `rate_limited`: seconds Spotify asked to wait. */
		public readonly retryAfter: number | null = null,
		/** Spotify's own code for it, such as `QUOTA_EXCEEDED`. */
		public readonly reason: string | null = null,
	) {
		super(message);
		this.name = "SpotifyError";
	}
}

interface RequestOptions {
	method?: "GET" | "POST" | "PUT" | "DELETE";
	query?: Record<string, string | number | boolean | undefined | null>;
	body?: unknown;
	signal?: AbortSignal;
	/** The session it belongs to (by default, the current one): nothing goes out once that has ended. */
	session?: number;
	/** False for background work that paces itself: a 429 fails at once instead of being waited out here. */
	retryRateLimit?: boolean;
	/** Waits for that work's next turn, so retries keep to its pace too. */
	beforeRetry?: () => Promise<void>;
}

/** Whether Spotify refused a page size (`limit`), as Development Mode does with sizes others may use. */
export const isLimitRefused = (err: unknown): boolean => err instanceof SpotifyError && err.status === 400 && /limit/i.test(err.message);

/** A 429's `reason` when the app's quota is used up, which can take most of a day to come back. */
export const QUOTA_EXCEEDED = "QUOTA_EXCEEDED";

/** Asked to wait longer than this, a request fails instead. */
const MAX_RETRY_AFTER_S = 30;

/** A dropped connection (Wi-Fi changing, a laptop waking up) can otherwise hang for minutes. */
export const REQUEST_TIMEOUT_MS = 20_000;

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

/** Seconds or an HTTP date; 1 when Spotify doesn't expose the header to the page (CORS). */
function retryAfterSeconds(response: Response): number {
	const header = response.headers.get("Retry-After")?.trim();
	if (!header) return 1;
	const seconds = Number(header);
	if (Number.isFinite(seconds)) return Math.max(0, seconds);
	const date = Date.parse(header);
	return Number.isFinite(date) ? Math.max(0, (date - Date.now()) / 1000) : 1;
}

/**
 * The end of the last short Retry-After, in the session it was given in. Spotify limits the app as a
 * whole, so every request waits for it: running into more 429s stretches the limit out.
 */
let hold = { until: 0, session: -1 };

function holdRequests(seconds: number, session: number) {
	const until = Date.now() + seconds * 1000;
	hold = { until: hold.session === session ? Math.max(hold.until, until) : until, session };
}

/** After a long wait was asked for (up to a day), how often a request goes out to see whether it's over. */
const ASK_AGAIN_S = 300;

/** The refusal behind a long wait, which every request gets at once until it's time to ask again. */
let refused: { error: SpotifyError; until: number; session: number } | null = null;

/** Whether requests are being held back, as Spotify asked. */
export const rateLimited = () => hold.session === currentSession() && hold.until > Date.now();

async function waitOutRateLimit(session: number, signal?: AbortSignal): Promise<void> {
	const ms = hold.session === session ? hold.until - Date.now() : 0;
	if (ms > 0) await wait(ms, signal);
}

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

export async function spotify<T = unknown>(path: string, options: RequestOptions = {}): Promise<T> {
	const fullPath = buildPath(path, options.query);
	const method = options.method ?? "GET";
	const session = options.session ?? currentSession();
	// Under the next account's token, or in the demo, a write would land there.
	assertSession(session);
	if (isDemo()) return demoCall<T>(fullPath, method, options.body);

	let attempt = 0;
	let refreshed = false;
	for (;;) {
		attempt += 1;
		if (attempt > 1) await options.beforeRetry?.();
		await waitOutRateLimit(session, options.signal);
		if (refused?.session === session && refused.until > Date.now()) throw refused.error;
		// Before the token: a retry must not refresh the next session's.
		assertSession(session);
		const token = await bearer();
		assertSession(session);
		let response: Response;
		let body: unknown;
		const deadline = withDeadline(options.signal);
		try {
			response = await fetch(`${API_BASE}${fullPath}`, {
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
			// (Aborted here means that the deadline passed.)
			if (method === "GET" && attempt < 3 && !deadline.signal.aborted) {
				await wait(600 * attempt, options.signal);
				continue;
			}
			throw new SpotifyError("Can't reach Spotify. Check your internet connection.", 0, "network");
		} finally {
			deadline.clear();
		}
		if (!response.ok) assertSession(session);

		if (response.status === 401 && !refreshed) {
			refreshed = true;
			await bearer(true);
			continue;
		}
		if (response.status === 429) {
			const seconds = retryAfterSeconds(response);
			const error = errorFor(response, body, seconds);
			const long = seconds > MAX_RETRY_AFTER_S || error.reason === QUOTA_EXCEEDED;
			if (attempt < 4 && !long && options.retryRateLimit !== false) {
				holdRequests(seconds, session);
				continue;
			}
			if (long) refused = { error, until: Date.now() + Math.min(Math.max(seconds, MAX_RETRY_AFTER_S), ASK_AGAIN_S) * 1000, session };
			throw error;
		}
		// Only reads: a write may have been applied before the server failed.
		if (response.status >= 500 && method === "GET" && attempt < 3) {
			await wait(800 * attempt, options.signal);
			continue;
		}
		if (response.status === 204 || response.status === 202) return undefined as T;
		if (!response.ok) throw errorFor(response, body);
		// A Wi-Fi sign-in page answering instead of Spotify, or JSON cut off by a dropped connection:
		// read as data, it would look like an empty library.
		if (method === "GET" && typeof body === "string") {
			if (attempt < 3) {
				await wait(600 * attempt, options.signal);
				continue;
			}
			throw new SpotifyError("Spotify's answer didn't arrive intact.", 0, "network");
		}
		return body as T;
	}
}
