import { useState } from "react";
import { announce } from "../../lib/notify";
import { cancelLogin, useAuth } from "../../spotify/auth";
import { closeConsent, useConsent, type ConsentFeature } from "../../spotify/consent";
import { useSignIn } from "../../spotify/useSignIn";
import { Button } from "../ui/Button";
import { Dialog, DialogActions } from "../ui/Dialog";
import { SignInProblem } from "./ClientIdHelp";
import { SigningIn } from "./SigningIn";

const COPY: Record<ConsentFeature, { title: string; description: string; could: string }> = {
	playlists: {
		title: "Allow Statsify to save playlists",
		description:
			"Saving a playlist needs one more permission from Spotify: to create private playlists in your account.",
		could: "save playlists",
	},
	like: {
		title: "Allow Statsify to like songs",
		description:
			"Liking a song needs one more permission from Spotify: to add songs to your Liked Songs and remove them.",
		could: "like songs",
	},
	add: {
		title: "Allow Statsify to add to your playlists",
		description:
			"Adding a song needs one more permission from Spotify: to add songs to playlists you own or collaborate on.",
		could: "add songs to your playlists",
	},
	browser: {
		title: "Allow Statsify to play in this browser",
		description:
			"Spotify's web player needs one more permission: your account's email address, which it checks and Statsify never reads.",
		could: "play in this browser",
	},
};

/**
 * For features whose permission was added after the current sign-in, opened through `ensureScopes` or `askConsent`. On
 * the desktop it also shows any sign-in begun inside the app: the wait for the browser, and why it failed.
 */
export function ConsentDialog() {
	const feature = useConsent((s) => s.feature);
	const signingIn = useAuth((s) => s.signingIn);
	const failed = useAuth((s) => s.error !== null);
	const signIn = useSignIn();
	// A failure is shown here only if the wait was.
	const [waited, setWaited] = useState(false);
	const showsSignIn = signingIn || (waited && failed);
	if (showsSignIn !== waited) setWaited(showsSignIn);

	if (showsSignIn) {
		return (
			<Dialog
				open
				onClose={signingIn ? cancelLogin : () => useAuth.getState().setError(null)}
				title={signingIn ? "Sign in with Spotify" : "Sign-in didn't finish"}
				description={signingIn ? "Until you've signed in, everything here stays as it is." : "Everything here is as it was."}
			>
				{signingIn ? <SigningIn inDialog /> : <SignInProblem onRetry={signIn} inDialog />}
			</Dialog>
		);
	}
	const copy = feature ? COPY[feature] : COPY.playlists;
	return (
		<Dialog open={feature !== null} onClose={closeConsent} title={copy.title} description={copy.description}>
			<p className="text-sm text-muted">
				You signed in before Statsify could {copy.could}, so Spotify hasn't given it that permission yet. Sign in again
				and approve it; nothing else changes, and your stats stay as they are.
			</p>
			<DialogActions>
				<Button variant="ghost" onClick={closeConsent}>
					Not now
				</Button>
				<Button
					onClick={() => {
						closeConsent();
						announce("Opening Spotify to sign in again");
						signIn();
					}}
				>
					Sign in again
				</Button>
			</DialogActions>
		</Dialog>
	);
}
