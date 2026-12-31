/**
 * Runtime configuration. Nothing here is secret: PKCE has no client secret, and each user brings
 * their own Client ID.
 */

export const DESKTOP_SIGN_IN_PORT = 43821;
export const DESKTOP_REDIRECT_URI = `http://127.0.0.1:${DESKTOP_SIGN_IN_PORT}/callback`;

export const SPOTIFY_DASHBOARD_URL = "https://developer.spotify.com/dashboard";
export const SPOTIFY_DATA_REQUEST_URL = "https://www.spotify.com/account/privacy/";
export const SPOTIFY_DOWNLOAD_URL = "https://www.spotify.com/download/";
export const REPO_URL = "https://github.com/Kkkermit/Statsify";
/** docs/spotify-setup.md, as the website shows it. */
export const SETUP_GUIDE_URL = "https://kkkermit.github.io/Statsify/docs/spotify-setup.html";

export const IS_DESKTOP: boolean =
	typeof window !== "undefined" && ("__TAURI_INTERNALS__" in window || Boolean(import.meta.env.TAURI_ENV_PLATFORM));

type DesktopOs = "windows" | "macos" | "linux";

/**
 * The system a desktop build runs on, by the platform the Tauri CLI built it for ("darwin" is
 * macOS). Only the end-to-end tests' fake desktop has none: its user agent then tells a Mac or
 * Linux (WebKitGTK), and anything else is Windows.
 */
export function desktopOs(platform: string | undefined, userAgent: string): DesktopOs {
	if (platform === "darwin") return "macos";
	if (platform === "windows") return "windows";
	if (platform) return "linux";
	// "Macintosh", as iPhones and iPads say "like Mac OS X" too.
	if (/Macintosh/.test(userAgent)) return "macos";
	return /\bLinux\b/.test(userAgent) && !/Android/.test(userAgent) ? "linux" : "windows";
}

/** The macOS app, which keeps the system's window frame where Windows and Linux draw their own. */
export const IS_MAC: boolean =
	IS_DESKTOP && desktopOs(import.meta.env.TAURI_ENV_PLATFORM, typeof navigator === "undefined" ? "" : navigator.userAgent) === "macos";

export function envClientId(): string | undefined {
	const id = import.meta.env.VITE_SPOTIFY_CLIENT_ID;
	return id && isValidClientId(id) ? id.trim() : undefined;
}

export function isValidClientId(id: string): boolean {
	return /^[a-f0-9]{32}$/i.test(id.trim());
}

/**
 * The Client ID in what was typed or pasted (a dashboard address, the ID in quotes or with its
 * label), else the text itself. Two such codes are left alone: one may be the client secret.
 */
export function clientIdIn(text: string): string {
	const ids = text.split(/[^a-z0-9]+/i).filter(isValidClientId);
	return ids.length === 1 ? ids[0] : text;
}

/** "1a2b…9f0e": enough to tell which Client ID is in use, or that a paste went wrong. */
export function maskClientId(id: string): string {
	const trimmed = id.trim();
	return trimmed.length > 12 ? `${trimmed.slice(0, 4)}…${trimmed.slice(-4)}` : trimmed;
}

/** Redirect URI for the browser build, overridable for hosted deployments. */
export function webRedirectUri(): string {
	const override = import.meta.env.VITE_SPOTIFY_REDIRECT_URI;
	if (override) return override;
	return `${window.location.origin}/callback`;
}

/** Spotify refuses `localhost` redirect URIs. */
export function isLocalhostOrigin(): boolean {
	// The desktop app's own origin is tauri://localhost, but it signs in through the loopback IP.
	return !IS_DESKTOP && typeof window !== "undefined" && window.location.hostname === "localhost";
}
