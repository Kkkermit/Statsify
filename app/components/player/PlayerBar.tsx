import { ListMusic, Maximize2, MicVocal, MonitorSpeaker } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { QUEUE_BUTTON, toggleQueue, useQueueBeside, useQueueDocks } from "../../player/queueView";
import { shownProgress, usePlayer } from "../../player/store";
import { unnamed } from "../../player/unnamed";
import { useProgressTick } from "../../player/useProgressTick";
import { Artwork, Equalizer } from "../media/Artwork";
import { ArtistLinks } from "../media/TrackRow";
import { LikeButton } from "../library/LibraryActions";
import { useLyricsToggle } from "../lyrics/useLyricsToggle";
import { openImmersive } from "../../visuals/fullscreen";
import { IconButton } from "../ui/Button";
import { useKeyShortcuts } from "../ui/shortcutKeys";
import { DeviceIcon } from "./DeviceIcon";
import { DevicesOnDemand } from "./DevicesOnDemand";
import { IssueBanner } from "./IssueBanner";
import { PlayPauseButton, ProgressBar, TransportControls, VolumeControl } from "./PlayerControls";

/** Apart, as the only part of the bar that changes every second. */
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

/** Toggles the queue beside the page, or opens its window (by the setting, or for lack of room). */
function QueueButton({ shortcut }: { shortcut: string | undefined }) {
	const docks = useQueueDocks();
	const shown = useQueueBeside();
	return (
		<IconButton
			id={QUEUE_BUTTON}
			label="Queue"
			size="sm"
			active={shown}
			// The second click of a double-click would undo the first.
			onClick={(e) => e.detail < 2 && toggleQueue()}
			aria-keyshortcuts={shortcut}
			{...(docks ? { "aria-pressed": shown, "data-tip-state": shown ? "on" : "off" } : { "aria-haspopup": "dialog" as const })}
		>
			<ListMusic aria-hidden className="size-4" />
		</IconButton>
	);
}

/** A compact bar on phones. */
export function PlayerBar() {
	// Not the whole state, which is new on every poll: the store keeps these as they were.
	const track = usePlayer((s) => s.state?.item ?? null);
	const playing = usePlayer((s) => Boolean(s.state?.isPlaying));
	const device = usePlayer((s) => s.state?.device ?? null);
	// Before the first look at the player is answered, "Nothing playing" would be a guess.
	const nothing = usePlayer((s) => (s.error ? "Couldn't check your player" : (unnamed(s.state)?.title ?? (s.loaded ? "Nothing playing" : "Checking your player"))));
	const hint = usePlayer((s) => (s.error ? undefined : unnamed(s.state)?.detail));
	const [devicesOpen, setDevicesOpen] = useState(false);
	const lyrics = useLyricsToggle();
	const keys = useKeyShortcuts();

	return (
		<section id="player" aria-label="Player" className="chrome relative z-30 border-t border-line md:pb-[env(safe-area-inset-bottom)] low:pb-[env(safe-area-inset-bottom)]">
			<IssueBanner onDevices={() => setDevicesOpen(true)} />
			{/* With the interface at its largest a phone is this narrow: the name has the room, and Now playing leads to both. */}
			{/* In a `low:` window it's the one bar at the bottom, with room for More at its end (MobileNav). */}
			<div className="@container low:pr-14 md:hidden">
				<div className="flex items-center gap-3 px-3 py-2 low:py-0.5">
					<Link to="/now-playing" className="flex min-w-0 flex-1 items-center gap-3">
						<Artwork images={track?.album.images} size={44} className="size-11" />
						<div className="min-w-0">
							<p className="truncate text-sm font-semibold">{track?.name ?? nothing}</p>
							<p className="truncate text-xs text-muted">{track ? track.artists.map((a) => a.name).join(", ") : (hint ?? "Pick something to play")}</p>
							<span className="sr-only">, open player</span>
						</div>
					</Link>
					<IconButton label="Lyrics" size="sm" className="@max-[17.5rem]:hidden" aria-pressed={lyrics.on} active={lyrics.on} onClick={lyrics.toggle} data-tip-state={lyrics.on ? "on" : "off"} aria-keyshortcuts={keys("L")}>
						<MicVocal aria-hidden className="size-4" />
					</IconButton>
					<IconButton label="Devices" size="sm" className="@max-[17.5rem]:hidden" onClick={() => setDevicesOpen(true)}>
						<MonitorSpeaker aria-hidden className="size-4" />
					</IconButton>
					<PlayPauseButton />
					<MiniProgress />
				</div>
			</div>

			<div className="hidden h-[5.5rem] low:h-12 grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)_minmax(0,1fr)] items-center gap-4 px-4 md:grid lg:px-5">
				<div className="flex min-w-0 items-center gap-3">
					{track ? (
						<>
							<Link to="/now-playing" aria-label="Open now playing" className="shrink-0 transition-transform hover:scale-105">
								<Artwork images={track.album.images} size={56} className="size-14 low:size-9 shadow-card" />
							</Link>
							<div className="min-w-0">
								<p className="flex items-center gap-2 truncate text-sm font-semibold">
									{playing ? <Equalizer className="shrink-0" /> : null}
									{/* 24 px tall (WCAG 2.5.8). A podcast's "album" is its show, which has no page here. */}
									<Link to={track.album.id && track.kind === "track" ? `/album/${track.album.id}` : "/now-playing"} className="truncate py-0.5 hover:underline">
										{track.name}
									</Link>
								</p>
								<p className="mt-2 truncate text-xs text-muted low:mt-0">
									<ArtistLinks track={track} />
								</p>
							</div>
							<LikeButton track={track} />
						</>
					) : (
						<p className="text-sm text-muted">{nothing}. {hint ?? "Pick a track, playlist or album."}</p>
					)}
				</div>

				<div className="flex min-w-0 flex-col items-center gap-1.5 low:flex-row low:gap-4">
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
