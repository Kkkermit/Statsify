import { ArrowDownToLine, ExternalLink, FolderDown, KeyRound, LogIn, LogOut, RotateCcw, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { updateAccountData } from "../../accountData/storage";
import { useHistory } from "../../history/store";
import { clientIdIn, DESKTOP_REDIRECT_URI, envClientId, isValidClientId, REPO_URL, webRedirectUri } from "../../lib/env";
import { toast } from "../../lib/notify";
import { appInfo, IS_DESKTOP, openExternal } from "../../lib/platform";
import { clearLibraryCache } from "../../library/keptLists";
import { clearLyricsCache } from "../../lyrics/cache";
import { clearArtCache } from "../../media/art";
import { useColors } from "../../settings/colors";
import { appearanceOf, useSettings } from "../../settings/store";
import { clientId as activeClientId, signOut, useAuth } from "../../spotify/auth";
import { queryClient, useMe } from "../../spotify/queries";
import { useSignIn } from "../../spotify/useSignIn";
import { Button, ButtonLink } from "../ui/Button";
import { Switch } from "../ui/Controls";
import { Dialog, DialogActions } from "../ui/Dialog";
import { Notice } from "../ui/Feedback";
import { SettingRow, SettingsGroup } from "./SettingsLayout";

function ClientIdForm() {
	const clientId = useSettings((s) => s.clientId);
	const set = useSettings((s) => s.set);
	const signedIn = useAuth((s) => s.status === "signed-in");
	const [draft, setDraft] = useState(clientId);
	const [invalid, setInvalid] = useState(false);
	const [confirming, setConfirming] = useState(false);
	const errorRef = useRef<HTMLParagraphElement>(null);
	// The focused field can sit right above the player bar, with the reason hidden behind it.
	useEffect(() => {
		if (invalid) errorRef.current?.scrollIntoView({ block: "nearest" });
	}, [invalid]);
	const save = () => {
		set("clientId", draft.trim());
		toast("Client ID saved", { tone: "success" });
	};
	return (
		// The dialog stays in this row: beside the form it would be a row of its own, with a divider and padding.
		<div className="py-4">
			<form
				onSubmit={(e) => {
					e.preventDefault();
					if (!isValidClientId(draft)) {
						setInvalid(true);
						document.getElementById("settings-client-id")?.focus();
						return;
					}
					setInvalid(false);
					// Tokens can only be refreshed with the Client ID that issued them, so another ID ends the sign-in: ask first.
					if (signedIn && draft.trim() !== (activeClientId() ?? "")) setConfirming(true);
					else save();
				}}
			>
				<label htmlFor="settings-client-id" className="block font-medium">
					Spotify Client ID
				</label>
				<p className="mt-0.5 text-sm text-muted">
					{envClientId() && !clientId ? "Using the Client ID from this build's .env file." : "From your app in the Spotify Developer Dashboard."} Redirect URI:{" "}
					<code className="text-fg [overflow-wrap:anywhere]">{IS_DESKTOP ? DESKTOP_REDIRECT_URI : webRedirectUri()}</code>
				</p>
				<div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-start">
					<div className="min-w-0 flex-1">
						<div className="relative">
							<KeyRound aria-hidden className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-subtle" />
							<input
								id="settings-client-id"
								value={draft}
								onChange={(e) => setDraft(clientIdIn(e.target.value))}
								spellCheck={false}
								autoComplete="off"
								placeholder="32-character Client ID"
								aria-invalid={invalid || undefined}
								aria-describedby={invalid ? "settings-client-id-error" : undefined}
								className="h-11 w-full rounded-full border border-line-strong bg-surface-2 pr-4 pl-10 font-mono text-sm placeholder:font-sans field-focus placeholder:text-subtle aria-invalid:border-danger"
							/>
						</div>
						{invalid ? (
							<p ref={errorRef} id="settings-client-id-error" className="mt-2 text-sm text-danger">
								{draft.trim() ? "That Client ID doesn't look right. It should be 32 characters: numbers and the letters a to f." : "Paste a Client ID here first: the 32 letters and numbers from your Spotify app."}
							</p>
						) : null}
					</div>
					<Button type="submit" variant="outline">
						Save
					</Button>
				</div>
			</form>
			<Dialog
				open={confirming}
				onClose={() => setConfirming(false)}
				title="Change the Client ID?"
				description="Your sign-in belongs to the current Client ID, so changing it signs you out. Sign in again afterwards to use the new one."
			>
				<DialogActions>
					<Button variant="ghost" onClick={() => setConfirming(false)}>
						Keep the current ID
					</Button>
					<Button
						icon={<LogOut aria-hidden className="size-4" />}
						onClick={() => {
							setConfirming(false);
							save();
							signOut("Client ID changed. Sign in again to use the new one.");
						}}
					>
						Change and sign out
					</Button>
				</DialogActions>
			</Dialog>
		</div>
	);
}

function EraseDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
	const [erasing, setErasing] = useState(false);
	const [failed, setFailed] = useState<string | null>(null);
	const closed = useRef(false);
	const close = () => {
		closed.current = true;
		setFailed(null);
		onClose();
	};
	const eraseAndSignOut = async () => {
		closed.current = false;
		setErasing(true);
		setFailed(null);
		try {
			// The history is kept under the account's id, unknown until Spotify has given it (offline, say).
			const { owner, clear } = useHistory.getState();
			if (!owner) throw new Error("Statsify hasn't loaded this account's history yet: Spotify hasn't said who you are. Check your connection and try again.");
			await Promise.all([updateAccountData(owner, () => null), clearLyricsCache(), clearLibraryCache()]);
			// Last: until signed out, new plays from Spotify are saved as they come.
			await clear();
			clearArtCache();
		} catch (err) {
			// Still signed in: the data was to go first.
			const why = err instanceof Error ? err.message : String(err);
			if (closed.current) toast("Couldn't erase your data", { tone: "error", description: why });
			else setFailed(why);
			return;
		} finally {
			setErasing(false);
		}
		close();
		signOut("You're signed out, and this account's listening history was removed from this device.");
	};
	return (
		<Dialog
			open={open}
			onClose={close}
			title="Sign out and erase local data?"
			description="Deletes this account's listening history, what was kept of its export, and the copies of its playlists, covers and lyrics from this device, then signs you out. Your settings, Client ID, folders, pins and lyrics timing stay here, and so does the history of any other account you've used. Nothing changes on Spotify."
		>
			{failed ? (
				<p role="alert" className="text-sm text-danger">
					Couldn't erase it, so you're still signed in. {failed}
				</p>
			) : null}
			<DialogActions>
				<Button variant="ghost" onClick={close}>
					{erasing ? "Close" : "Cancel"}
				</Button>
				<Button variant="danger" icon={<Trash2 aria-hidden className="size-4" />} disabled={erasing} onClick={() => void eraseAndSignOut()}>
					{erasing ? "Erasing…" : "Erase and sign out"}
				</Button>
			</DialogActions>
		</Dialog>
	);
}

