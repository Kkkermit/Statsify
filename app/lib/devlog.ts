/**
 * The developer log: errors, console output, network requests, desktop commands, navigation and
 * app events, for troubleshooting (right-click → Developer log). It lives in memory only, is
 * capped in size and never sent anywhere; Export saves it to a file the user chooses to share.
 */
import { create } from "zustand";
import { readCapped } from "./readCapped";
import { compactData, jsonLength, redactHead, redactUrl } from "./redact";

export type LogKind = "error" | "warn" | "info" | "debug" | "api" | "ipc" | "event" | "nav";

export interface LogEntry {
	id: number;
	/** Epoch ms. */
	t: number;
	kind: LogKind;
	/** Where it came from: "console", "spotify", "lrclib", "player", "history"... */
	source: string;
	message: string;
	data?: unknown;
	/** Network and desktop calls. */
	method?: string;
	url?: string;
	status?: number | string;
	ms?: number;
	ok?: boolean;
}

const MAX_ENTRIES = 1500;
/** Rough cap on the log's size in memory (serialized characters). */
const MAX_CHARS = 6_000_000;
const MAX_MESSAGE_CHARS = 2_000;

let nextId = 1;
let entries: LogEntry[] = [];
let chars = 0;
let version = 0;
const sizes = new Map<number, number>();
const listeners = new Set<() => void>();
let notifyQueued = false;

function notify() {
	version++;
	if (notifyQueued) return;
	notifyQueued = true;
	// Batched: a burst of requests re-renders the open log once per frame, not once per entry.
	const run = () => {
		notifyQueued = false;
		listeners.forEach((l) => l());
	};
	if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
	else setTimeout(run, 16);
}

/** Add an entry. Text and data are masked and shortened here, so callers can pass anything. */
export function log(entry: Omit<LogEntry, "id" | "t">): void {
	const message = redactHead(entry.message);
	const e: LogEntry = {
		...entry,
		id: nextId++,
		t: Date.now(),
		message: message.length > MAX_MESSAGE_CHARS ? `${message.slice(0, MAX_MESSAGE_CHARS)}…` : message,
		url: entry.url ? redactUrl(entry.url) : undefined,
		data: entry.data === undefined ? undefined : compactData(entry.data),
	};
	const measured = jsonLength(e);
	const size = Number.isFinite(measured) ? measured : 1_000;
	entries.push(e);
	sizes.set(e.id, size);
	chars += size;
	while (entries.length > MAX_ENTRIES || chars > MAX_CHARS) {
		const old = entries.shift();
		if (!old) break;
		chars -= sizes.get(old.id) ?? 0;
		sizes.delete(old.id);
	}
	notify();
}

export const devlog = {
	error: (source: string, message: string, data?: unknown) => log({ kind: "error", source, message, data }),
	warn: (source: string, message: string, data?: unknown) => log({ kind: "warn", source, message, data }),
	info: (source: string, message: string, data?: unknown) => log({ kind: "info", source, message, data }),
	event: (source: string, message: string, data?: unknown) => log({ kind: "event", source, message, data }),
	nav: (path: string) => log({ kind: "nav", source: "router", message: redactUrl(path) }),
};

export function clearDevlog(): void {
	entries = [];
	sizes.clear();
	chars = 0;
	notify();
}

export function getDevlog(): readonly LogEntry[] {
	return entries;
}

export function subscribeDevlog(listener: () => void): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

