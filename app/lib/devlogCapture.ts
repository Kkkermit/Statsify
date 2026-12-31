/**
 * Feeds the developer log what the app doesn't log itself: console output, uncaught errors, every
 * request, the desktop calls Tauri's library makes, slow code and the connection coming and going.
 */
import { CANCELLED, devlog, log, logCall } from "./devlog";
import { readCapped } from "./readCapped";
import { redactUrl } from "./redact";
import { asRecord } from "./validate";

function describeArgs(args: unknown[]): { message: string; data?: unknown } {
	const parts: string[] = [];
	const extra: unknown[] = [];
	for (const a of args) {
		if (typeof a === "string") parts.push(a);
		else if (a instanceof Error) {
			parts.push(`${a.name}: ${a.message}`);
			extra.push(a);
		} else if (typeof a === "number" || typeof a === "boolean" || a == null) parts.push(String(a));
		else extra.push(a);
	}
	return {
		message: parts.join(" ") || "(object)",
		data: extra.length === 0 ? undefined : extra.length === 1 ? extra[0] : extra,
	};
}

function sourceOf(url: string): string {
	try {
		const host = new URL(url, location.href).hostname;
		if (host === "api.spotify.com") return "spotify";
		if (host === "accounts.spotify.com") return "spotify sign-in";
		if (host === "lrclib.net" || host.endsWith(".lrclib.net")) return "lrclib";
		if (host === location.hostname) return "app";
		return host;
	} catch {
		return "network";
	}
}

/** The most of a response body the log copies. */
const MAX_BODY_CHARS = 512_000;

async function bodyPreview(response: Response): Promise<unknown> {
	const type = response.headers.get("content-type") ?? "";
	const length = Number(response.headers.get("content-length") ?? "0");
	const skip = response.status === 204 || length > MAX_BODY_CHARS || !/json|text/.test(type);
	if (skip) {
		// Left unread, the copy would hold on to everything the caller reads.
		void response.body?.cancel().catch(() => undefined);
		if (response.status === 204 || length > MAX_BODY_CHARS) return length ? `[${length} bytes]` : undefined;
		return type ? `[${type}]` : undefined;
	}
	// Capped as it arrives: reading the copy whole would undo the caller's own size limit.
	const text = await readCapped(response, MAX_BODY_CHARS);
	if (text === null) return `[more than ${MAX_BODY_CHARS.toLocaleString("en")} characters]`;
	return text && parsed(text, type);
}

function parsed(text: string, type: string): unknown {
	if (/json/.test(type)) {
		try {
			return JSON.parse(text);
		} catch {
			// Not JSON after all: kept as text.
		}
	}
	return text;
}

function requestBody(body: BodyInit | null | undefined): unknown {
	if (body == null) return undefined;
	if (typeof body === "string") {
		// Form-encoded, like the sign-in's token request: as fields, its secrets get masked.
		if (!body.startsWith("{") && !body.startsWith("[") && /=/.test(body) && !/\s/.test(body))
			return new URLSearchParams(body);
		return parsed(body, "json");
	}
	if (body instanceof URLSearchParams || body instanceof ArrayBuffer || ArrayBuffer.isView(body)) return body;
	return `[${Object.prototype.toString.call(body).slice(8, -1)}]`;
}

/** The listening history stays out of the log: only how much of it came. */
function withoutPlays(path: string, body: unknown): unknown {
	if (!path.endsWith("/me/player/recently-played")) return body;
	const items = asRecord(body)?.items;
	return Array.isArray(items) ? { items: `[${items.length} plays]` } : body;
}

/**
 * The command of a call to the Rust side, or null for a network request. Tauri sends them over
 * fetch, to http://ipc.localhost/<command> on Windows and ipc://localhost/<command> elsewhere.
 */