export function AccountSettings() {
	const status = useAuth((st) => st.status);
	const { data: me } = useMe();
	const signIn = useSignIn();
	const [confirmErase, setConfirmErase] = useState(false);
	return (
		<>
			<SettingsGroup title="Account">
				<SettingRow label={status === "demo" ? "Demo mode" : "Spotify account"} description={status === "signed-in" ? `Signed in${me ? ` as ${me.displayName}` : ""}` : "Using generated sample data"}>
					{status === "signed-in" ? (
						<div className="flex flex-wrap gap-2">
							<Button variant="outline" size="sm" icon={<LogOut aria-hidden className="size-4" />} onClick={() => signOut()}>
								Sign out
							</Button>
							<Button variant="danger" size="sm" icon={<Trash2 aria-hidden className="size-4" />} onClick={() => setConfirmErase(true)}>
								Sign out and erase data
							</Button>
						</div>
					) : (
						<Button size="sm" icon={<LogIn aria-hidden className="size-4" />} onClick={signIn}>
							Use my Spotify
						</Button>
					)}
				</SettingRow>
				<ClientIdForm />
			</SettingsGroup>
			{/* Outside the group, which draws a divider above each child. */}
			<EraseDialog open={confirmErase} onClose={() => setConfirmErase(false)} />
		</>
	);
}

