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
		/** For `rate_limited`: seconds Spotify asked to wait, or null when it didn't say. */
		public readonly retryAfter: number | null = null,
		/** Spotify's own code for it, such as `QUOTA_EXCEEDED`. */
		public readonly reason: string | null = null,
	) {
		super(message);
		this.name = "SpotifyError";
	}
}

/** A 429's `reason` when the app's quota is used up, which can take most of a day to come back. */
export const QUOTA_EXCEEDED = "QUOTA_EXCEEDED";
