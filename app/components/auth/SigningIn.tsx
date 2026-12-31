import { LoaderCircle } from "lucide-react";
import { useEffect, useRef } from "react";
import { useNavigate } from "react-router";
import { cn } from "../../lib/cn";
import { maskClientId } from "../../lib/env";
import { useAskedPage } from "../../spotify/askedPage";
import { cancelLogin, clientId, useAuth } from "../../spotify/auth";
import { Button } from "../ui/Button";
import { CopyButton } from "../ui/CopyButton";

/**
 * The desktop app waiting for the browser. Spotify shows a wrong Client ID or Redirect URI on its own page and never
 * calls back: "Wrong Client ID?" ends what would be a five-minute wait.
 */
export function SigningIn({ className, onChangeClientId, inDialog }: { className?: string; onChangeClientId?: () => void; inDialog?: boolean }) {
	const manualUrl = useAuth((s) => s.manualUrl);
	const navigate = useNavigate();
	const asked = useAskedPage();
	const id = clientId();
	const changeClientId = () => {
		cancelLogin();
		if (onChangeClientId) onChangeClientId();
		else navigate("/setup", { state: { editClientId: true, from: asked } });
	};
	// Takes the place of the button that started the sign-in, and its focus, which would fall back to the page's top.
	const ref = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const active = document.activeElement;
		if (!active || active === document.body) ref.current?.focus();
	}, []);
	// On the set-up page it opens under the field, which keeps the focus: past the window's edge on a laptop.
	useEffect(() => {
		// In braces: newer Chromiums return a promise, which React would take for a clean-up.
		ref.current?.scrollIntoView({ block: "nearest" });
	}, [manualUrl]);
	return (
		<div ref={ref} tabIndex={-1} role="status" className={cn("w-full scroll-my-6 text-left", inDialog ? "outline-none" : "card max-w-lg p-5", className)}>
			<p className="flex items-center gap-2 font-bold">
				<LoaderCircle aria-hidden className="size-5 shrink-0 animate-spin text-accent-text" />
				Finish signing in with Spotify in your browser
			</p>
			<p className="mt-2 text-sm text-muted">
				{manualUrl
					? "Your browser didn't open automatically. Copy this link into your browser to continue:"
					: "Approve access in the browser tab that just opened, then come back here."}
			</p>
			{manualUrl ? (
				<div className="mt-3 flex items-center gap-2 rounded-xl border border-line bg-surface-2 py-1.5 pr-1.5 pl-3">
					<code className="min-w-0 flex-1 truncate text-xs text-muted">{manualUrl}</code>
					<CopyButton value={manualUrl} label="Copy link" className="shrink-0 text-fg" />
				</div>
			) : null}
			<p className="mt-2 text-sm text-muted">
				Spotify shows “INVALID_CLIENT” instead? The Client ID{id ? <> (<code className="text-fg">{maskClientId(id)}</code>)</> : null} or the Redirect URI doesn't match your Spotify app.
			</p>
			<div className="mt-3 flex flex-wrap gap-2">
				<Button variant="outline" size="sm" onClick={changeClientId}>
					Wrong Client ID?
				</Button>
				<Button variant="ghost" size="sm" onClick={cancelLogin}>
					Cancel
				</Button>
			</div>
		</div>
	);
}
