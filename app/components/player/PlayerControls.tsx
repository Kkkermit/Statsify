import {
	Pause,
	Play,
	Repeat,
	Repeat1,
	Shuffle,
	SkipBack,
	SkipForward,
	Volume1,
	Volume2,
	VolumeX,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { cn } from "../../lib/cn";
import { formatDuration } from "../../lib/format";
import { canControl, shownProgress, usePlayer } from "../../player/store";
import { useProgressTick } from "../../player/useProgressTick";
import { IconButton } from "../ui/Button";
import { Slider } from "../ui/Controls";
import { useKeyShortcuts } from "../ui/shortcutKeys";
import { PressIcon } from "./PressIcon";

interface ControlsProps {
	size?: "md" | "lg";
	/** Whether the app's playback keys work here: not in a modal dialog (the Queue window). */
	shortcuts?: boolean;
}

/** Which of the player's own controls started a song that Spotify hasn't named yet. */
const useWorking = () => usePlayer((s) => (s.starting && !s.starting.song ? s.starting.by : null));

export function PlayPauseButton({ size = "md", shortcuts = true }: ControlsProps) {
	const playing = usePlayer((s) => Boolean(s.state?.isPlaying));
	// The device only: `disallows` refuses pausing while paused, and after a press it's out of date until the
	// next poll.
	const allowed = usePlayer((s) => canControl(s.state));
	const toggle = usePlayer((s) => s.togglePlay);
	const working = useWorking() === "play";
	const keys = useKeyShortcuts();
	return (
		<IconButton label={playing ? "Pause" : "Play"} tone="solid" size={size} aria-busy={working || undefined} aria-disabled={!allowed || undefined} onClick={() => void toggle()} aria-keyshortcuts={shortcuts ? keys("Space") : undefined}>
			<PressIcon working={working}>{playing ? <Pause aria-hidden className="size-5 fill-current" /> : <Play aria-hidden className="size-5 translate-x-px fill-current" />}</PressIcon>
		</IconButton>
	);
}

export function TransportControls({ size = "md", shortcuts = true }: ControlsProps) {
	const shuffle = usePlayer((s) => Boolean(s.state?.shuffle));
	const repeat = usePlayer((s) => s.state?.repeat ?? "off");
	// What Spotify says it would refuse is greyed out, as in its own apps; Previous can still start the song again,
	// which is a seek. `aria-disabled`, as a disabled button drops focus when Spotify starts refusing it. The
	// store sends nothing for a press on one.
	const can = usePlayer(
		useShallow((s) => ({
			shuffle: canControl(s.state, "shuffle"),
			previous: canControl(s.state, "previous") || canControl(s.state, "seek"),
			next: canControl(s.state, "next"),
			repeat: canControl(s.state, "repeatContext") || canControl(s.state, "repeatTrack"),
		})),
	);
	const p = usePlayer.getState();
	const working = useWorking();
	const workingKeys = useKeyShortcuts();
	const keys = (spec: string) => (shortcuts ? workingKeys(spec) : undefined);
	const icon = size === "lg" ? "size-6" : "size-5";
	return (
		<div className="flex items-center justify-center gap-1 sm:gap-2">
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
			<IconButton label="Previous" size={size} aria-busy={working === "previous" || undefined} aria-disabled={!can.previous || undefined} onClick={() => void p.previous()} aria-keyshortcuts={keys("Shift+ArrowLeft")}>
				<PressIcon working={working === "previous"}>
					<SkipBack aria-hidden className={cn(icon, "fill-current")} />
				</PressIcon>
			</IconButton>
			<PlayPauseButton size={size} shortcuts={shortcuts} />
			<IconButton label="Next" size={size} aria-busy={working === "next" || undefined} aria-disabled={!can.next || undefined} onClick={() => void p.next()} aria-keyshortcuts={keys("Shift+ArrowRight")}>
				<PressIcon working={working === "next"}>
					<SkipForward aria-hidden className={cn(icon, "fill-current")} />
				</PressIcon>
			</IconButton>
			<IconButton
				// Named for what is on, not for what a press does.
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

export function ProgressBar({ className }: { className?: string }) {
	const state = usePlayer((s) => s.state);
	const seek = usePlayer((s) => s.seek);
	useProgressTick(state);
	const uri = state?.item?.uri ?? null;
	// Spotify's seek names no song: a drag let go after its song ended would seek the next one.
	const [drag, setDrag] = useState<{ ms: number; uri: string | null } | null>(null);
	const duration = state?.item?.durationMs ?? 0;
	const progress = drag && drag.uri === uri ? drag.ms : duration ? shownProgress(state) : 0;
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
				onCancel={() => setDrag(null)}
			/>
			<span className="w-10">{formatDuration(duration)}</span>
		</div>
	);
}

/** What turning Mute off goes back to. Shared by the player bar's control and the full-screen player's. */
let lastNonZero = 50;

export function VolumeControl({ className }: { className?: string }) {
	const device = usePlayer((s) => s.state?.device);
	const setVolume = usePlayer((s) => s.setVolume);
	// Dragged or just set, shown until Spotify has answered.
	const [local, setLocal] = useState<{ volume: number } | null>(null);
	const set = device?.volumePercent;
	const volume = local?.volume ?? set ?? 50;
	useEffect(() => {
		if (set) lastNonZero = set;
	}, [set]);
	const change = (next: number) => {
		const mine = { volume: next };
		setLocal(mine);
		// Another drag may have begun meanwhile: the slider would jump back under the pointer.
		void setVolume(next).finally(() => setLocal((now) => (now === mine ? null : now)));
	};
	const supported = device?.supportsVolume !== false && device?.volumePercent != null && !device.isRestricted;
	const Icon = volume === 0 ? VolumeX : volume < 50 ? Volume1 : Volume2;
	return (
		<div className={cn("flex items-center gap-1", className)}>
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
				// "!": the slider's own w-full would win otherwise (cn() doesn't merge classes).
				className="!w-24"
				value={volume}
				disabled={!supported}
				valueText={supported ? `${volume}%` : "Volume control not available on this device"}
				onChange={(v) => setLocal({ volume: v })}
				onCommit={change}
				onCancel={() => setLocal(null)}
			/>
		</div>
	);
}
