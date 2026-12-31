import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDevlog, devlog, devlogDropped, getDevlog, isProblem, log, logCall, subscribeDevlog, useDevlogUI, WAITING } from "./devlog";
import { installDevlog, tauriIpcCommand } from "./devlogCapture";
import { toast, useToasts } from "./notify";

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("the log", () => {
	beforeEach(() => clearDevlog());

	it("holds a bounded number of entries, oldest dropped first", () => {
		for (let i = 0; i < 1_700; i++) log({ kind: "info", source: "test", message: `entry ${i}` });
		const entries = getDevlog();
		expect(entries.length).toBeLessThanOrEqual(1_500);
		expect(entries.at(-1)?.message).toBe("entry 1699");
	});

	it("shrinks a huge payload but keeps its shape readable", () => {
		log({ kind: "api", source: "test", message: "big", data: { items: Array.from({ length: 25 }, () => "y".repeat(590)) } });
		const data = getDevlog().at(-1)?.data as { items: string[] };
		expect(JSON.stringify(data).length).toBeLessThanOrEqual(8_000);
		expect(data.items.length).toBeLessThan(25);
		expect(data.items.at(-1)).toMatch(/more$/);
		expect(data.items[0]).toMatch(/\(590 chars\)$/);
	});
});

describe("what the log keeps", () => {
	beforeEach(() => clearDevlog());

	it("counts the same thing happening again instead of listing it again", () => {
		vi.useFakeTimers({ now: 1_000 });
		for (let i = 0; i < 12; i++) {
			devlog.warn("console", "ResizeObserver loop completed", { i });
			vi.advanceTimersByTime(500);
		}
		devlog.warn("console", "Something else");
		devlog.warn("console", "ResizeObserver loop completed");
		vi.useRealTimers();
		expect(getDevlog().map((e) => [e.message, e.count])).toEqual([
			["ResizeObserver loop completed", 12],
			["Something else", undefined],
			["ResizeObserver loop completed", undefined],
		]);
		expect(getDevlog()[0]).toMatchObject({ t: 1_000, last: 6_500, data: { i: 11 } });
	});

	it("keeps problems when everyday entries fill it up, and says how many made way", () => {
		devlog.error("test", "The one that matters");
		for (let i = 0; i < 1_600; i++) devlog.info("test", `routine ${i}`);
		expect(getDevlog()).toHaveLength(1_500);
		expect(getDevlog()[0].message).toBe("The one that matters");
		expect(devlogDropped()).toBe(101);
		// Not without end: a flood of errors doesn't push out all that surrounds the last ones.
		for (let i = 0; i < 1_600; i++) devlog.error("test", `error ${i}`);
		expect(getDevlog()[0].message).not.toBe("The one that matters");
		clearDevlog();
		expect(devlogDropped()).toBe(0);
	});

	it("shows a call while it has no answer, then how it ended", () => {
		const end = logCall({ kind: "ipc", source: "desktop", message: "history_load", method: "history_load" });
		devlog.info("test", "meanwhile");
		expect(getDevlog()[0]).toMatchObject({ message: "history_load", status: WAITING });
		end({ message: "history_load → ok", status: "ok", ok: true });
		expect(getDevlog().map((e) => e.message)).toEqual(["history_load → ok", "meanwhile"]);
		expect(getDevlog()[0].ms).toBeGreaterThanOrEqual(0);
	});

	it("leaves out the answer to a call from before it was cleared: it may hold the last account's data", () => {
		const end = logCall({ kind: "api", source: "spotify", message: "GET /v1/me/playlists" });
		clearDevlog();
		end({ message: "GET /v1/me/playlists → 200", status: 200, ok: true, data: { items: ["Secret diary playlist"] } });
		expect(getDevlog()).toEqual([]);
	});

	it("masks an entry's source, and survives whatever it's given", () => {
		const token = `BQD${"aB3_-x9Zk".repeat(16)}`;
		devlog.info(token, "x");
		expect(getDevlog().at(-1)!.source).toBe("•••");
		const trap = new Proxy({}, { ownKeys: () => { throw new Error("no"); } });
		expect(() => devlog.info("test", "trap", trap)).not.toThrow();
		expect(() => log({ kind: "info", source: "test", message: undefined as unknown as string })).not.toThrow();
	});

	it("tells the open panel a few times a second at most, and does nothing with it closed", async () => {
		const timers = vi.spyOn(globalThis, "setTimeout");
		for (let i = 0; i < 50; i++) devlog.info("test", `closed ${i}`);
		expect(timers).not.toHaveBeenCalled();
		const listener = vi.fn();
		const stop = subscribeDevlog(listener);
		for (let i = 0; i < 50; i++) devlog.info("test", `open ${i}`);
		await vi.waitFor(() => expect(listener).toHaveBeenCalled());
		expect(listener).toHaveBeenCalledOnce();
		stop();
	});
});

