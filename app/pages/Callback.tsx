import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { Logo } from "../components/brand/Logo";
import { ButtonLink } from "../components/ui/Button";
import { Spinner } from "../components/ui/Feedback";
import { useDocumentTitle } from "../lib/hooks";
import { resolveStartPath, START_STATE } from "../settings/startPage";
import { AuthError, completeLogin, mayBeClientId, pageAfterSignIn, useAuth } from "../spotify/auth";

// The authorisation code works once, and React's StrictMode runs effects twice.
let handledUrl: string | null = null;
let inflight: Promise<void> | null = null;

/** Browser only: where Spotify sends the browser back after the user approves access. */
export default function Callback() {
	useDocumentTitle("Signing in");
	const navigate = useNavigate();
	const [error, setError] = useState<{ message: string; clientId: boolean; spent: boolean } | null>(null);
	const signedIn = useAuth((s) => s.status === "signed-in");
	const [asked] = useState(pageAfterSignIn);
	const back = { from: asked };

	useEffect(() => {
		const url = window.location.href;
		if (handledUrl !== url) {
			handledUrl = url;
			inflight = completeLogin(url);
		}
		let active = true;
		inflight
			// Not "/": reached by navigating, that opens the Overview, not the start page.
			?.then(() => active && (asked ? navigate(asked, { replace: true }) : navigate(resolveStartPath(), { replace: true, state: START_STATE })))
			.catch((err: unknown) => active && setError({ message: err instanceof Error ? err.message : String(err), clientId: mayBeClientId(err), spent: err instanceof AuthError && err.code === "state_mismatch" }));
		return () => {
			active = false;
		};
	}, [navigate, asked]);

	return (
		<main id="main" className="grid min-h-dvh place-items-center px-6">
			<div className="flex max-w-md flex-col items-center gap-5 text-center">
				<Logo animated={!error} className="size-20" />
				{error?.spent && signedIn ? (
					// Back from the app leads to Spotify's page, which sends the browser here again.
					<>
						<h1 className="text-2xl font-bold">You're already signed in</h1>
						<p role="alert" className="text-muted">
							This sign-in link is invalid or has expired, but your sign-in still works.
						</p>
						<ButtonLink to="/">Open Statsify</ButtonLink>
					</>
				) : error ? (
					<>
						<h1 className="text-2xl font-bold">Sign-in didn't finish</h1>
						<p role="alert" className="text-muted">
							{error.message}
							{signedIn ? " You're still signed in as before." : null}
						</p>
						<div className="flex flex-wrap justify-center gap-3">
							<ButtonLink to="/" state={back}>{signedIn ? "Open Statsify" : "Back to start"}</ButtonLink>
							{error.clientId ? (
								<ButtonLink to="/setup" state={{ editClientId: true, ...back }} variant="outline">
									Check your Client ID
								</ButtonLink>
							) : null}
						</div>
					</>
				) : (
					<>
						<h1 className="text-2xl font-bold">Signing you in…</h1>
						<Spinner label="Completing sign-in" />
					</>
				)}
			</div>
		</main>
	);
}
