/**
 * Asking for a permission the current sign-in doesn't have, because the feature that needs it came
 * later. Every such feature asks through one dialog (`components/auth/ConsentDialog.tsx`); signing in
 * again grants every scope Statsify uses.
 */
import { create } from "zustand";
import { hasScope, useAuth } from "./auth";
import { SpotifyError } from "./client";

/** What the user was doing, which the dialog explains in those words. */
export type ConsentFeature = "playlists" | "like" | "add" | "browser";

export const useConsent = create<{ feature: ConsentFeature | null }>(() => ({ feature: null }));

export function askConsent(feature: ConsentFeature): void {
	useConsent.setState({ feature });
}

export function closeConsent(): void {
	useConsent.setState({ feature: null });
}

/** Whether the sign-in has every scope; if not, asks for them. */
export function ensureScopes(scopes: string[], feature: ConsentFeature): boolean {
	if (scopes.every(hasScope)) return true;
	askConsent(feature);
	return false;
}

/** Spotify's 403 for a missing scope, seen when the sign-in didn't record its scopes (see `hasScope`). */
export const isMissingScope = (err: unknown): boolean =>
	err instanceof SpotifyError && err.status === 403 && /scope/i.test(err.message);

// A question about the previous account is no question for the next one.
useAuth.subscribe((state, previous) => {
	if (state.status !== previous.status || state.session !== previous.session) closeConsent();
});