// The log wraps fetch once, when it's installed, so the whole file shares one stand-in.
const fetchMock = vi.fn<typeof fetch>();

describe("capturing", () => {
	beforeAll(() => {
		window.fetch = fetchMock as unknown as typeof fetch;
		installDevlog();
	});
	beforeEach(() => {
		clearDevlog();
		fetchMock.mockReset();
	});

	it("keeps console errors and warnings (they still print)", () => {
		const spy = vi.spyOn(console, "error");
		console.error("Something broke", new Error("boom"));
		console.warn("Careful");
		const [err, warn] = getDevlog().slice(-2);
		expect(err).toMatchObject({ kind: "error", source: "console", message: "Something broke Error: boom" });
		expect(warn).toMatchObject({ kind: "warn", message: "Careful" });
		expect(spy).toHaveBeenCalled();
	});

	it("masks secrets in console messages and toasts", () => {
		console.warn("No route matches /callback?code=AQDcode&state=st4te");
		toast("Couldn't refresh", { description: "Header was Bearer BQDtoken", tone: "error" });
		const text = JSON.stringify(getDevlog().slice(-2));
		expect(text).not.toMatch(/AQDcode|st4te|BQDtoken/);
		expect(text).toContain("No route matches /callback?code=•••");
	});

	it("logs every request with status and timing, without the Authorization header", async () => {
		fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ items: [1, 2], access_token: "BQDsecret" }), { status: 200, headers: { "content-type": "application/json" } }));
		const res = await window.fetch("https://api.spotify.com/v1/me/top/tracks?limit=50", { headers: { Authorization: "Bearer BQDsecret" } });
		expect((await res.json()).items).toEqual([1, 2]);
		await flush();
		const e = getDevlog().at(-1)!;
		expect(e).toMatchObject({ kind: "api", source: "spotify", method: "GET", status: 200, ok: true });
		expect(e.message).toBe("GET https://api.spotify.com/v1/me/top/tracks?limit=50 → 200");
		expect(typeof e.ms).toBe("number");
		expect(JSON.stringify(e)).not.toContain("BQDsecret");
	});

	it("masks the sign-in token request's form body and logs failures", async () => {
		fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400, headers: { "content-type": "application/json" } }));
		await window.fetch("https://accounts.spotify.com/api/token", { method: "POST", body: "grant_type=authorization_code&code=AQDcode&code_verifier=verif&client_id=c" });
		await flush();
		const e = getDevlog().at(-1)!;
		expect(e).toMatchObject({ source: "spotify sign-in", status: 400, ok: false });
		expect(JSON.stringify(e)).not.toMatch(/AQDcode|verif"/);

		fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
		await expect(window.fetch("https://lrclib.net/api/get?track_name=x")).rejects.toThrow("Failed to fetch");
		expect(getDevlog().at(-1)).toMatchObject({ kind: "api", source: "lrclib", status: "network error", ok: false });
	});

	it("stops reading its copy of a huge answer early, so a caller's own size limit still holds", async () => {
		// With no Content-Length, lrclib.ts gives up after 2 MB: the log's copy mustn't read on.
		const chunk = new TextEncoder().encode(`"${"x".repeat(65_534)}"`);
		let pulls = 0;
		const body = new ReadableStream<Uint8Array>({
			pull(controller) {
				pulls++;
				if (pulls > 400) controller.close();
				else controller.enqueue(chunk);
			},
		});
		fetchMock.mockResolvedValueOnce(new Response(body, { status: 200, headers: { "content-type": "application/json" } }));
		const res = await window.fetch("https://lrclib.net/api/search?q=x");
		await res.body!.cancel();
		await vi.waitFor(() => expect(getDevlog().at(-1)).toMatchObject({ source: "lrclib", status: 200 }));
		expect(pulls).toBeLessThan(40);
		expect(JSON.stringify(getDevlog().at(-1)!.data)).toContain("more than 512,000 characters");
	});

	it("names a request's source by its exact host, not by how the host ends", async () => {
		fetchMock.mockImplementation(async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } }));
		await window.fetch("https://www.lrclib.net/api/get");
		await window.fetch("https://evil-lrclib.net/api/get");
		await flush();
		expect(getDevlog().slice(-2).map((e) => e.source)).toEqual(["lrclib", "evil-lrclib.net"]);
	});

	it("counts the same refusal straight after as one entry, and keeps what it asked for", async () => {
		const refusal = (wait: string) => new Response(JSON.stringify({ error: { status: 429, message: "API rate limit exceeded" } }), { status: 429, headers: { "content-type": "application/json", "retry-after": wait } });
		fetchMock.mockResolvedValueOnce(refusal("5")).mockResolvedValueOnce(refusal("7"));
		await window.fetch("https://api.spotify.com/v1/me/top/artists");
		await flush();
		await window.fetch("https://api.spotify.com/v1/me/top/artists");
		await flush();
		expect(getDevlog()).toHaveLength(1);
		expect(getDevlog()[0]).toMatchObject({ status: 429, ok: false, count: 2, data: { response: { retryAfter: "7", body: { error: { message: "API rate limit exceeded" } } } } });
	});

	it("tells a request cancelled by the app from one that ran out of time, and from no lyrics", async () => {
		fetchMock.mockRejectedValueOnce(new DOMException("Aborted", "AbortError"));
		await window.fetch("https://api.spotify.com/v1/search?q=a").catch(() => undefined);
		expect(getDevlog().at(-1)).toMatchObject({ kind: "api", status: "cancelled" });
		expect(isProblem(getDevlog().at(-1)!)).toBe(false);
		fetchMock.mockRejectedValueOnce(new DOMException("Spotify didn't answer in time.", "TimeoutError"));
		await window.fetch("https://api.spotify.com/v1/me").catch(() => undefined);
		expect(getDevlog().at(-1)).toMatchObject({ kind: "api", status: "timed out", ok: false });
		expect(isProblem(getDevlog().at(-1)!)).toBe(true);
		fetchMock.mockResolvedValueOnce(new Response('{"code":404}', { status: 404, headers: { "content-type": "application/json" } }));
		await window.fetch("https://lrclib.net/api/get?track_name=x");
		await flush();
		expect(getDevlog().at(-1)).toMatchObject({ status: 404, ok: true });
	});

	it("keeps the plays Spotify lists out of the log, only how many came", async () => {
		fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ items: [{ track: { name: "Private song" } }] }), { status: 200, headers: { "content-type": "application/json" } }));
		await window.fetch("https://api.spotify.com/v1/me/player/recently-played?limit=50");
		await flush();
		expect(JSON.stringify(getDevlog())).not.toContain("Private song");
		expect(getDevlog().at(-1)!.data).toMatchObject({ response: { body: { items: "[1 plays]" } } });
	});

	it("doesn't log what a toast calls someone's device", () => {
		toast("Playing on Sam's iPhone", { tone: "success", logAs: "Playback moved to another device" });
		expect(useToasts.getState().toasts.at(-1)!.title).toBe("Playing on Sam's iPhone");
		expect(getDevlog().at(-1)!.message).toBe("Playback moved to another device");
	});

	it("error toasts offer Technical details, which opens the log on its Errors tab", () => {
		toast("Couldn't save", { tone: "error" });
		const t = useToasts.getState().toasts.at(-1)!;
		expect(t.action?.label).toBe("Technical details");
		t.action!.run();
		expect(useDevlogUI.getState()).toMatchObject({ open: true, tab: "errors" });
		expect(getDevlog().at(-1)).toMatchObject({ kind: "error", source: "toast", message: "Couldn't save" });
	});
});

