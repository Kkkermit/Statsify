import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { Logo } from "../components/brand/Logo";
import { ButtonLink } from "../components/ui/Button";
import { Spinner } from "../components/ui/Feedback";
import { useDocumentTitle } from "../lib/hooks";
import { resolveStartPath, START_STATE } from "../settings/startPage";
import { completeLogin, mayBeClientId } from "../spotify/auth";

// The authorisation code is single-use; guard against React StrictMode's double effect.
let handledUrl: string | null = null;
let inflight: Promise<void> | null = null;

/** Browser build only: Spotify redirects here after the user approves access. */
export default function Callback() {
	useDocumentTitle("Signing in");
	const navigate = useNavigate();
	const [error, setError] = useState<{ message: string; clientId: boolean } | null>(null);

	useEffect(() => {
		const url = window.location.href;
		if (handledUrl !== url) {
			handledUrl = url;
			inflight = completeLogin(url);
		}
		let active = true;
		inflight
			// Straight to the start page: the Overview's address, reached by navigating, opens the Overview.
			?.then(() => active && navigate(resolveStartPath(), { replace: true, state: START_STATE }))
			.catch((err: unknown) => active && setError({ message: err instanceof Error ? err.message : String(err), clientId: mayBeClientId(err) }));
		return () => {
			active = false;
		};
	}, [navigate]);

	return (
		<main id="main" className="grid min-h-dvh place-items-center px-6">
			<div className="flex max-w-md flex-col items-center gap-5 text-center">
				<Logo animated={!error} className="size-20" />
				{error ? (
					<>
						<h1 className="text-2xl font-bold">Sign-in didn't finish</h1>
						<p role="alert" className="text-muted">
							{error.message}
						</p>
						<div className="flex flex-wrap justify-center gap-3">
							<ButtonLink to="/">Back to start</ButtonLink>
							{error.clientId ? (
								<ButtonLink to="/setup" state={{ editClientId: true }} variant="outline">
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
