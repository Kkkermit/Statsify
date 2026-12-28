/**
 * A fake Tauri bridge: the web build then believes it is the desktop app, and every command it sends
 * is recorded and answered here. What the shell keeps in files (the history database, the saved
 * state) lives in the test, outside the page, so it outlasts reloads and a cleared localStorage.
 */
import { expect, type Page } from "@playwright/test";
import { FakeHistoryDb, type PlayRow } from "./fake-history";
import { leaveApp } from "./helpers";

export type LaunchBehaviour = "ok" | "not_installed" | "error" | "slow";

export interface FakeDesktopOptions {
	/** What `spotify_launch_hidden` does (default "ok"). */
	launch?: LaunchBehaviour;
	/** For "slow": how long the command takes before it succeeds (ms). */
	launchDelayMs?: number;
	/** The system the app runs on (default "windows"). */
	os?: "windows" | "macos" | "linux";
	/** What the saved-state file (`app-state.json`) holds at first. */
	savedState?: Record<string, string | null>;
	/** The saved-state file's generation at first (default: 1 if it holds anything, else 0). */
	savedGeneration?: number;
	/** Faults for desktop commands from the start. */
	faults?: Record<string, Fault>;
	/** What the listening-history database holds at first, per account. */
	history?: Record<string, PlayRow[]>;
	/** What `update_check` answers (default: the running version, 1.0.0, is the latest). */
	release?: Record<string, unknown>;
}

/**
 * What a command does instead of answering at once: answer after `delayMs`, fail with `error`, or
 * never answer (`hang`). `times` limits it to that many calls.
 */
interface Fault {
	delayMs?: number;
	error?: string;
	hang?: boolean;
	times?: number;
}

interface TauriCall {
	cmd: string;
	args: unknown;
}

interface LaunchRecord {
	/** The test's time (ms). */
	at: number;
	behaviour: LaunchBehaviour;
}

export interface FakeDesktop {
	/** Every `spotify_launch_hidden` call, in order. */
	launches: LaunchRecord[];
	/** Every command sent since the page loaded. */
	calls: () => Promise<TauriCall[]>;
	/** Commands the fake doesn't know, which it rejects as Tauri would. */
	unknown: () => Promise<string[]>;
	/** Send an event from the shell, or from the window (`tauri://focus`); how many listeners ran. */
	emit: (event: string, payload: unknown) => Promise<number>;
	/** Set what the window reports about itself. It sends no event: emit `tauri://resize` for that. */
	setWindow: (state: { maximized?: boolean; minimized?: boolean; fullscreen?: boolean }) => Promise<void>;
	/** Every `window_set_material` request, in order: "acrylic", or "reassert acrylic". */
	materials: () => Promise<string[]>;
	/** The saved-state file's entries (`null` for a removed key). Setting one leaves the generation. */
	savedState: Map<string, string | null>;
	/** The saved-state file's generation, which every save that changes it counts up. */
	savedGeneration: () => number;
	/** Make a command slow, fail or hang from now on, reloads included (null: stop). */
	setFault: (cmd: string, fault: Fault | null) => Promise<void>;
	history: FakeHistoryDb;
	/** What was kept of a data export: JSON per account. */
	accountData: Map<string, string>;
	/** Finish the update that is downloading (a quarter of its 40 MB is here), or have it fail with `error`. */
	endDownload: (error?: string) => Promise<void>;
}

const LAUNCH_ERROR = "Couldn't start Spotify: Access is denied. (os error 5)";

/** Each system's WebView. The app goes by it here, where no build says which system it is for. */
const USER_AGENTS = {
	windows:
		"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0",
	macos: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)",
	linux: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko)",
};

const HISTORY_PATHS = {
	windows: "C:\\Users\\Test\\AppData\\Roaming\\statsify\\listening-history.sqlite3",
	macos: "/Users/test/Library/Application Support/com.kkkermit.spotifystats/listening-history.sqlite3",
	linux: "/home/test/.local/share/com.kkkermit.spotifystats/listening-history.sqlite3",
};

