/**
 * Minimal Spotify Web API client: refreshes the token once on 401, honours 429 Retry-After,
 * retries transient failures on reads, and maps well-known player errors to codes the UI can
 * explain. In demo mode every call is answered by the local mock API instead of the network.
 */
import { log } from "../lib/devlog";
import { AuthError, currentSession, getAccessToken, isDemo } from "./auth";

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
		/** For `rate_limited`: how long Spotify asked to wait, in seconds, when it said. */
		public readonly retryAfter: number | null = null,
		/** Spotify's own code for it (`QUOTA_EXCEEDED`...), when it gave one. */
		public readonly reason: string | null = null,
	) {
		super(message);
		this.name = "SpotifyError";
	}
}

export interface RequestOptions {
	method?: "GET" | "POST" | "PUT" | "DELETE";
	query?: Record<string, string | number | boolean | undefined | null>;
	body?: unknown;
	signal?: AbortSignal;
	/**
	 * The session (`currentSession()`) the request belongs to, when it is one of several (pages,
	 * batches): none goes out once that session has ended. By default, the one it is made in.
	 */
	session?: number;
	/**
	 * False for background work that paces itself and waits far longer than Spotify asks after a
	 * 429: the request then fails at once, with the wait, instead of waiting it out to try again.
	 */
	retryRateLimit?: boolean;
	/** For the same work: waits for a turn before each further try too, or a failing Spotify is asked faster than its pace. */
	beforeRetry?: () => Promise<void>;
}

/** A 429's `reason` when the app has used up the requests Spotify allows it, rather than asked too fast. */
export const QUOTA_EXCEEDED = "QUOTA_EXCEEDED";

/** Longest Retry-After worth waiting out; asked to wait longer, the request fails instead. */
const MAX_RETRY_AFTER_S = 30;

/**
 * A request still unanswered after this long fails as a network error: a connection that drops
 * mid-request (Wi-Fi changing, a laptop waking up) can otherwise hang for minutes, with the view
 * that waits for it stuck on its skeleton. It isn't retried here, having waited long enough
 * already; the query layer tries a read once more.
 */
export const REQUEST_TIMEOUT_MS = 20_000;

/** The caller's signal, plus a deadline. */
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

/**
 * The access token. An accounts service out of reach is a network error, and one that fails
 * (5xx, 429) a server error, as from the API itself.
 */
async function bearer(forceRefresh = false): Promise<string> {
	try {
		return await getAccessToken(forceRefresh);
	} catch (err) {
		if (err instanceof AuthError && err.code === "network") throw new SpotifyError(err.message, 0, "network");
		if (err instanceof AuthError && err.code === "unavailable") throw new SpotifyError(err.message, 0, "server");
		throw err;
	}
}

/**
 * Seconds to wait from a Retry-After header (seconds or an HTTP date), 1 without one: the header
 * is only readable where Spotify exposes it to the page (CORS).
 */
function retryAfterSeconds(response: Response): number {
	const header = response.headers.get("Retry-After")?.trim();
	if (!header) return 1;
	const seconds = Number(header);
	if (Number.isFinite(seconds)) return Math.max(0, seconds);
	const date = Date.parse(header);
	return Number.isFinite(date) ? Math.max(0, (date - Date.now()) / 1000) : 1;
}

/**
 * The end of the last short Retry-After, in the session it was given in. Spotify limits the whole
 * app, not one request: while it waits, so does every other request, instead of each one running
 * into its own 429 (which only stretches the limit out).
 */
let quiet = { until: 0, session: -1 };

function holdRequests(seconds: number, session: number) {
	const until = Date.now() + seconds * 1000;
	quiet = { until: quiet.session === session ? Math.max(quiet.until, until) : until, session };
}

/** Asked for a long wait (up to a day, for a used-up quota), requests go out again this often, to see whether it's over. */
const ASK_AGAIN_S = 300;

/** The refusal behind a long wait: until it's time to ask again, every request gets it at once, and none goes out. */
let refused: { error: SpotifyError; until: number; session: number } | null = null;

/** Whether requests are held back now, as Spotify asked. */
export const rateLimited = () => quiet.session === currentSession() && quiet.until > Date.now();

