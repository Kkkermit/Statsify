import { useCallback } from "react";
import { useNavigate } from "react-router";
import { beginLogin, clientId, isDemo } from "./auth";

/**
 * Starts sign-in, or opens the set-up guide if there's no Client ID yet. Signing in again stays on the page on screen;
 * from the demo it lands on the Overview, as an account has none of the demo's playlists, albums and artists.
 */
export function useSignIn(): () => void {
	const navigate = useNavigate();
	return useCallback(() => {
		if (!clientId()) {
			navigate("/setup");
			return;
		}
		const fromDemo = isDemo();
		beginLogin()
			.then((signedIn) => signedIn && fromDemo && navigate("/", { replace: true }))
			// The landing page, or the dialog that shows the wait, says so from `useAuth().error`.
			.catch(() => undefined);
	}, [navigate]);
}
