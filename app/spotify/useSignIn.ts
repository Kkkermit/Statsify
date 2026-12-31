import { useCallback } from "react";
import { useNavigate } from "react-router";
import { useAskedPage } from "./askedPage";
import { beginLogin, clientId, useAuth } from "./auth";

/**
 * Starts sign-in, or opens the set-up guide if there's no Client ID yet. Signed out, it opens the page asked for;
 * signing in again stays on the page on screen; from the demo it starts afresh, as an account has none of the demo's
 * playlists, albums and artists.
 */
export function useSignIn(): () => void {
	const navigate = useNavigate();
	const asked = useAskedPage();
	return useCallback(() => {
		if (!clientId()) {
			navigate("/setup", { state: { from: asked } });
			return;
		}
		const { status } = useAuth.getState();
		const { pathname, search, hash } = window.location;
		beginLogin(status === "signed-in" ? pathname + search + hash : asked)
			.then((signedIn) => signedIn && status === "demo" && navigate("/", { replace: true }))
			// The landing page, or the dialog that shows the wait, says so from `useAuth().error`.
			.catch(() => undefined);
	}, [navigate, asked]);
}
