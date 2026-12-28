/**
 * The only bridge to the Tauri shell. Every function degrades gracefully in a browser, and the
 * Tauri modules load lazily so the web bundle never carries them.
 */
import type { MaterialWindow } from "../visuals/windowMaterial";
import { log } from "./devlog";
import { desktopOs, IS_DESKTOP, IS_MAC } from "./env";
import { toast } from "./notify";
import { asRecord } from "./validate";

export { IS_DESKTOP, IS_MAC };

const desktopSystem = () => desktopOs(import.meta.env.TAURI_ENV_PLATFORM, navigator.userAgent);

/** Only web links and Spotify URIs may be opened: a URL can come from an API answer (javascript:, file:...). */
export function isSafeExternalUrl(url: string): boolean {
	if (/^spotify:[a-z]*(:[A-Za-z0-9._-]+)*$/i.test(url)) return true;
	try {
		return new URL(url).protocol === "https:";
	} catch {
		return false;
	}
}

/** Open a link in the browser or the Spotify app. Resolves false if it couldn't. */
export async function openExternal(url: string): Promise<boolean> {
	if (!isSafeExternalUrl(url)) {
		toast("That link can't be opened", { tone: "error" });
		return false;
	}
	try {
		if (IS_DESKTOP) {
			const { openUrl } = await import("@tauri-apps/plugin-opener");
			await openUrl(url);
		} else if (url.startsWith("spotify:")) {
			window.location.href = url;
		} else {
			window.open(url, "_blank", "noopener,noreferrer");
		}
		return true;
	} catch {
		return false;
	}
}

/** A command's arguments for the developer log: private or big ones only by name, count or size. */
function summarizeArgs(cmd: string, args?: Record<string, unknown>): unknown {
	if (!args) return undefined;
	if (cmd === "history_apply") {
		const change = args.change as { replace?: boolean; insert?: unknown[]; delete?: unknown[]; meta?: { extras?: unknown } } | undefined;
		return { owner: "(your account)", replace: change?.replace, insert: `${change?.insert?.length ?? 0} plays`, delete: `${change?.delete?.length ?? 0} plays`, podcastLog: change?.meta?.extras ? "included" : "unchanged" };
	}
	if (cmd === "history_stage") {
		const stage = args.stage as { first?: boolean; insert?: unknown[] } | undefined;
		return { owner: "(your account)", first: stage?.first, insert: `${stage?.insert?.length ?? 0} plays` };
	}
	// Searches, notes and comments from a data export.
	if (cmd === "account_data_save") {
		return { owner: "(your account)", json: `[${typeof args.json === "string" ? args.json.length : 0} characters]` };
	}
	// The saved state holds the sign-in's tokens.
	if (cmd === "state_save") {
		const changes = Object.entries(asRecord(args.changes) ?? {});
		return { saved: changes.filter(([, v]) => v !== null).map(([k]) => k), removed: changes.filter(([, v]) => v === null).map(([k]) => k) };
	}
	if ("owner" in args) return { ...args, owner: "(your account)" };
	return args;
}

function summarizeResult(cmd: string, result: unknown): unknown {
	if (cmd === "account_data_load") return typeof result === "string" ? `[${result.length} characters]` : null;
	const saved = cmd === "state_load" ? asRecord(result) : undefined;
	if (saved) return { generation: saved.generation, keys: Object.keys(asRecord(saved.entries) ?? {}) };
	if (result instanceof ArrayBuffer || ArrayBuffer.isView(result)) return `[binary, ${result.byteLength} bytes]`;
	if (Array.isArray(result) && result.length > 20) return `[${result.length} items]`;
	return result;
}

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
	const core = await import("@tauri-apps/api/core");
	const started = performance.now();
	try {
		const result = await core.invoke<T>(cmd, args);
		log({ kind: "ipc", source: "desktop", message: `${cmd} → ok`, method: cmd, status: "ok", ok: true, ms: Math.round(performance.now() - started), data: { args: summarizeArgs(cmd, args), result: summarizeResult(cmd, result) } });
		return result;
	} catch (err) {
		log({ kind: "ipc", source: "desktop", message: `${cmd} → ${typeof err === "string" ? err : "error"}`, method: cmd, status: "error", ok: false, ms: Math.round(performance.now() - started), data: { args: summarizeArgs(cmd, args), error: err } });
		throw err;
	}
}

/** Call one of the desktop app's Rust commands. Rejects in the browser build. */
export function invokeDesktop<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
	if (!IS_DESKTOP) return Promise.reject(new Error("Only available in the desktop app."));
	return invoke<T>(cmd, args);
}

/**
 * Start (or reuse) the loopback listener for `expectedState`. `waitForCallback` resolves with the
 * redirect URL Spotify sends, and rejects once cancelled or after five minutes.
 */
export async function desktopOAuthListen(
	port: number,
	expectedState: string,
): Promise<{ waitForCallback: Promise<string>; cancel: () => void }> {
	const { listen } = await import("@tauri-apps/api/event");
	let unlisten: (() => void) | undefined;
	let settle: { resolve: (url: string) => void; reject: (err: Error) => void } | undefined;
	const waitForCallback = new Promise<string>((resolve, reject) => {
		settle = { resolve, reject };
	});
	// Subscribed before the listener exists, so no callback can be missed.
	unlisten = await listen<{ url: string }>("oauth-callback", (event) => {
		cleanup();
		settle?.resolve(event.payload.url);
	});
	const timer = window.setTimeout(() => {
		cleanup();
		void invoke("oauth_cancel").catch(() => undefined);
		settle?.reject(new Error("Sign-in timed out. Please try again."));
	}, 5 * 60_000);
	const cleanup = () => {
		window.clearTimeout(timer);
		unlisten?.();
		unlisten = undefined;
	};
	try {
		// It binds exactly this port or fails: the redirect URI registered with Spotify names it.
		await invoke<number>("oauth_listen", { port, expectedState });
	} catch (err) {
		cleanup();
		throw err instanceof Error ? err : new Error(String(err));
	}
	return {
		waitForCallback,
		cancel: () => {
			cleanup();
			void invoke("oauth_cancel").catch(() => undefined);
			settle?.reject(new Error("Sign-in cancelled"));
		},
	};
}