/** Make the page think it runs in the desktop app. Call before page.goto(). */
export async function fakeDesktop(page: Page, options: FakeDesktopOptions = {}): Promise<FakeDesktop> {
	const launches: LaunchRecord[] = [];
	await page.exposeFunction("__fakeDesktopLaunched", (behaviour: LaunchBehaviour) => {
		launches.push({ at: Date.now(), behaviour });
	});
	const savedState = new Map(Object.entries(options.savedState ?? {}));
	let savedGeneration = options.savedGeneration ?? (savedState.size ? 1 : 0);
	await page.exposeFunction("__fakeStateLoad", () => ({ generation: savedGeneration, entries: Object.fromEntries(savedState) }));
	const history = new FakeHistoryDb(options.history);
	const accountData = new Map<string, string>();
	// Exposed functions reject with an Error; the shell refuses with a string, so it crosses as data.
	const answer = (run: () => unknown) => {
		try {
			return { ok: run() ?? null };
		} catch (error) {
			return { error: String(error) };
		}
	};
	await page.exposeFunction("__fakeHistory", (cmd: string, args: Record<string, never>) =>
		answer(() => {
			if (cmd === "history_load") return history.load(args.owner);
			if (cmd === "history_delete") return history.delete(args.owner);
			if (cmd === "history_info") return history.info();
			const saved = cmd === "history_apply" ? history.apply(args.owner, args.change) : history.stage(args.owner, args.stage);
			if (history.lostAnswers > 0) {
				history.lostAnswers -= 1;
				throw "The history task failed: the answer was lost.";
			}
			return saved;
		}),
	);
	await page.exposeFunction("__fakeAccountData", (cmd: string, owner: string, json?: string) =>
		answer(() => {
			if (cmd === "account_data_load") return accountData.get(owner);
			if (cmd === "account_data_delete") return void accountData.delete(owner);
			JSON.parse(json ?? "");
			return void accountData.set(owner, json!);
		}),
	);
	await page.exposeFunction("__fakeStateSave", (changes: Record<string, string | null>) => {
		let changed = false;
		for (const [key, value] of Object.entries(changes)) {
			if (savedState.get(key) !== value || !savedState.has(key)) changed = true;
			savedState.set(key, value);
		}
		if (changed) savedGeneration += 1;
		return savedGeneration;
	});
	// Every change goes to the page and, as an init script, to every load after it; the page reports
	// each use of a fault with `times`.
	const faults = new Map<string, Fault>(Object.entries(options.faults ?? {}));
	const publish = () => page.addInitScript((table) => ((window as unknown as { __fakeFaultTable?: unknown }).__fakeFaultTable = table), Object.fromEntries(faults));
	await page.exposeFunction("__fakeFaultUsed", async (cmd: string) => {
		const fault = faults.get(cmd);
		if (fault?.times === undefined) return;
		if (fault.times <= 1) faults.delete(cmd);
		else faults.set(cmd, { ...fault, times: fault.times - 1 });
		await publish();
	});
	await page.addInitScript(
		({ launch, launchDelayMs, launchError, os, userAgent, historyPath, release, initialFaults }) => {
			type Callback = (data: unknown) => unknown;
			Object.defineProperty(navigator, "userAgent", { get: () => userAgent, configurable: true });
			const w = window as unknown as Record<string, unknown> & {
				__fakeDesktopLaunched?: (b: string) => Promise<void>;
				__fakeStateLoad?: () => Promise<unknown>;
				__fakeStateSave?: (changes: unknown) => Promise<number>;
				__fakeEndDownload?: (error?: string) => void;
				__fakeFaultTable?: Record<string, PageFault>;
				__fakeFaultUsed?: (cmd: string) => Promise<void>;
				__fakeHistory?: (cmd: string, args: unknown) => Promise<{ ok?: unknown; error?: string }>;
				__fakeAccountData?: (cmd: string, owner: unknown, json: unknown) => Promise<{ ok?: unknown; error?: string }>;
			};
			type PageFault = { delayMs?: number; error?: string; hang?: boolean; times?: number };
			w.__fakeFaultTable = initialFaults;
			const calls: { cmd: string; args: unknown }[] = [];
			const unknown: string[] = [];
			const callbacks = new Map<number, Callback>();
			const listeners = new Map<string, { eventId: number; handler: number }[]>();
			let nextCallback = 1;
			let fullscreen = false;
			let maximized = false;
			let minimized = false;
			w.__fakeSetWindow = (state: { maximized?: boolean; minimized?: boolean; fullscreen?: boolean }) => {
				if (state.maximized !== undefined) maximized = state.maximized;
				if (state.minimized !== undefined) minimized = state.minimized;
				if (state.fullscreen !== undefined) fullscreen = state.fullscreen;
			};
			let nextEventId = 1;
			w.__tauriCalls = calls;
			w.__tauriUnknown = unknown;

			const record = (cmd: string, args: unknown) => {
				// These can carry megabytes.
				let copy: unknown = null;
				if (cmd !== "history_apply" && cmd !== "history_stage" && cmd !== "account_data_save") {
					try {
						copy = JSON.parse(JSON.stringify(args ?? null));
					} catch {
						copy = "[unserialisable]";
					}
				}
				calls.push({ cmd, args: copy });
			};

			const emit = (event: string, payload: unknown) => {
				const list = listeners.get(event) ?? [];
				for (const l of [...list]) callbacks.get(l.handler)?.({ event, id: l.eventId, payload });
				return list.length;
			};
			w.__tauriEmit = emit;

			const unregisterListener = (event: string, eventId: number) => {
				const list = listeners.get(event);
				if (!list) return;
				const i = list.findIndex((l) => l.eventId === eventId);
				if (i !== -1) {
					callbacks.delete(list[i].handler);
					list.splice(i, 1);
				}
			};

			const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

			async function handle(cmd: string, args: Record<string, unknown>): Promise<unknown> {
				switch (cmd) {
					case "spotify_launch_hidden": {
						await w.__fakeDesktopLaunched?.(launch);
						if (launch === "not_installed") throw "not_installed";
						if (launch === "error") throw launchError;
						if (launch === "slow") await sleep(launchDelayMs);
						return "installer";
					}
					case "history_load":
					case "history_apply":
					case "history_stage":
					case "history_delete":
					case "history_info": {
						const result = await w.__fakeHistory!(cmd, args);
						if (result.error !== undefined) throw result.error;
						// Bytes cross from the test as numbers.
						if (cmd === "history_load") return new Uint8Array(result.ok as number[]).buffer;
						if (cmd !== "history_info") return result.ok;
						return { path: historyPath, ...(result.ok as object) };
					}
					case "account_data_load":
					case "account_data_save":
					case "account_data_delete": {
						const result = await w.__fakeAccountData!(cmd, args.owner, args.json);
						if (result.error !== undefined) throw result.error;
						return result.ok;
					}
					case "state_load":
						return w.__fakeStateLoad?.() ?? { generation: 0, entries: {} };
					case "state_save":
						return w.__fakeStateSave?.(args.changes) ?? 0;
					case "update_check":
						return release;
					case "update_download":
						emit("update-progress", { received: 0, total: null });
						emit("update-progress", { received: 10_000_000, total: 40_000_000 });
						return new Promise((resolve, reject) => {
							w.__fakeEndDownload = (error?: string) => {
								w.__fakeEndDownload = undefined;
								if (error === undefined) resolve(null);
								else reject(error);
							};
						});
					case "update_cancel":
						w.__fakeEndDownload?.("cancelled");
						return null;
					case "update_install":
						return null;
					case "app_info":
						return { version: "1.0.0", os, arch: os === "macos" ? "aarch64" : "x86_64" };
					case "set_tray_tooltip":
					case "open_devtools":
					case "oauth_cancel":
					case "window_set_material":
						return null;
					case "oauth_listen":
						return args.port;
					case "plugin:event|listen": {
						const event = String(args.event);
						const eventId = nextEventId++;
						const list = listeners.get(event) ?? [];
						list.push({ eventId, handler: Number(args.handler) });
						listeners.set(event, list);
						return eventId;
					}
					case "plugin:event|unlisten":
						unregisterListener(String(args.event), Number(args.eventId));
						return null;
					case "plugin:webview|set_webview_zoom":
					case "plugin:opener|open_url":
						return null;
				}
				if (cmd.startsWith("plugin:window|")) {
					const name = cmd.slice("plugin:window|".length);
					if (name === "set_fullscreen") {
						fullscreen = Boolean(args.value);
						return null;
					}
					if (name === "is_fullscreen") return fullscreen;
					if (["maximize", "unmaximize", "toggle_maximize", "internal_toggle_maximize"].includes(name)) {
						maximized = name === "maximize" || (name !== "unmaximize" && !maximized);
						setTimeout(() => emit("tauri://resize", { width: innerWidth, height: innerHeight }));
						return null;
					}
					if (name === "minimize") {
						minimized = true;
						return null;
					}
					if (name === "is_maximized") return maximized;
					if (name === "is_minimized") return minimized;
					return null;
				}
				unknown.push(cmd);
				throw `Command ${cmd} not found`;
			}

			w.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener };
			w.__TAURI_INTERNALS__ = {
				metadata: { currentWindow: { label: "main" }, currentWebview: { windowLabel: "main", label: "main" } },
				transformCallback(callback?: Callback, once = false) {
					const id = nextCallback++;
					callbacks.set(id, (data) => {
						if (once) callbacks.delete(id);
						return callback?.(data);
					});
					return id;
				},
				unregisterCallback(id: number) {
					callbacks.delete(id);
				},
				async invoke(cmd: string, args: Record<string, unknown> = {}) {
					record(cmd, args);
					if (!cmd.startsWith("plugin:")) {
						const table = { ...(w.__fakeFaultTable ?? {}) };
						const fault = table[cmd];
						if (fault?.times !== undefined) {
							if (fault.times <= 1) delete table[cmd];
							else table[cmd] = { ...fault, times: fault.times - 1 };
							w.__fakeFaultTable = table;
							void w.__fakeFaultUsed?.(cmd);
						}
						if (fault?.hang) return new Promise(() => undefined);
						if (fault?.delayMs) await sleep(fault.delayMs);
						if (fault?.error !== undefined) throw fault.error;
					}
					return handle(cmd, args);
				},
			};
		},
		{
			launch: options.launch ?? "ok",
			launchDelayMs: options.launchDelayMs ?? 0,
			launchError: LAUNCH_ERROR,
			os: options.os ?? "windows",
			userAgent: USER_AGENTS[options.os ?? "windows"],
			historyPath: HISTORY_PATHS[options.os ?? "windows"],
			release: options.release ?? { version: "1.0.0", newer: false, notes: "", published: null, method: "install" },
			initialFaults: (options.faults ?? {}) as Record<string, { delayMs?: number; error?: string; hang?: boolean; times?: number }>,
		},
	);

	return {
		history,
		accountData,
		launches,
		endDownload: async (error) => {
			await page.waitForFunction(() => "__fakeEndDownload" in window && window.__fakeEndDownload !== undefined);
			await page.evaluate((e) => (window as unknown as { __fakeEndDownload: (error?: string) => void }).__fakeEndDownload(e), error);
		},
		calls: () => page.evaluate(() => (window as unknown as { __tauriCalls: TauriCall[] }).__tauriCalls.slice()),
		unknown: () => page.evaluate(() => (window as unknown as { __tauriUnknown: string[] }).__tauriUnknown.slice()),
		emit: (event, payload) =>
			page.evaluate(([e, p]) => (window as unknown as { __tauriEmit: (e: string, p: unknown) => number }).__tauriEmit(e as string, p), [event, payload] as const),
		setWindow: (state) => page.evaluate((s) => (window as unknown as { __fakeSetWindow: (s: unknown) => void }).__fakeSetWindow(s), state),
		savedState,
		savedGeneration: () => savedGeneration,
		setFault: async (cmd, fault) => {
			if (fault) faults.set(cmd, fault);
			else faults.delete(cmd);
			await publish();
			const table = Object.fromEntries(faults);
			await page.evaluate((t) => ((window as unknown as { __fakeFaultTable?: unknown }).__fakeFaultTable = t), table).catch(() => undefined);
		},
		materials: async () =>
			(await page.evaluate(() => (window as unknown as { __tauriCalls: TauriCall[] }).__tauriCalls.slice()))
				.filter((c) => c.cmd === "window_set_material")
				.map((c) => {
					const { material, reassert } = c.args as { material: string; reassert: boolean };
					return reassert ? `reassert ${material}` : material;
				}),
	};
}