async function waitForQuiet(session: number, signal?: AbortSignal): Promise<void> {
	const ms = quiet.session === session ? quiet.until - Date.now() : 0;
	if (ms > 0) await wait(ms, signal);
}

/** Wait before a retry, giving up as soon as the request is aborted. */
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

/** A path relative to the API root (`next` links arrive absolute) with its query appended. */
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
	// Spotify's answer for an id that can't exist (a mistyped or truncated link): not found, as such.
	if (status === 400 && /invalid (base62 )?id|non existing id/i.test(message)) return "not_found";
	if (status === 404 && /NO_ACTIVE_DEVICE|no active device/i.test(`${reason} ${message}`)) return "no_active_device";
	if (status === 404) return "not_found";
	if (status === 403 && /PREMIUM_REQUIRED|premium/i.test(`${reason} ${message}`)) return "premium_required";
	if (status === 403 && /restrict/i.test(`${reason} ${message}`)) return "restricted";
	if (status === 403) return "forbidden";
	return "bad_request";
}

/** JSON when the body is JSON, the text otherwise, undefined when empty. */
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
	// A proxy's or gateway's HTML error page isn't a message: its status says enough.
	const text = typeof body === "string" && body.length <= 300 && !body.trimStart().startsWith("<") ? body : "";
	const message = typeof error?.message === "string" ? error.message : text || response.statusText;
	const reason = typeof error?.reason === "string" ? error.reason : undefined;
	return new SpotifyError(message || `Spotify error ${response.status}`, response.status, classify(response.status, reason, message), retryAfter, reason ?? null);
}

/** Demo answers never touch the network, so they are logged here for the developer log. */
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
	// Nothing goes out once its session has ended (a retry, the next page or batch): under the
	// next account's token, or in the demo, a write would land there.
	const stillCurrent = () => {
		if (currentSession() !== session) throw new AuthError("Session changed", "cancelled");
	};
	stillCurrent();
	if (isDemo()) return demoCall<T>(fullPath, method, options.body);

	let attempt = 0;
	let refreshed = false;
	for (;;) {
		attempt += 1;
		if (attempt > 1) await options.beforeRetry?.();
		await waitForQuiet(session, options.signal);
		if (refused?.session === session && refused.until > Date.now()) throw refused.error;
		// Before the token: a retry must not refresh the next session's.
		stillCurrent();
		const token = await bearer();
		stillCurrent();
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
			// (Aborted here means the deadline passed.)
			if (method === "GET" && attempt < 3 && !deadline.signal.aborted) {
				await wait(600 * attempt, options.signal);
				continue;
			}
			throw new SpotifyError("Can't reach Spotify. Check your internet connection.", 0, "network");
		} finally {
			deadline.clear();
		}
		// A refresh, a wait (which would hold the next session's requests) or another try would all
		// be for a session that has ended.
		if (!response.ok) stillCurrent();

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
		// Only reads are retried: a write may have been applied before the server failed.
		if (response.status >= 500 && method === "GET" && attempt < 3) {
			await wait(800 * attempt, options.signal);
			continue;
		}
		if (response.status === 204 || response.status === 202) return undefined as T;
		if (!response.ok) throw errorFor(response, body);
		// Text where JSON belongs: a Wi-Fi sign-in page or a proxy answering instead of Spotify, or
		// JSON cut off by a dropped connection. Read as data, it would look like an empty library.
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

interface RawPage<T> {
	items: T[];
	next: string | null;
	total?: number;
	limit?: number;
}

export interface CollectOptions<T> {
	max?: number;
	signal?: AbortSignal;
	/** The session the list belongs to (see `RequestOptions`): by default, the one it is started in. */
	session?: number;
	/**
	 * Pages in flight at once, after the first has given the total. Spotify's pages hold 50 at most,
	 * so a 10,000-song playlist is 200 requests, a minute one at a time; a few at a time stays well
	 * inside the rate limit.
	 */
	concurrency?: number;
	/** The items so far, in order: long lists (playlists with thousands of tracks) render as they arrive. */
	onPage?: (itemsSoFar: number, total: number | null, items: readonly T[]) => void;
}

/**
 * Follow `next` links until `max` items are collected, or, once the first page gives the total of
 * a bounded list, ask for the rest by offset `concurrency` pages at a time (`collectRest`).
 */
