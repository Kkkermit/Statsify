/// <reference types="vite/client" />

/** The version in package.json, set by vite.config.ts. */
declare const __APP_VERSION__: string;

interface ImportMetaEnv {
	/** A Spotify app's Client ID, from a local, git-ignored .env (otherwise entered in the app). */
	readonly VITE_SPOTIFY_CLIENT_ID?: string;
	/** Redirect URI for hosted web builds. */
	readonly VITE_SPOTIFY_REDIRECT_URI?: string;
	/** Set by the Tauri CLI when building or running the desktop app. */
	readonly TAURI_ENV_PLATFORM?: string;
}