/** Wait until the value the saved-state file has for `key` satisfies `match`. */
export async function savedHas(
	desktop: FakeDesktop,
	key: string,
	match: (value: string | null | undefined) => boolean,
	timeout?: number,
): Promise<void> {
	await expect.poll(() => match(desktop.savedState.get(key)), { message: `saved ${key}`, timeout }).toBe(true);
}

/** Wait until everything the WebView holds has been saved. */
export async function savedAll(page: Page, desktop: FakeDesktop): Promise<void> {
	await expect.poll(() => page.evaluate(() => Number(localStorage.getItem("ss.kept")))).toBe(desktop.savedGeneration());
}

/** Close the app, run `lose` on the WebView's storage, and start the app again where it was. */
export async function restartAfter(page: Page, lose: (() => void) | string = () => undefined): Promise<void> {
	const at = new URL(page.url());
	await leaveApp(page);
	await page.evaluate(lose);
	await page.goto(at.pathname + at.search);
}

/** For `restartAfter`: `change`, and the note of the last save (`ss.kept`), lost with it. */
export function lostLatestWrites(change: (() => void) | string): string {
	return `(${change.toString()})(); localStorage.setItem("ss.kept", String(Math.max(0, Number(localStorage.getItem("ss.kept")) - 1)));`;
}