export async function collectPages<T>(firstPath: string, options: CollectOptions<T> = {}): Promise<{ items: T[]; total: number | null }> {
	const session = options.session ?? currentSession();
	const max = options.max ?? Number.POSITIVE_INFINITY;
	const items: T[] = [];
	let next: string | null = firstPath;
	let total: number | null = null;
	while (next && items.length < max) {
		const page: RawPage<T> | undefined = await spotify<RawPage<T>>(next, { signal: options.signal, session });
		if (!page || !Array.isArray(page.items)) break;
		const first = items.length === 0;
		items.push(...page.items);
		total = typeof page.total === "number" ? page.total : total;
		options.onPage?.(items.length, total, items);
		// An empty page is the end, whatever `next` says: a `next` that leads back to itself
		// (or on forever) would otherwise keep requesting pages without end.
		if (page.items.length === 0) break;
		next = page.next;
		if (first && next && total !== null && Number.isFinite(max) && (options.concurrency ?? 1) > 1) {
			// Then on by next links, should songs have been added meanwhile.
			next = await collectRest(page, items, Math.min(total, max), session, options);
		}
	}
	return { items: items.slice(0, max), total };
}

function splitLink(link: string): [path: string, params: URLSearchParams] {
	const at = link.indexOf("?");
	return at === -1 ? [link, new URLSearchParams()] : [link.slice(0, at), new URLSearchParams(link.slice(at + 1))];
}

/** How far each page's offset moves on: as Spotify's own `next` link does, else by the page's size. */
function pageStep(first: RawPage<unknown>, nextOffset: number): number {
	if (Number.isSafeInteger(nextOffset) && nextOffset > 0) return nextOffset;
	return typeof first.limit === "number" && first.limit > 0 ? first.limit : first.items.length;
}

/**
 * The pages after `first` up to `end`, asked for by offset a few at a time and added to `items` in
 * order, lined up with the pages Spotify's `next` links would give. Every page stops when the
 * caller does, when one page fails (the list is only any use whole), or when the session ends.
 * Resolves with the last page's `next` link: the list may have grown past `end` meanwhile.
 */
async function collectRest<T>(first: RawPage<T>, items: T[], end: number, session: number, options: CollectOptions<T>): Promise<string | null> {
	const [path, params] = splitLink(first.next ?? "");
	const step = pageStep(first, Number(params.get("offset")));
	const offsets: number[] = [];
	for (let offset = step; offset < end; offset += step) offsets.push(offset);
	const pages: (T[] | undefined)[] = new Array(offsets.length);
	const stop = new AbortController();
	const forward = () => stop.abort(options.signal?.reason);
	if (options.signal?.aborted) forward();
	else options.signal?.addEventListener("abort", forward, { once: true });
	let taken = 0;
	let done = 0;
	let last: RawPage<T> | undefined;
	const worker = async () => {
		while (taken < offsets.length && !stop.signal.aborted) {
			const index = taken++;
			params.set("offset", String(offsets[index]));
			params.set("limit", String(step));
			const page = await spotify<RawPage<T> | undefined>(`${path}?${params}`, { signal: stop.signal, session });
			// The answer may arrive after the session has ended: it belongs to the old account.
			if (currentSession() !== session) throw new AuthError("Session changed", "cancelled");
			pages[index] = Array.isArray(page?.items) ? page.items : [];
			if (index === offsets.length - 1) last = page;
			if (index !== done) continue;
			while (done < pages.length && pages[done]) {
				items.push(...(pages[done] as T[]));
				pages[done] = undefined;
				done++;
			}
			options.onPage?.(Math.min(items.length, end), first.total ?? null, items);
		}
	};
	try {
		await Promise.all(
			Array.from({ length: Math.min(options.concurrency ?? 1, offsets.length) }, () =>
				worker().catch((err: unknown) => {
					stop.abort(err);
					throw err;
				}),
			),
		);
	} finally {
		options.signal?.removeEventListener("abort", forward);
	}
	// Stopped between pages: what arrived is only part of the list, and must not pass for all of it.
	stop.signal.throwIfAborted();
	return typeof last?.next === "string" && last.items?.length ? last.next : null;
}
