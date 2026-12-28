import { Crown, LoaderCircle, MonitorSpeaker, WifiOff, X } from "lucide-react";
import { useState, type ReactNode } from "react";
import { SPOTIFY_DOWNLOAD_URL } from "../../lib/env";
import { IS_MAC, openExternal } from "../../lib/platform";
import { usePlayer } from "../../player/store";
import { IconButton } from "../ui/Button";

/** One line of the banner; the icon stays beside the first line of text when it wraps. */
function Banner({ role, icon, onDismiss, children }: { role: "status" | "alert"; icon: ReactNode; onDismiss?: () => void; children: ReactNode }) {
	return (
		<div role={role} className="flex items-center gap-2 border-b border-line px-4 py-2 text-sm text-muted">
			<div className="flex min-w-0 flex-1 items-start gap-2">
				<span className="grid h-5 shrink-0 place-items-center">{icon}</span>
				<div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">{children}</div>
			</div>
			{onDismiss ? (
				<IconButton label="Dismiss" size="sm" onClick={onDismiss}>
					<X aria-hidden className="size-4" />
				</IconButton>
			) : null}
		</div>
	);
}

/**
 * Why a press did nothing (no Premium, no device, offline), and what to do. Also shown in what covers the player
 * bar: the full-screen player and the Queue window.
 */
export function IssueBanner({ onDevices }: { onDevices: () => void }) {
	const issue = usePlayer((s) => s.issue);
	const launching = usePlayer((s) => s.launching);
	const clear = usePlayer((s) => s.clearIssue);
	const openApp = usePlayer((s) => s.openSpotifyApp);
	// Spotify takes no commands from any app for some devices: every control is greyed out, and this says why.
	const restricted = usePlayer((s) => (s.state?.device?.isRestricted ? s.state.device : null));
	const [dismissed, setDismissed] = useState<string | null>(null);
	if (launching) {
		return (
			<Banner role="status" icon={<LoaderCircle aria-hidden className="size-4 animate-spin text-accent-text" />}>
				<span>Starting Spotify in the background… {IS_MAC ? "Its window stays hidden." : "It stays hidden in the tray."}</span>
			</Banner>
		);
	}
	const link = "font-semibold text-fg underline underline-offset-2";
	const chooseDevice = (label = "Choose a device") => (
		<button type="button" className={link} onClick={onDevices}>
			{label}
		</button>
	);
	const openSpotify = (
		<>
			<button type="button" className={link} onClick={() => void openApp()}>
				Open Spotify
			</button>
			<span aria-hidden>·</span>
		</>
	);
	const warning = (Icon: typeof MonitorSpeaker) => <Icon aria-hidden className="size-4 text-warning" />;
	const restrictedKey = restricted ? (restricted.id ?? restricted.name) : null;
	if (!issue && restricted && restrictedKey !== dismissed) {
		return (
			<Banner role="status" icon={warning(MonitorSpeaker)} onDismiss={() => setDismissed(restrictedKey)}>
				<span>Spotify doesn't let apps control {restricted.name}. Use it there, or play somewhere else.</span>
				{chooseDevice()}
			</Banner>
		);
	}
	if (!issue) return null;
	return (
		<Banner
			role="alert"
			icon={issue === "premium" ? warning(Crown) : issue === "offline" ? warning(WifiOff) : issue === "no_device" ? <MonitorSpeaker aria-hidden className="size-4 text-accent-text" /> : warning(MonitorSpeaker)}
			onDismiss={clear}
		>
			{issue === "premium" ? (
				<span>Playback control needs Spotify Premium. You can still preview tracks and open them in Spotify.</span>
			) : issue === "offline" ? (
				<span>Can't reach Spotify. Check your connection.</span>
			) : issue === "no_spotify" ? (
				<>
					<span>Spotify isn't installed on {IS_MAC ? "this Mac" : "this PC"}, so there's nothing to play on.</span>
					<button type="button" className={link} onClick={() => void openExternal(SPOTIFY_DOWNLOAD_URL)}>
						Get Spotify
					</button>
					<span aria-hidden>·</span>
					{chooseDevice("Choose another device")}
				</>
			) : issue === "spotify_offline" ? (
				<>
					<span>Spotify started but hasn't come online. If it's asking you to sign in, open it once.</span>
					{openSpotify}
					{chooseDevice()}
				</>
			) : (
				<>
					<span>No active Spotify device.</span>
					{openSpotify}
					{chooseDevice()}
				</>
			)}
		</Banner>
	);
}
