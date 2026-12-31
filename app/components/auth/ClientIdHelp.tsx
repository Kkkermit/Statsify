import { KeyRound, RotateCcw, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { cn } from "../../lib/cn";
import { DESKTOP_REDIRECT_URI, envClientId, IS_DESKTOP, maskClientId, webRedirectUri } from "../../lib/env";
import { useSettings } from "../../settings/store";
import { useAskedPage } from "../../spotify/askedPage";
import { forgetAbandonedSignIn, hasAbandonedSignIn, useAuth } from "../../spotify/auth";
import { Button, IconButton } from "../ui/Button";
import { Notice } from "../ui/Feedback";

/** For the set-up screen: the saved Client ID selected to replace, and the page to open once signed in. */
const useEditState = () => ({ editClientId: true, from: useAskedPage() });

/** The Client ID sign-in will use. Signed-out people can't reach Settings, so this is their way to change a wrong one. */
export function ClientIdInUse({ className }: { className?: string }) {
	const saved = useSettings((s) => s.clientId.trim());
	const editState = useEditState();
	const id = saved || envClientId();
	if (!id) return null;
	return (
		<p className={cn("flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-sm text-muted", className)}>
			<KeyRound aria-hidden className="size-4 text-subtle" />
			<span>
				{saved ? "Client ID" : "This build's Client ID"} <code className="font-mono text-fg">{maskClientId(id)}</code>
			</span>
			<Link
				to="/setup"
				state={editState}
				aria-label="Change Client ID"
				className="inline-flex min-h-6 items-center font-semibold text-accent-text underline underline-offset-2 hover:no-underline"
			>
				Change
			</Link>
		</p>
	);
}

function RedirectHint() {
	return (
		<p className="mt-1 text-muted">
			A wrong Client ID makes Spotify answer “INVALID_CLIENT: Invalid client”. “Invalid redirect URI” means your Spotify app's Redirect URIs need exactly this one:{" "}
			<code className="text-fg [overflow-wrap:anywhere]">{IS_DESKTOP ? DESKTOP_REDIRECT_URI : webRedirectUri()}</code>
		</p>
	);
}

/**
 * Why the last sign-in didn't work. One that went to Spotify and never came back gets the same help: Spotify shows a
 * wrong Client ID on its own page.
 */
export function SignInProblem({ onRetry, onCheckClientId, className, inDialog }: { onRetry: () => void; onCheckClientId?: () => void; className?: string; inDialog?: boolean }) {
	const error = useAuth((s) => s.error);
	const signInFailed = useAuth((s) => s.signInFailed);
	const signingIn = useAuth((s) => s.signingIn);
	const navigate = useNavigate();
	const editState = useEditState();
	const [abandoned, setAbandoned] = useState(hasAbandonedSignIn);
	useEffect(() => {
		// Back from Spotify's error page, the browser may restore this page as it was left.
		const check = () => setAbandoned(hasAbandonedSignIn());
		window.addEventListener("pageshow", check);
		// The page may have opened while the desktop app waited for a sign-in that has ended since.
		const unsubscribe = useAuth.subscribe(check);
		return () => {
			window.removeEventListener("pageshow", check);
			unsubscribe();
		};
	}, []);
	// It opens under the buttons: past the window's edge on a laptop.
	const ref = useRef<HTMLDivElement>(null);
	useEffect(() => {
		// In braces: newer Chromiums return a promise, which React would take for a clean-up.
		ref.current?.scrollIntoView({ block: "nearest" });
	}, [error, abandoned, signingIn]);
	// There it takes the place of `SigningIn`, which had the focus.
	useEffect(() => {
		if (inDialog && document.activeElement === document.body) ref.current?.focus();
	}, [inDialog]);

	const actions = (
		<div className="mt-3 flex flex-wrap gap-2">
			<Button
				size="sm"
				variant="outline"
				icon={<KeyRound aria-hidden className="size-4" />}
				onClick={onCheckClientId ?? (() => navigate("/setup", { state: editState }))}
			>
				Check your Client ID
			</Button>
			<Button size="sm" variant="ghost" icon={<RotateCcw aria-hidden className="size-4" />} onClick={onRetry}>
				Try again
			</Button>
		</div>
	);

	if (signingIn) return null;
	if (error) {
		return (
			<div ref={ref} tabIndex={inDialog ? -1 : undefined} role="alert" className={cn("w-full scroll-my-6 outline-none", !inDialog && "max-w-lg", className)}>
				<Notice tone="warning" className="text-left">
					<p>{error}</p>
					{signInFailed ? (
						<>
							<RedirectHint />
							{actions}
						</>
					) : null}
				</Notice>
			</div>
		);
	}
	if (!abandoned) return null;
	return (
		<div ref={ref} role="status" className={cn("w-full max-w-lg scroll-my-6", className)}>
			<Notice className="relative pr-12 text-left">
				<p className="font-semibold text-fg">Sign-in didn't finish</p>
				<RedirectHint />
				{actions}
				{/* `!absolute`: cn() doesn't merge classes, and the button's own `relative` would win. */}
				<IconButton
					label="Dismiss"
					size="sm"
					className="!absolute top-2 right-2"
					onClick={() => {
						forgetAbandonedSignIn();
						setAbandoned(false);
					}}
				>
					<X aria-hidden className="size-4" />
				</IconButton>
			</Notice>
		</div>
	);
}