function resetAppearance() {
	const look = appearanceOf(useSettings.getState());
	const { set: _set, reset: _reset, ...colours } = useColors.getState();
	useSettings.getState().reset();
	useColors.getState().reset();
	toast("Appearance reset", {
		action: {
			label: "Undo",
			run: () => {
				useSettings.setState(look);
				useColors.setState(colours);
			},
		},
	});
}

export function AboutSettings() {
	const set = useSettings((s) => s.set);
	const checkForUpdates = useSettings((s) => s.checkForUpdates);
	const [version, setVersion] = useState<string | null>(null);
	useEffect(() => {
		void appInfo().then((info) => setVersion(info ? `${info.version} · ${info.os} ${info.arch}` : null));
	}, []);
	return (
		<SettingsGroup title="Data & about">
			<SettingRow label="Your Spotify export" description="Import your data, and see or remove what's kept from it.">
				<ButtonLink to="/import" variant="outline" size="sm" icon={<FolderDown aria-hidden className="size-4" />}>
					Manage
				</ButtonLink>
			</SettingRow>
			<SettingRow label="Clear cached Spotify data" description="Refetches stats and playlists. Your imported history is kept.">
				<Button
					variant="outline"
					size="sm"
					icon={<Trash2 aria-hidden className="size-4" />}
					onClick={() => {
						clearArtCache();
						void clearLibraryCache();
						// `clear()` would leave what is on screen holding answers that nothing updates any more.
						queryClient.removeQueries({ predicate: (q) => q.getObserversCount() === 0 });
						void queryClient.invalidateQueries();
						toast("Cache cleared", { tone: "success" });
					}}
				>
					Clear cache
				</Button>
			</SettingRow>
			<SettingRow label="Reset appearance" description="Puts back everything under Appearance: Midnight, the green accent, no tint, not see-through, and interface size at 100%.">
				<Button
					variant="outline"
					size="sm"
					icon={<RotateCcw aria-hidden className="size-4" />}
					onClick={resetAppearance}
				>
					Reset
				</Button>
			</SettingRow>
			{IS_DESKTOP ? (
				<Switch
					label="Check for updates"
					description="Asks GitHub every few hours whether there's a new version. Nothing is downloaded or installed until you say so."
					checked={checkForUpdates}
					onChange={(v) => set("checkForUpdates", v)}
				/>
			) : null}
			<SettingRow label="Statsify" description={version ? `Version ${version}` : "Web version"}>
				<div className="flex flex-wrap gap-2">
					{IS_DESKTOP ? (
						<ButtonLink to="/updates" variant="outline" size="sm" icon={<ArrowDownToLine aria-hidden className="size-4" />}>
							Updates
						</ButtonLink>
					) : null}
					<Button variant="ghost" size="sm" icon={<ExternalLink aria-hidden className="size-4" />} onClick={() => void openExternal(REPO_URL)}>
						GitHub
					</Button>
				</div>
			</SettingRow>
			<div className="pt-4">
				<Notice>Statsify is open source and not affiliated with Spotify AB. It talks only to Spotify{IS_DESKTOP ? ", to GitHub to ask for new versions," : ""} and to LRCLIB for lyrics, which gets a song's title, artist, album and length. Everything else stays on this device.</Notice>
			</div>
		</SettingsGroup>
	);
}
