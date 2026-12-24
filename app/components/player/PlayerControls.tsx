import {
	Laptop,
	MonitorSpeaker,
	Pause,
	Play,
	Repeat,
	Repeat1,
	Shuffle,
	SkipBack,
	SkipForward,
	Smartphone,
	Speaker,
	Tv,
	Volume1,
	Volume2,
	VolumeX,
	Check,
	Car,
	Gamepad2,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { cn } from "../../lib/cn";
import { formatDuration } from "../../lib/format";
import { canControl, shownProgress, usePlayer } from "../../player/store";
import { useProgressTick } from "../../player/useProgressTick";
import type { Device } from "../../spotify/types";
import { IconButton } from "../ui/Button";
import { Slider } from "../ui/Controls";
import { useKeyShortcuts } from "../ui/tips";

/**
 * `shortcuts`: whether the app's playback keys work where the controls are. Not in a modal
 * dialog (the Queue panel), where none of the app's shortcuts do.
 */
interface ControlsProps {
	size?: "md" | "lg";
	shortcuts?: boolean;
}

export function PlayPauseButton({ size = "md", shortcuts = true }: ControlsProps) {
	const playing = usePlayer((s) => Boolean(s.state?.isPlaying));
	// The device only: `disallows` refuses pausing while paused and resuming while playing, and
	// after a press (which flips the button at once) it is out of date until the next poll.
	const allowed = usePlayer((s) => canControl(s.state));
	const toggle = usePlayer((s) => s.togglePlay);
	const keys = useKeyShortcuts();
	return (
		<IconButton label={playing ? "Pause" : "Play"} tone="solid" size={size} aria-disabled={!allowed || undefined} onClick={() => void toggle()} aria-keyshortcuts={shortcuts ? keys("Space") : undefined}>
			{playing ? <Pause aria-hidden className="size-5 fill-current" /> : <Play aria-hidden className="size-5 translate-x-px fill-current" />}
		</IconButton>
	);
}

export function TransportControls({ size = "md", shortcuts = true }: ControlsProps) {
	const shuffle = usePlayer((s) => Boolean(s.state?.shuffle));
	const repeat = usePlayer((s) => s.state?.repeat ?? "off");
	// Greyed out where Spotify says it would refuse, as in its own apps (skipping during an ad,
	// shuffle and repeat on a podcast). Previous can still start the song again, which is a seek.
	// `aria-disabled`, not `disabled`: Spotify can start refusing one with focus on it (the last song
	// of a list), and a disabled button drops focus. A press then sends nothing (see the store).
	const can = usePlayer(
		useShallow((s) => ({
			shuffle: canControl(s.state, "shuffle"),
			previous: canControl(s.state, "previous") || canControl(s.state, "seek"),
			next: canControl(s.state, "next"),
			repeat: canControl(s.state, "repeatContext") || canControl(s.state, "repeatTrack"),
		})),
	);
	const p = usePlayer.getState();
	const working = useKeyShortcuts();
	const keys = (spec: string) => (shortcuts ? working(spec) : undefined);
	const icon = size === "lg" ? "size-6" : "size-5";
	return (
		<div className="flex items-center justify-center gap-1 sm:gap-2">
			{/* Toggles keep their name and report on/off as pressed: "Turn shuffle off, pressed" says two things. */}
			<IconButton
				label="Shuffle"
				data-tip-state={shuffle ? "on" : "off"}
				aria-pressed={shuffle}
				active={shuffle}
				size={size}
				aria-disabled={!can.shuffle || undefined}
				onClick={() => void p.toggleShuffle()}
				aria-keyshortcuts={keys("S")}
			>
				<Shuffle aria-hidden className={icon} />
			</IconButton>
			<IconButton label="Previous" size={size} aria-disabled={!can.previous || undefined} onClick={() => void p.previous()} aria-keyshortcuts={keys("Shift+ArrowLeft")}>
				<SkipBack aria-hidden className={cn(icon, "fill-current")} />
			</IconButton>
			<PlayPauseButton size={size} shortcuts={shortcuts} />
			<IconButton label="Next" size={size} aria-disabled={!can.next || undefined} onClick={() => void p.next()} aria-keyshortcuts={keys("Shift+ArrowRight")}>
				<SkipForward aria-hidden className={cn(icon, "fill-current")} />
			</IconButton>
			<IconButton
				// Named for what is on, never for what the next press does: "Repeat one track, pressed"
				// while the whole list repeats would mislead.
				label={repeat === "track" ? "Repeat one track" : "Repeat"}
				data-tip="Repeat"
				data-tip-state={repeat === "off" ? "off" : repeat === "context" ? "all" : "one track"}
				aria-pressed={repeat !== "off"}
				active={repeat !== "off"}
				size={size}
				aria-disabled={!can.repeat || undefined}
				onClick={() => void p.cycleRepeat()}
				aria-keyshortcuts={keys("R")}
			>
				{repeat === "track" ? <Repeat1 aria-hidden className={icon} /> : <Repeat aria-hidden className={icon} />}
			</IconButton>
		</div>
	);
}

/** Seekable progress bar, interpolated locally between polls. */
export function ProgressBar({ className }: { className?: string }) {
	const state = usePlayer((s) => s.state);
	const seek = usePlayer((s) => s.seek);
	useProgressTick(state);
	const uri = state?.item?.uri ?? null;
	// The song a drag began on: Spotify's seek names no song, so a drag let go after that song
	// ended would seek the next one.
	const [drag, setDrag] = useState<{ ms: number; uri: string | null } | null>(null);
	const duration = state?.item?.durationMs ?? 0;
	const progress = drag && drag.uri === uri ? drag.ms : shownProgress(state);
	return (
		<div className={cn("flex w-full items-center gap-2 text-xs text-muted tabular-nums", className)}>
			<span className="w-10 text-right">{formatDuration(progress)}</span>
			<Slider
				label="Seek"
				value={Math.min(progress, duration)}
				max={Math.max(1, duration)}
				step={1000}
				disabled={!duration || !canControl(state, "seek")}
				valueText={`${formatDuration(progress)} of ${formatDuration(duration)}`}
				onChange={(v) => setDrag((d) => ({ ms: v, uri: d?.uri ?? uri }))}
				onCommit={(v) => {
					setDrag(null);
					if (!drag || drag.uri === usePlayer.getState().state?.item?.uri) void seek(v);
				}}
			/>
			<span className="w-10">{formatDuration(duration)}</span>
		</div>
	);
}

/**
 * What turning Mute off goes back to: the last volume set (not one a drag to zero passed through).
 * Shared by every volume control, so music muted in the player bar comes back as loud from the
 * full-screen player.
 */
let lastNonZero = 50;

export function VolumeControl({ className }: { className?: string }) {
	const device = usePlayer((s) => s.state?.device);
	const setVolume = usePlayer((s) => s.setVolume);
	// What is being dragged or was just set, shown until Spotify has answered for it.
	const [local, setLocal] = useState<{ volume: number } | null>(null);
	const set = device?.volumePercent;
	const volume = local?.volume ?? set ?? 50;
	useEffect(() => {
		if (set) lastNonZero = set;
	}, [set]);
	const change = (next: number) => {
		const mine = { volume: next };
		setLocal(mine);
		// Not when another drag has begun meanwhile: the slider would jump back under the pointer.
		void setVolume(next).finally(() => setLocal((now) => (now === mine ? null : now)));
	};
	const supported = device?.supportsVolume !== false && device?.volumePercent != null && !device.isRestricted;
	const Icon = volume === 0 ? VolumeX : volume < 50 ? Volume1 : Volume2;
	return (
		<div className={cn("flex items-center gap-1", className)}>
			{/* A toggle like Shuffle: it keeps its name and says whether it's on. */}
			<IconButton
				label="Mute"
				aria-pressed={volume === 0}
				data-tip-state={volume === 0 ? "on" : "off"}
				size="sm"
				disabled={!supported}
				onClick={() => change(volume === 0 ? lastNonZero : 0)}
			>
				<Icon aria-hidden className="size-4" />
			</IconButton>
			<Slider
				label="Volume"
				// "!": the slider's own w-full would otherwise win (cn() doesn't merge classes).
				className="!w-24"
				value={volume}
				disabled={!supported}
				valueText={supported ? `${volume}%` : "Volume control not available on this device"}
				onChange={(v) => setLocal({ volume: v })}
				onCommit={change}
			/>
		</div>
	);
}

export function DeviceIcon({ type, className }: { type: string; className?: string }) {
	const t = type.toLowerCase();
	const Icon = t === "computer" ? Laptop : t === "smartphone" || t === "tablet" ? Smartphone : t === "tv" || t === "castvideo" ? Tv : t === "automobile" ? Car : t === "gameconsole" ? Gamepad2 : t === "speaker" || t === "castaudio" || t === "avr" ? Speaker : MonitorSpeaker;
	return <Icon aria-hidden className={className} />;
}

/** Spotify's device types are codes ("CastAudio", "AVR", "STB"): what to call them under a device's name. */
const DEVICE_KINDS: Record<string, string> = {
	computer: "Computer",
	smartphone: "Phone",
	tablet: "Tablet",
	speaker: "Speaker",
	tv: "TV",
	avr: "AV receiver",
	stb: "Set-top box",
	audiodongle: "Audio adapter",
	gameconsole: "Game console",
	castvideo: "Chromecast",
	castaudio: "Chromecast audio",
	automobile: "Car",
	smartwatch: "Watch",
};

function deviceKind(type: string): string {
	return DEVICE_KINDS[type.toLowerCase()] ?? "Device";
}

export function DeviceList({ devices, onPick }: { devices: Device[]; onPick: (d: Device) => void }) {
	return (
		<ul className="space-y-1">
			{devices.map((d) => (
				<li key={d.id ?? d.name}>
					<button
						type="button"
						disabled={!d.id || d.isRestricted}
						onClick={() => onPick(d)}
						aria-current={d.isActive ? "true" : undefined}
						className={cn(
							"flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left transition-colors hover:bg-surface-2 disabled:opacity-50",
							d.isActive && "bg-surface-2",
						)}
					>
						<DeviceIcon type={d.type} className={cn("size-5", d.isActive ? "text-accent-text" : "text-muted")} />
						<span className="min-w-0 flex-1">
							<span className={cn("block truncate font-semibold", d.isActive && "text-accent-text")}>{d.name}</span>
							{/* A device that can't be picked says why, rather than only looking faded. */}
							<span className="block text-xs text-muted">
								{d.isActive ? "Playing here" : d.isRestricted || !d.id ? `${deviceKind(d.type)} · can't be controlled from here` : deviceKind(d.type)}
							</span>
						</span>
						{d.isActive ? <Check aria-hidden className="size-4 text-accent-text" /> : null}
					</button>
				</li>
			))}
		</ul>
	);
}