export function devlogVersion(): number {
	return version;
}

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
	return { message: parts.join(" ") || "(object)", data: extra.length === 0 ? undefined : extra.length === 1 ? extra[0] : extra };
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
	if (!text) return undefined;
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
		try {
			return JSON.parse(body);
		} catch {
			// Form-encoded, like the sign-in's token request: as fields, its secrets get masked.
			if (/=/.test(body) && !/\s/.test(body)) return new URLSearchParams(body);
			return body;
		}
	}
	if (body instanceof URLSearchParams) return body;
	if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) return body;
	return `[${Object.prototype.toString.call(body).slice(8, -1)}]`;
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
	try {
		const response = await send();
		const ms = Math.round(performance.now() - started);
		const failed = response.headers.get("Tauri-Response") === "error" || !response.ok;
		if (failed) {
			void response
				.clone()
				.text()
				.catch(() => "")
				.then((text) => log({ kind: "ipc", source: "desktop", message: `${cmd} → ${text.replace(/^"|"$/g, "") || "error"}`, method: cmd, status: "error", ok: false, ms, data: { error: text } }));
		} else if (!quiet) log({ kind: "ipc", source: "desktop", message: `${cmd} → ok`, method: cmd, status: "ok", ok: true, ms });
		return response;
	} catch (err) {
		log({ kind: "ipc", source: "desktop", message: `${cmd} → failed`, method: cmd, status: "error", ok: false, ms: Math.round(performance.now() - started), data: { error: err } });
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
				const { message, data } = describeArgs(args);
				log({ kind, source: "console", message, data });
			} catch {
				/* logging must never break the app */
			}
		};
	}
}

function captureErrors(): void {
	window.addEventListener("error", (e) => {
		log({ kind: "error", source: "uncaught", message: e.message || "Uncaught error", data: { file: e.filename, line: e.lineno, column: e.colno, error: e.error } });
	});
	window.addEventListener("unhandledrejection", (e) => {
		const reason = e.reason;
		log({ kind: "error", source: "promise", message: `Unhandled rejection: ${reason instanceof Error ? reason.message : String(reason)}`, data: reason });
	});
}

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
		const sent = requestBody(init?.body);
		const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
		const auth = headers.has("authorization") ? "Bearer ••• (hidden)" : undefined;
		try {
			const response = await originalFetch(input, init);
			const ms = Math.round(performance.now() - started);
			// Read a copy in the background; the caller gets the response untouched.
			void bodyPreview(response.clone())
				.catch(() => "[unreadable]")
				.then((received) =>
					log({
						kind: "api",
						source,
						message: `${method} ${redactUrl(url)} → ${response.status}`,
						method,
						url,
						status: response.status,
						ok: response.ok,
						ms,
						data: {
							request: { authorization: auth, body: sent },
							response: { status: response.status, statusText: response.statusText, retryAfter: response.headers.get("retry-after") ?? undefined, body: received },
						},
					}),
				);
			return response;
		} catch (err) {
			const ms = Math.round(performance.now() - started);
			const aborted = typeof err === "object" && err !== null && "name" in err && err.name === "AbortError";
			log({
				kind: aborted ? "debug" : "api",
				source,
				message: `${method} ${redactUrl(url)} → ${aborted ? "cancelled" : "failed"}`,
				method,
				url,
				status: aborted ? "cancelled" : "network error",
				ok: false,
				ms,
				data: { request: { authorization: auth, body: sent }, error: err },
			});
			throw err;
		}
	};
}

let installed = false;

/** Start capturing (once, at start-up). */
export function installDevlog(): void {
	if (installed || typeof window === "undefined") return;
	installed = true;
	captureConsole();
	captureErrors();
	captureFetch();
	window.addEventListener("online", () => devlog.event("network", "Back online"));
	window.addEventListener("offline", () => devlog.warn("network", "Went offline"));
}

export type DevlogTab = "all" | "errors" | "network" | "desktop" | "events" | "console" | "system";

interface DevlogUI {
	open: boolean;
	tab: DevlogTab;
	show: (tab?: DevlogTab) => void;
	hide: () => void;
	setTab: (tab: DevlogTab) => void;
}

export const useDevlogUI = create<DevlogUI>()((set) => ({
	open: false,
	tab: "all",
	show: (tab) => set((s) => ({ open: true, tab: tab ?? s.tab })),
	hide: () => set({ open: false }),
	setTab: (tab) => set({ tab }),
}));

export const openDevlog = (tab?: DevlogTab) => useDevlogUI.getState().show(tab);