describe("desktop calls", () => {
	beforeEach(() => {
		clearDevlog();
		fetchMock.mockReset();
	});

	it("recognises the desktop bridge's addresses", () => {
		expect(tauriIpcCommand("http://ipc.localhost/plugin%3Awindow%7Cset_effects")).toBe("plugin:window|set_effects");
		expect(tauriIpcCommand("ipc://localhost/history_load")).toBe("history_load");
		expect(tauriIpcCommand("https://api.spotify.com/v1/me")).toBeNull();
	});

	it("logs Tauri's own calls once, on the Desktop tab, and refusals as errors", async () => {
		fetchMock.mockResolvedValueOnce(new Response("null", { status: 200, headers: { "Tauri-Response": "ok", "content-type": "application/json" } }));
		await window.fetch("http://ipc.localhost/plugin%3Awindow%7Cset_effects", { method: "POST" });
		fetchMock.mockResolvedValueOnce(new Response('"Command plugin:window|internal_toggle_maximize not allowed by ACL"', { status: 200, headers: { "Tauri-Response": "error" } }));
		await window.fetch("http://ipc.localhost/plugin%3Awindow%7Cinternal_toggle_maximize", { method: "POST" });
		await flush();
		const [ok, refused] = getDevlog().slice(-2);
		expect(ok).toMatchObject({ kind: "ipc", source: "desktop", message: "plugin:window|set_effects → ok", ok: true });
		expect(refused).toMatchObject({ kind: "ipc", ok: false, message: "plugin:window|internal_toggle_maximize → Command plugin:window|internal_toggle_maximize not allowed by ACL" });
		expect(getDevlog().some((e) => e.kind === "api")).toBe(false);
	});

	it("leaves the app's own commands (logged with their arguments elsewhere) and event bookkeeping out", async () => {
		fetchMock.mockResolvedValue(new Response("null", { status: 200, headers: { "Tauri-Response": "ok" } }));
		await window.fetch("http://ipc.localhost/set_tray_tooltip", { method: "POST", body: '{"text":"x"}' });
		await window.fetch("http://ipc.localhost/plugin%3Aevent%7Clisten", { method: "POST" });
		await flush();
		expect(getDevlog()).toEqual([]);
	});
});
