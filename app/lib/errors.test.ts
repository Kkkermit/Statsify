import { describe, expect, it } from "vitest";
import { AuthError } from "../spotify/auth";
import { SpotifyError, type SpotifyErrorCode } from "../spotify/client";
import { errorMessage } from "./errors";

const CODES: SpotifyErrorCode[] = [
	"unauthorized",
	"forbidden",
	"premium_required",
	"no_active_device",
	"not_found",
	"rate_limited",
	"bad_request",
	"server",
	"network",
	"restricted",
];

describe("errorMessage", () => {
	it.each(CODES)("explains %s in its own words, never Spotify's developer wording", (code) => {
		const { title, detail } = errorMessage(new SpotifyError("Player command failed: Restriction violated", 403, code));
		expect(title).not.toBe("Something went wrong");
		expect(detail).not.toMatch(/Player command failed|Restriction violated/);
		expect(detail).toMatch(/[.!]$/);
	});

	it("says how long Spotify asked to wait, when it is long enough to matter", () => {
		const limited = (retryAfter: number | null) =>
			errorMessage(new SpotifyError("API rate limit exceeded", 429, "rate_limited", retryAfter)).detail;
		expect(limited(null)).toMatch(/a few minutes/);
		expect(limited(5)).toMatch(/a few minutes/);
		expect(limited(600)).toMatch(/about 10 minutes/);
		expect(limited(7200)).toMatch(/about 2 hours/);
	});

	it("tells a used-up quota from asking too fast", () => {
		const { title, detail } = errorMessage(new SpotifyError("Quota exceeded", 429, "rate_limited", 68167, "QUOTA_EXCEEDED"));
		expect(title).toMatch(/limit for your app is used up/);
		expect(detail).toMatch(/shared by all its apps/);
		expect(detail).toMatch(/about 19 hours/);
	});

	it("tells an account missing from the app's user list that its owner has to add it", () => {
		const { title, detail } = errorMessage(
			new SpotifyError("User not registered in the Developer Dashboard", 403, "forbidden"),
		);
		expect(title).toBe("Your Spotify account isn't on this app's list yet");
		expect(detail).toMatch(/^Ask whoever gave you the Client ID to add your account's email under User Management/);
		expect(detail).toMatch(/If the app is yours, add it there yourself/);
	});

	it("recognises Spotify's other wording for an account missing from the user list", () => {
		const { title } = errorMessage(
			new SpotifyError(
				"Check settings on developer.spotify.com/dashboard, the user may not be registered.",
				403,
				"forbidden",
			),
		);
		expect(title).toMatch(/isn't on this app's list/);
	});

	it("says code that couldn't be downloaded in plain words, with no file address", () => {
		for (const message of [
			"Failed to fetch dynamically imported module: https://statsify.example/assets/extraWidgets-BuQRqA3y.js",
			"error loading dynamically imported module: https://statsify.example/assets/extraWidgets-BuQRqA3y.js",
			"Importing a module script failed.",
		]) {
			const { title, detail } = errorMessage(new TypeError(message));
			expect(title).toBe("This couldn't load");
			expect(detail).toMatch(/^Part of the app couldn't be downloaded\./);
			expect(detail).not.toMatch(/https?:|module/);
		}
	});

	it("explains sign-in problems that reach a view like the API's own", () => {
		expect(errorMessage(new AuthError("Not signed in", "expired")).title).toBe("Session expired");
		expect(errorMessage(new AuthError("Can't reach Spotify.", "network")).title).toBe("You're offline");
	});
});
