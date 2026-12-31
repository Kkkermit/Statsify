import { ArrowLeft, ExternalLink, KeyRound } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { Logo } from "../components/brand/Logo";
import { TitleBar } from "../components/layout/TitleBar";
import { Button } from "../components/ui/Button";
import { CopyButton } from "../components/ui/CopyButton";
import { Notice } from "../components/ui/Feedback";
import { SignInProblem } from "../components/auth/ClientIdHelp";
import { SigningIn } from "../components/auth/SigningIn";
import { clientIdIn, DESKTOP_REDIRECT_URI, envClientId, IS_DESKTOP, isLocalhostOrigin, isValidClientId, maskClientId, SETUP_GUIDE_URL, SPOTIFY_DASHBOARD_URL, webRedirectUri } from "../lib/env";
import { useArrivalFocus, useDocumentTitle } from "../lib/hooks";
import { toast } from "../lib/notify";
import { openExternal } from "../lib/platform";
import { useSettings } from "../settings/store";
import { useAskedPage } from "../spotify/askedPage";
import { beginLogin, useAuth } from "../spotify/auth";

function CopyField({ value, label }: { value: string; label: string }) {
	return (
		<div className="mt-2 flex items-center gap-2 rounded-xl border border-line bg-surface-2 py-1.5 pr-1.5 pl-4">
			<code aria-label={label} className="min-w-0 flex-1 text-sm break-all text-fg">
				{value}
			</code>
			<CopyButton value={value} label="Copy" className="text-muted transition-colors hover:text-fg" />
		</div>
	);
}

/**
 * Where each user pastes the Client ID of a Spotify app of their own, kept only on this device, and where a wrong one
 * gets fixed: signed-out people can't reach Settings.
 */