export function tauriIpcCommand(url: string): string | null {
	try {
		const u = new URL(url);
		if (u.hostname !== "ipc.localhost" && u.protocol !== "ipc:") return null;
		return decodeURIComponent(u.pathname.replace(/^\//, "")) || null;
	} catch {
		return null;
	}
}

/**
 * Logs the calls the Tauri library makes itself (window, webview and event plugins). The app's own
 * commands pass straight through: `invoke` in platform.ts logs them, with their arguments.
 */
async function logIpcFetch(cmd: string, send: () => Promise<Response>, started: number): Promise<Response> {
	if (!cmd.startsWith("plugin:")) return send();
	const quiet = cmd === "plugin:event|listen" || cmd === "plugin:event|unlisten";
	const entry = { kind: "ipc", source: "desktop", method: cmd } as const;
	try {
		const response = await send();
		const ms = Math.round(performance.now() - started);
		const failed = response.headers.get("Tauri-Response") === "error" || !response.ok;
		if (failed) {
			void response
				.clone()
				.text()
				.catch(() => "")
				.then((text) =>
					log({
						...entry,
						message: `${cmd} → ${text.replace(/^"|"$/g, "") || "error"}`,
						status: "error",
						ok: false,
						ms,
						data: { error: text },
					}),
				);
		} else if (!quiet) log({ ...entry, message: `${cmd} → ok`, status: "ok", ok: true, ms });
		return response;
	} catch (err) {
		log({
			...entry,
			message: `${cmd} → failed`,
			status: "error",
			ok: false,
			ms: Math.round(performance.now() - started),
			data: { error: err },
		});
		throw err;
	}
}

/** Console output still prints; a copy goes in the log. */
function captureConsole(): void {
	const levels = [
		["error", "error"],
		["warn", "warn"],
		["info", "info"],
		["log", "info"],
		["debug", "debug"],
	] as const;
	for (const [method, kind] of levels) {
		const original = console[method].bind(console);
		console[method] = (...args: unknown[]) => {
			original(...args);
			try {
				log({ kind, source: "console", ...describeArgs(args) });
			} catch {
				/* logging must never break the app */
			}
		};
	}
}

function captureErrors(): void {
	window.addEventListener("error", (e) => {
		log({
			kind: "error",
			source: "uncaught",
			message: e.message || "Uncaught error",
			data: { file: e.filename, line: e.lineno, column: e.colno, error: e.error },
		});
	});
	window.addEventListener("unhandledrejection", (e) => {
		const { message, data } = describeArgs([e.reason]);
		log({ kind: "error", source: "promise", message: `Unhandled rejection: ${message}`, data });
	});
}

const nameOf = (err: unknown) => (typeof err === "object" && err !== null && "name" in err ? err.name : undefined);

/** Every fetch attempt, so retries and rate limits show. */
function captureFetch(): void {
	const originalFetch = window.fetch.bind(window);
	window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
		const started = performance.now();
		const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
		const ipc = tauriIpcCommand(url);
		if (ipc) return logIpcFetch(ipc, () => originalFetch(input, init), started);
		const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
		const source = sourceOf(url);
		const name = `${method} ${redactUrl(url)}`;
		const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
		const request = {
			authorization: headers.has("authorization") ? "Bearer ••• (hidden)" : undefined,
			body: requestBody(init?.body),
		};
		const end = logCall({ kind: "api", source, message: name, method, url, data: { request } });
		try {
			const response = await originalFetch(input, init);
			const { status } = response;
			const ms = Math.round(performance.now() - started);
			// LRCLIB's way to say it has no lyrics for a song.
			const ok = response.ok || (source === "lrclib" && status === 404);
			// Read a copy in the background; the caller gets the response untouched.
			void bodyPreview(response.clone())
				.catch(() => "[unreadable]")
				.then((received) =>
					end({
						message: `${name} → ${status}`,
						status,
						ok,
						ms,
						data: {
							request,
							response: {
								status,
								statusText: response.statusText,
								retryAfter: response.headers.get("retry-after") ?? undefined,
								body: withoutPlays(url.split("?")[0], received),
							},
						},
					}),
				);
			return response;
		} catch (err) {
			// A deadline aborts with a TimeoutError, whatever the page wanted with an AbortError.
			const status =
				nameOf(err) === "AbortError" ? CANCELLED : nameOf(err) === "TimeoutError" ? "timed out" : "network error";
			end({
				message: `${name} → ${status === "network error" ? "failed" : status}`,
				status,
				ok: false,
				data: { request, error: err },
			});
			throw err;
		}
	};
}

/** Code that kept the page from answering for longer than this is named. */
const SLOW_TASK_MS = 250;
/** A file of the app's own that took longer than this to arrive. */
const SLOW_FILE_MS = 1_500;

/** What makes the app feel slow, as the browser measures it: nothing runs in between. */
function captureSlowness(): void {
	const watch = (type: string, seen: (e: PerformanceEntry) => void) => {
		try {
			new PerformanceObserver((list) => list.getEntries().forEach(seen)).observe({ type, buffered: true });
		} catch {
			// WebKit has no long tasks.
		}
	};
	watch("longtask", (e) => {
		if (e.duration >= SLOW_TASK_MS)
			log({
				kind: "event",
				source: "performance",
				message: "The app was busy and couldn't respond",
				ms: Math.round(e.duration),
			});
	});
	watch("resource", (e) => {
		if (e.duration < SLOW_FILE_MS || !e.name.startsWith(location.origin)) return;
		log({
			kind: "event",
			source: "performance",
			message: `Slow to download: ${e.name.slice(location.origin.length)}`,
			ms: Math.round(e.duration),
		});
	});
}

let installed = false;

export function installDevlog(): void {
	if (installed || typeof window === "undefined") return;
	installed = true;
	captureConsole();
	captureErrors();
	captureFetch();
	captureSlowness();
	window.addEventListener("online", () => devlog.event("network", "Back online"));
	window.addEventListener("offline", () => devlog.warn("network", "Went offline"));
}
