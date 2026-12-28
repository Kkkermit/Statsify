import { useCallback } from "react";
import { useNavigate } from "react-router";
import { beginLogin, clientId } from "./auth";

/** Starts sign-in and lands on the Overview, or opens the set-up guide if there's no Client ID yet. */
export function useSignIn(): () => void {
	const navigate = useNavigate();
	return useCallback(() => {
		if (!clientId()) {
			navigate("/setup");
			return;
		}
		beginLogin()
			.then((signedIn) => signedIn && navigate("/", { replace: true }))
			// The landing page shows failures from `useAuth().error`.
			.catch(() => undefined);
	}, [navigate]);
}