/** For `restartAfter`: every write since the mock's own sign-in lost, whose access token runs out in `expiresIn` ms. */
export const lostNewTokens = (expiresIn: number): string =>
	lostLatestWrites(`() => localStorage.setItem("ss.auth", JSON.stringify({
		accessToken: "access-0",
		refreshToken: "refresh-0",
		expiresAt: Date.now() + ${expiresIn},
		scope: "",
		account: "me",
	}))`);

/** The arguments of each call of `cmd` since the page loaded. */
export const argsOf = async <T = unknown>(desktop: FakeDesktop, cmd: string): Promise<T[]> =>
	(await desktop.calls()).filter((c) => c.cmd === cmd).map((c) => c.args as T);

/** The addresses the app has opened in the browser, in order. */
export const openedUrls = async (desktop: FakeDesktop): Promise<string[]> =>
	(await argsOf<{ url: string }>(desktop, "plugin:opener|open_url")).map((args) => args.url);

/** Answer the sign-in page opened last, as Spotify does once the user agrees. */
export async function finishSignIn(desktop: FakeDesktop): Promise<void> {
	const state = new URL((await openedUrls(desktop)).at(-1)!).searchParams.get("state");
	await desktop.emit("oauth-callback", { url: `http://127.0.0.1:43821/callback?code=code&state=${state}` });
}
