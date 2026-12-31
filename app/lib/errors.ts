import { AuthError } from "../spotify/auth";
import { QUOTA_EXCEEDED, SpotifyError } from "../spotify/client";
import { pluralize } from "./format";
import { CODE_UNAVAILABLE } from "./onDemand";

const OFFLINE = { title: "You're offline", detail: "Can't reach Spotify. Check your connection and try again." };
const EXPIRED = { title: "Session expired", detail: "Please sign in again." };

/** Code loaded on demand couldn't be fetched: no connection, or a newer version replaced its file. */
export function isChunkError(error: unknown): boolean {
	const message = error instanceof Error ? error.message : String(error ?? "");
	return /dynamically imported module|Importing a module script failed/i.test(message);
}

/** A wait Spotify asked for: "about 5 minutes", "about 2 hours". */
function aboutHowLong(seconds: number): string {
	const minutes = Math.max(1, Math.round(seconds / 60));
	return `about ${minutes < 90 ? pluralize(minutes, "minute") : pluralize(Math.round(minutes / 60), "hour")}`;
}

/**
 * Any error as the UI shows it. Spotify's own wording, written for developers, stays in the
 * developer log.
 */
export function errorMessage(error: unknown): { title: string; detail: string } {
	if (error instanceof SpotifyError) {
		switch (error.code) {
			case "network":
				return OFFLINE;
			case "rate_limited":
				if (error.reason === QUOTA_EXCEEDED) {
					const wait = error.retryAfter !== null && error.retryAfter >= 60 ? `It asked to wait ${aboutHowLong(error.retryAfter)}.` : "Try again later.";
					return {
						title: "Spotify's limit for your app is used up",
						detail: `Spotify allows each developer account a number of requests, shared by all its apps (Client IDs). ${wait}`,
					};
				}
				return {
					title: "Spotify asked us to slow down",
					detail:
						error.retryAfter !== null && error.retryAfter >= 60
							? `Too many requests in a short time. Spotify asked to wait ${aboutHowLong(error.retryAfter)} before trying again.`
							: "Too many requests in a short time. It can take a few minutes before Spotify accepts more.",
				};
			case "forbidden":
				// Development Mode refuses an account the app's owner hasn't added.
				if (/not (be )?registered/i.test(error.message)) {
					return {
						title: "Your Spotify account isn't on this app's list yet",
						detail:
							"Ask whoever gave you the Client ID to add your account's email under User Management in their Spotify dashboard (up to five accounts), then try again. If the app is yours, add it there yourself.",
					};
				}
				return {
					title: "Spotify didn't allow this",
					detail:
						"Since 2026, Spotify limits development apps: some data (like other people's playlists) is only available for playlists you own or collaborate on, and your account must be added under User Management in your Spotify app.",
				};
			case "restricted":
				return { title: "Not available here", detail: "Spotify doesn't allow this here. It may not be available in your country, or on this device." };
			case "premium_required":
				return { title: "Spotify Premium needed", detail: "Spotify only lets Premium accounts control playback from other apps." };
			case "no_active_device":
				return { title: "No active Spotify device", detail: "Open Spotify on your phone, computer or speaker, then try again." };
			case "not_found":
				return { title: "Not found", detail: "Spotify couldn't find this. It may have been removed or made private." };
			case "unauthorized":
				return EXPIRED;
			case "bad_request":
				return { title: "Spotify didn't accept the request", detail: "It may have changed what apps can ask for. Try again later." };
			case "server":
				return { title: "Spotify had a problem", detail: "Its servers aren't answering properly right now. Try again in a minute." };
		}
	}
	if (error instanceof AuthError && error.code === "network") return OFFLINE;
	if (error instanceof AuthError && error.code === "expired") return EXPIRED;
	if (isChunkError(error)) {
		return {
			title: "This couldn't load",
			detail: CODE_UNAVAILABLE,
		};
	}
	return { title: "Something went wrong", detail: error instanceof Error ? error.message : String(error) };
}
