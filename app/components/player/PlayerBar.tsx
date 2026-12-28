import { Crown, ListMusic, LoaderCircle, Maximize2, MicVocal, MonitorSpeaker, WifiOff, X } from "lucide-react";
import { SPOTIFY_DOWNLOAD_URL } from "../../lib/env";
import { IS_MAC, openExternal } from "../../lib/platform";
import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { QUEUE_BUTTON, toggleQueue, useQueueBeside, useQueueDocks } from "../../player/queueView";
import { shownProgress, usePlayer } from "../../player/store";
import { useProgressTick } from "../../player/useProgressTick";
import { Artwork, Equalizer } from "../media/Artwork";
import { ArtistLinks } from "../media/TrackRow";
import { LikeButton } from "../library/LibraryActions";
import { useLyricsToggle } from "../lyrics/useLyricsToggle";
import { openImmersive } from "../../visuals/fullscreen";
import { IconButton } from "../ui/Button";
import { useKeyShortcuts } from "../ui/shortcutKeys";
import { DevicesOnDemand } from "./DevicesOnDemand";
import { DeviceIcon, PlayPauseButton, ProgressBar, TransportControls, VolumeControl } from "./PlayerControls";

/** A line of the player bar's banner. The icon stays beside the first line of text when it wraps. */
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
 * Why a press did nothing (no Premium, no device, offline), and what to do. Also in what covers this
 * bar: the full-screen player and the Queue window.
 */