type TrayAction = "play-pause" | "next" | "previous";

export async function onTrayAction(handler: (action: TrayAction) => void): Promise<() => void> {
	if (!IS_DESKTOP) return () => {};
	const { listen } = await import("@tauri-apps/api/event");
	return listen<TrayAction>("tray-action", (event) => handler(event.payload));
}

let trayTooltip: string | null = null;

export async function setTrayTooltip(text: string): Promise<void> {
	if (!IS_DESKTOP || text === trayTooltip) return;
	trayTooltip = text;
	try {
		await invoke("set_tray_tooltip", { text });
	} catch {
		/* tray not available (e.g. some Linux desktops) */
	}
}

/** What Windows 11 draws behind the see-through window. */
export type DesktopEffect = "mica" | "acrylic" | "none";

/** Whether window materials exist here: in the Windows desktop app only. */
export function windowMaterialsAvailable(): boolean {
	return IS_DESKTOP && desktopSystem() === "windows";
}

/**
 * Make the window light or dark with the app's theme (`null` follows the system). Windows tints
 * Mica and Acrylic by it, so a dark app on light Windows would get pale glass behind its light
 * text; macOS draws the window's frame by it. Linux draws nothing of the app's by it.
 */
export async function setWindowTheme(theme: "light" | "dark" | null): Promise<void> {
	if (!IS_DESKTOP || desktopSystem() === "linux") return;
	try {
		const { getCurrentWindow } = await import("@tauri-apps/api/window");
		await getCurrentWindow().setTheme(theme);
	} catch {
		/* the window keeps the system's look */
	}
}

/** The desktop window as the material controller drives it (`visuals/windowMaterial.ts`). */
export function desktopMaterialWindow(): MaterialWindow {
	const current = async () => (await import("@tauri-apps/api/window")).getCurrentWindow();
	return {
		async setMaterial(effect, reassert) {
			await invoke("window_set_material", { material: effect, reassert });
		},
		async readState() {
			const win = await current();
			const [fullscreen, maximized, minimized] = await Promise.all([win.isFullscreen(), win.isMaximized(), win.isMinimized()]);
			return { fullscreen: Boolean(fullscreen), maximized: Boolean(maximized), minimized: Boolean(minimized) };
		},
		async listen(on) {
			const win = await current();
			const offs = await Promise.all([
				win.onFocusChanged(({ payload }) => on.focus(payload)),
				win.onResized(() => on.changed("resize")),
				win.onMoved(() => on.changed("move")),
				win.onScaleChanged(() => on.changed("scale")),
			]);
			return () => {
				for (const off of offs) void off();
			};
		},
	};
}

export type LaunchResult = { ok: true; via: string } | { ok: false; reason: "not_installed" | "failed" | "unsupported"; message?: string };

/** Start the Spotify app hidden, so there is something to play on (`src-tauri/src/spotify_app.rs`). */
export async function launchSpotifyHidden(): Promise<LaunchResult> {
	if (!IS_DESKTOP) return { ok: false, reason: "unsupported" };
	try {
		const via = await invoke<string>("spotify_launch_hidden");
		return { ok: true, via };
	} catch (err) {
		const message = typeof err === "string" ? err : err instanceof Error ? err.message : "";
		return message === "not_installed" ? { ok: false, reason: "not_installed" } : { ok: false, reason: "failed", message };
	}
}

/** Zoom the whole desktop WebView, as browser zoom does. Resolves false where it can't. */
export async function setWebviewZoom(scale: number): Promise<boolean> {
	if (!IS_DESKTOP) return false;
	try {
		const { getCurrentWebview } = await import("@tauri-apps/api/webview");
		await getCurrentWebview().setZoom(scale);
		return true;
	} catch {
		return false;
	}
}

export async function windowControl(action: "minimize" | "toggleMaximize" | "close" | "hide"): Promise<void> {
	if (!IS_DESKTOP) return;
	const { getCurrentWindow } = await import("@tauri-apps/api/window");
	const win = getCurrentWindow();
	if (action === "minimize") await win.minimize();
	else if (action === "toggleMaximize") await win.toggleMaximize();
	else if (action === "hide") await win.hide();
	else await win.close();
}

/**
 * Decide what the window's own close requests do (on macOS its close button, ⌘W and File → Close
 * Window). While this listens, Tauri leaves each close to it: the window closes (`destroy`) unless
 * `keepOpen` returns true. Resolves to a function that stops listening.
 */
export async function onWindowCloseRequested(keepOpen: () => boolean): Promise<() => void> {
	if (!IS_DESKTOP) return () => {};
	const { getCurrentWindow } = await import("@tauri-apps/api/window");
	return getCurrentWindow().onCloseRequested((event) => {
		if (keepOpen()) event.preventDefault();
	});
}

export async function appInfo(): Promise<{ version: string; os: string; arch: string } | null> {
	if (!IS_DESKTOP) return null;
	try {
		return await invoke("app_info");
	} catch {
		return null;
	}
}