export default function Setup() {
	useDocumentTitle("Set up Spotify access");
	const saved = useSettings((s) => s.clientId);
	const set = useSettings((s) => s.set);
	const status = useAuth((s) => s.status);
	const signingIn = useAuth((s) => s.signingIn);
	const navigate = useNavigate();
	const location = useLocation();
	const asked = useAskedPage();
	const [value, setValue] = useState(saved);
	const [touched, setTouched] = useState(false);
	const fieldRef = useRef<HTMLInputElement>(null);
	const helpRef = useRef<HTMLParagraphElement>(null);
	const headingRef = useRef<HTMLHeadingElement>(null);
	useArrivalFocus(headingRef);
	const buildId = envClientId();
	// Empty is fine when the build has a Client ID of its own.
	const valid = isValidClientId(value) || (!value.trim() && Boolean(buildId));
	const redirectUri = IS_DESKTOP ? DESKTOP_REDIRECT_URI : webRedirectUri();

	/** Selected, since a wrong ID is usually replaced with a fresh paste. */
	const editField = () => {
		fieldRef.current?.focus();
		fieldRef.current?.select();
	};
	const editRequested = Boolean((location.state as { editClientId?: unknown } | null)?.editClientId);
	useEffect(() => {
		if (!editRequested) return;
		fieldRef.current?.focus();
		fieldRef.current?.select();
	}, [editRequested]);

	const signIn = () =>
		beginLogin(asked)
			.then((signedIn) => signedIn && navigate(asked ?? "/", { replace: true }))
			.catch(() => undefined);

	/** Also for "Try again": back from Spotify's INVALID_CLIENT, people paste the right ID and press either button. */
	const saveAndSignIn = () => {
		setTouched(true);
		if (!valid) {
			// Screen readers read the field as invalid with the message below it, which sits just past a laptop's window.
			fieldRef.current?.focus();
			helpRef.current?.scrollIntoView({ block: "nearest" });
			return;
		}
		set("clientId", value.trim());
		toast("Client ID saved", { tone: "success" });
		void signIn();
	};

	const submit = (e: FormEvent) => {
		e.preventDefault();
		saveAndSignIn();
	};

	const clear = () => {
		set("clientId", "");
		setValue("");
		setTouched(false);
		toast("Client ID removed", { tone: "success" });
		fieldRef.current?.focus();
	};

	const steps = [
		{
			title: "Create a free Spotify app",
			body: (
				<>
					Open the Spotify Developer Dashboard, sign in with your Spotify account and choose <strong className="text-fg">Create app</strong>. Any name works, for example “My Stats”. The account that creates it needs{" "}
					<strong className="text-fg">Spotify Premium</strong>; if yours doesn't have it, someone with Premium can create the app and add you in step 3.
					<div className="mt-3">
						<Button variant="outline" size="sm" wrap icon={<ExternalLink aria-hidden className="size-4" />} onClick={() => void openExternal(SPOTIFY_DASHBOARD_URL)}>
							Open the dashboard
						</Button>
					</div>
				</>
			),
		},
		{
			title: "Add this Redirect URI",
			body: (
				<>
					On Spotify's form, paste it exactly into <strong className="text-fg">Redirect URIs</strong>, tick <strong className="text-fg">Web API</strong> and{" "}
					<strong className="text-fg">Web Playback SDK</strong>, then choose <strong className="text-fg">Save</strong>.
					<CopyField value={redirectUri} label="Redirect URI" />
					{isLocalhostOrigin() ? (
						<Notice tone="warning" className="mt-3">
							Spotify doesn't accept “localhost”. Open this app at {window.location.origin.replace("localhost", "127.0.0.1")} instead.
						</Notice>
					) : null}
				</>
			),
		},
		{
			title: "Allow your account",
			body: (
				<>
					New apps run in Development Mode. Under <strong className="text-fg">User Management</strong>, add the email of each Spotify account that will use the app (up to 5).
				</>
			),
		},
		{
			title: "Paste your Client ID",
			body: <>Copy the Client ID from your app's Basic Information page. It's a public identifier, not a password; there is no secret to paste.</>,
		},
	];

	return (
		<div className="flex h-dvh flex-col">
			<TitleBar />
			<div className="flex-1 overflow-y-auto">
				<main id="main" tabIndex={-1} className="mx-auto max-w-2xl animate-rise px-5 py-10 outline-none sm:px-8 sm:py-14">
					<Link to="/" state={{ from: asked }} className="inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-fg">
						<ArrowLeft aria-hidden className="size-4" /> Back
					</Link>
					<div className="mt-6 flex items-center gap-4">
						<Logo className="size-14" title={null} />
						<div>
							<p className="eyebrow">One-time setup · about 2 minutes</p>
							<h1 ref={headingRef} tabIndex={-1} className="mt-1 text-3xl font-extrabold tracking-tight outline-none sm:text-4xl">Connect to Spotify</h1>
						</div>
					</div>
					<p className="mt-5 leading-relaxed text-muted">
						Spotify requires every app to have its own Client ID. Because this app runs entirely on your device with no server, you create a free one in your own Spotify account.
					</p>
					<p className="mt-3 leading-relaxed text-muted">
						Has someone given you a Client ID? Ask them to add your Spotify account's email to their app, then{" "}
						<button type="button" onClick={editField} className="min-h-6 font-semibold text-fg underline underline-offset-2 hover:text-accent-text">
							go straight to the field
						</button>
						.
					</p>
					<Button variant="outline" size="sm" wrap className="mt-4" icon={<ExternalLink aria-hidden className="size-4" />} onClick={() => void openExternal(SETUP_GUIDE_URL)}>
						Step-by-step guide
					</Button>

					<ol className="mt-8 space-y-4">
						{steps.map((step, i) => (
							<li key={step.title} className="card flex gap-4 p-5 sm:p-6">
								<span className="grid size-8 shrink-0 place-items-center rounded-full bg-accent text-sm font-extrabold text-accent-ink">{i + 1}</span>
								<div className="min-w-0 flex-1">
									<h2 className="font-bold">{step.title}</h2>
									<div className="mt-1.5 text-sm leading-relaxed text-muted">{step.body}</div>
								</div>
							</li>
						))}
					</ol>

					<form onSubmit={submit} className="card mt-4 p-5 sm:p-6" noValidate>
						{/* As tall as the button, so the field doesn't move when the button comes and goes. */}
						<div className="flex min-h-9 items-center justify-between gap-3">
							<label htmlFor="client-id" className="font-bold">
								Client ID
							</label>
							{/* A signed-in session needs this ID to stay valid: it changes in Settings instead. */}
							{saved && status !== "signed-in" && !signingIn ? (
								<Button variant="ghost" size="sm" className="-mr-4" onClick={clear}>
									Clear saved ID
								</Button>
							) : null}
						</div>
						<div className="mt-2 flex flex-col gap-3 sm:flex-row sm:items-start">
							<div className="min-w-0 flex-1">
								<div className="relative">
									<KeyRound aria-hidden className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-subtle" />
									<input
										ref={fieldRef}
										id="client-id"
										value={value}
										onChange={(e) => setValue(clientIdIn(e.target.value))}
										onBlur={() => setTouched(Boolean(value.trim()))}
										autoComplete="off"
										spellCheck={false}
										inputMode="text"
										placeholder="32 characters, e.g. 1a2b3c…"
										aria-invalid={touched && !valid}
										aria-describedby="client-id-help"
										className="h-12 w-full rounded-xl border border-line-strong bg-surface-2 pr-4 pl-10 font-mono text-sm text-fg placeholder:font-sans field-focus placeholder:text-subtle aria-invalid:border-danger"
									/>
								</div>
								<p ref={helpRef} id="client-id-help" className={touched && !valid ? "mt-2 scroll-mb-4 text-sm text-danger" : "mt-2 scroll-mb-4 text-sm text-subtle"}>
									{touched && !valid
										? value.trim()
											? "That doesn't look right. A Client ID is 32 characters: numbers and the letters a to f."
											: "Paste your Client ID here first: the 32 letters and numbers from your Spotify app."
										: buildId && !value.trim()
											? `Leave it empty to use this build's Client ID (${maskClientId(buildId)}).`
											: "Stored only on this device. You can change it here, or in Settings once you're signed in."}
								</p>
							</div>
							{/* `!`: cn() doesn't merge classes, and the size's own height would win. */}
							<Button type="submit" size="lg" className="!h-12" disabled={signingIn}>
								Save and sign in
							</Button>
						</div>
						{signingIn ? (
							<div className="mt-4">
								<SigningIn className="!max-w-none" onChangeClientId={editField} />
							</div>
						) : null}
						<SignInProblem onRetry={saveAndSignIn} onCheckClientId={editField} className="mt-4 !max-w-none" />
					</form>
				</main>
			</div>
		</div>
	);
}