export function IssueBanner({ onDevices }: { onDevices: () => void }) {
	const issue = usePlayer((s) => s.issue);
	const launching = usePlayer((s) => s.launching);
	const clear = usePlayer((s) => s.clearIssue);
	const openApp = usePlayer((s) => s.openSpotifyApp);
	// Spotify takes no commands from any app for some devices (`is_restricted`): every control is
	// greyed out then, and this says why, once per device.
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

/** The mini player's thin progress line: the only part of the bar that changes every second. */
function MiniProgress() {
	const state = usePlayer((s) => s.state);
	useProgressTick(state);
	const duration = state?.item?.durationMs ?? 0;
	const pct = duration ? (shownProgress(state) / duration) * 100 : 0;
	return (
		<div aria-hidden className="absolute right-0 bottom-0 left-0 h-0.5 bg-surface-3">
			<div className="h-0.5 bg-fg" style={{ width: `${pct}%` }} />
		</div>
	);
}

/** Shows and hides the queue beside the page, or opens it in a window (Settings, or a window with no room for it). */
function QueueButton({ shortcut }: { shortcut: string | undefined }) {
	const docks = useQueueDocks();
	const shown = useQueueBeside();
	return (
		<IconButton
			id={QUEUE_BUTTON}
			label="Queue"
			size="sm"
			active={shown}
			onClick={toggleQueue}
			aria-keyshortcuts={shortcut}
			{...(docks ? { "aria-pressed": shown, "data-tip-state": shown ? "on" : "off" } : { "aria-haspopup": "dialog" as const })}
		>
			<ListMusic aria-hidden className="size-4" />
		</IconButton>
	);
}

/** Persistent player at the bottom of the window (compact "mini player" on phones). */
export function PlayerBar() {
	// Not the whole snapshot, which is new on every poll: the store keeps these as they were.
	const track = usePlayer((s) => s.state?.item ?? null);
	const playing = usePlayer((s) => Boolean(s.state?.isPlaying));
	const device = usePlayer((s) => s.state?.device ?? null);
	const nothing = usePlayer((s) => (s.error ? "Couldn't check your player" : "Nothing playing"));
	const [devicesOpen, setDevicesOpen] = useState(false);
	const lyrics = useLyricsToggle();
	const keys = useKeyShortcuts();

	return (
		<section aria-label="Player" className="chrome relative z-30 border-t border-line">
			<IssueBanner onDevices={() => setDevicesOpen(true)} />
			<div className="flex items-center gap-3 px-3 py-2 md:hidden">
				<Link to="/now-playing" className="flex min-w-0 flex-1 items-center gap-3">
					<Artwork images={track?.album.images} size={44} className="size-11" />
					<div className="min-w-0">
						<p className="truncate text-sm font-semibold">{track?.name ?? nothing}</p>
						<p className="truncate text-xs text-muted">{track ? track.artists.map((a) => a.name).join(", ") : "Pick something to play"}</p>
						<span className="sr-only">, open player</span>
					</div>
				</Link>
				<IconButton label="Lyrics" size="sm" aria-pressed={lyrics.on} active={lyrics.on} onClick={lyrics.toggle} data-tip-state={lyrics.on ? "on" : "off"} aria-keyshortcuts={keys("L")}>
					<MicVocal aria-hidden className="size-4" />
				</IconButton>
				<IconButton label="Devices" size="sm" onClick={() => setDevicesOpen(true)}>
					<MonitorSpeaker aria-hidden className="size-4" />
				</IconButton>
				<PlayPauseButton />
				<MiniProgress />
			</div>

			<div className="hidden h-[5.5rem] grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)_minmax(0,1fr)] items-center gap-4 px-4 md:grid lg:px-5">
				<div className="flex min-w-0 items-center gap-3">
					{track ? (
						<>
							<Link to="/now-playing" aria-label="Open now playing" className="shrink-0 transition-transform hover:scale-105">
								<Artwork images={track.album.images} size={56} className="size-14 shadow-card" />
							</Link>
							<div className="min-w-0">
								<p className="flex items-center gap-2 truncate text-sm font-semibold">
									{playing ? <Equalizer className="shrink-0" /> : null}
									{/* 24 px tall (2 px above and below the text): a target that size needs no spacing
									    from the artist links under it (WCAG 2.5.8). */}
									{/* A podcast's "album" is its show, which has no page here. */}
									<Link to={track.album.id && track.kind === "track" ? `/album/${track.album.id}` : "/now-playing"} className="truncate py-0.5 hover:underline">
										{track.name}
									</Link>
								</p>
								{/* The gap gives the title and the artist links the 24 px target spacing of WCAG 2.5.8. */}
								<p className="mt-2 truncate text-xs text-muted">
									<ArtistLinks track={track} />
								</p>
							</div>
							<LikeButton track={track} />
						</>
					) : (
						<p className="text-sm text-muted">{nothing}. Pick a track, playlist or album.</p>
					)}
				</div>

				<div className="flex min-w-0 flex-col items-center gap-1.5">
					<TransportControls />
					<ProgressBar className="max-w-xl" />
				</div>

				<div className="flex items-center justify-end gap-1">
					<IconButton label="Lyrics" size="sm" aria-pressed={lyrics.on} active={lyrics.on} onClick={lyrics.toggle} data-tip-state={lyrics.on ? "on" : "off"} aria-keyshortcuts={keys("L")}>
						<MicVocal aria-hidden className="size-4" />
					</IconButton>
					<QueueButton shortcut={keys("Q")} />
					<IconButton
						label={device ? `Playing on ${device.name}. Change device` : "Connect to a device"}
						size="sm"
						active={Boolean(device)}
						onClick={() => setDevicesOpen(true)}
					>
						{device ? <DeviceIcon type={device.type} className="size-4" /> : <MonitorSpeaker aria-hidden className="size-4" />}
					</IconButton>
					<VolumeControl className="hidden lg:flex" />
					<IconButton label="Full-screen player" size="sm" onClick={() => void openImmersive()} aria-keyshortcuts={keys("F")}>
						<Maximize2 aria-hidden className="size-4" />
					</IconButton>
				</div>
			</div>
			<DevicesOnDemand open={devicesOpen} onOpen={() => setDevicesOpen(true)} onClose={() => setDevicesOpen(false)} />
		</section>
	);
}
