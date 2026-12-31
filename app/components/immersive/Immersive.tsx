import { Disc3, Maximize2, Minimize2, RefreshCw, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { errorMessage } from "../../lib/errors";
import { isTypingTarget, useClosesOnBack, useClosesOnMove } from "../../lib/hooks";
import { couldNotOpen, useOnDemand } from "../../lib/onDemand";
import { IS_DESKTOP, IS_MAC } from "../../lib/platform";
import { useLyrics, useShowWords } from "../../lyrics/useLyrics";
import { usePollingBoost } from "../../player/polling";
import { usePlayer } from "../../player/store";
import { unnamed } from "../../player/unnamed";
import { fullScreen, quietly } from "../../routes";
import { useSettings } from "../../settings/store";
import type { Track } from "../../spotify/types";
import { AlbumWaves } from "../../visuals/AlbumWaves";
import { useAlbumColors, useWaveMotion } from "../../visuals/useAlbumColors";
import { closeImmersive, openImmersive, switchImmersive, takeReturnFocus, toggleWindowFullscreen, useFullscreen, useSeeThrough, WINDOW_FULLSCREEN_KEYS, type ImmersiveView } from "../../visuals/fullscreen";
import { LyricsSkeleton } from "../lyrics/LyricsSkeleton";
import { MAC_TITLE_BAR_HEIGHT } from "../layout/macTitleBar";
import { Artwork } from "../media/Artwork";
import { TiltCover } from "../media/TiltCover";
import { AlbumLink, ArtistLinks } from "../media/TrackRow";
import { DevicesOnDemand } from "../player/DevicesOnDemand";
import { IssueBanner } from "../player/IssueBanner";
import { ProgressBar, TransportControls, VolumeControl } from "../player/PlayerControls";
import { Button, IconButton } from "../ui/Button";
import { Spinner } from "../ui/Feedback";
import { Segmented } from "../ui/Controls";
import { topDialog } from "../ui/openDialogs";
import { useKeyShortcuts } from "../ui/shortcutKeys";
import { LyricsNotice } from "./LyricsNotice";

const IDLE_MS = 3_000;
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** True after a few seconds without input, when the controls fade, as a video player's do. */
function useIdle(): boolean {
	const [idle, setIdle] = useState(false);
	useEffect(() => {
		let timer = 0;
		const wake = () => {
			setIdle(false);
			window.clearTimeout(timer);
			timer = window.setTimeout(() => {
				// The keyboard is in the controls: keep them up.
				const focused = document.activeElement;
				if (!(focused instanceof HTMLElement && focused.closest("[data-controls]") && focused.matches(":focus-visible"))) setIdle(true);
			}, IDLE_MS);
		};
		wake();
		// On the window, in the capture phase, so keys the overlay handles also count.
		const events = ["pointermove", "pointerdown", "keydown", "wheel", "touchstart"] as const;
		events.forEach((e) => window.addEventListener(e, wake, { passive: true, capture: true }));
		return () => {
			window.clearTimeout(timer);
			events.forEach((e) => window.removeEventListener(e, wake, { capture: true }));
		};
	}, []);
	return idle;
}

function Controls({ idle, className, children }: { idle: boolean; className?: string; children: ReactNode }) {
	return (
		<div data-controls className={cn("transition-opacity duration-500", idle && "pointer-events-none opacity-0", className)}>
			{children}
		</div>
	);
}

const VIEW_KEYS: Record<string, ImmersiveView> = { c: "cover", l: "lyrics", b: "both" };
const LABELS: Record<ImmersiveView, string> = { cover: "Full-screen player", lyrics: "Full-screen lyrics", both: "Full-screen player and lyrics" };

function TrackTitle({ track, playing, compact }: { track: Track; playing: boolean; compact?: boolean }) {
	// A very long name (a symphony's movement) at full size would push the controls off a laptop's screen.
	const long = track.name.length > 60;
	const sizes = compact ? ["text-[clamp(1.5rem,2.6vw,2.9rem)]", "text-[clamp(1.05rem,1.45vw,1.7rem)]"] : ["text-[clamp(2rem,4.6vw,4.75rem)]", "text-[clamp(1.5rem,2.7vw,2.9rem)]"];
	return (
		<div className="min-w-0">
			<p className="eyebrow">{playing ? "Now playing" : "Paused"}</p>
			<h2 className={cn("font-extrabold tracking-tight text-balance [overflow-wrap:anywhere]", compact ? "mt-2 leading-[1.08]" : "mt-3 leading-[1.04]", sizes[long ? 1 : 0])}>{track.name}</h2>
			<p className={cn("font-semibold text-muted [overflow-wrap:anywhere] [&>span]:whitespace-normal", compact ? "mt-2 text-[clamp(1rem,1.4vw,1.35rem)]" : "mt-3 text-[clamp(1.1rem,1.9vw,1.75rem)]")}><ArtistLinks track={track} /></p>
			<p className="mt-1 text-subtle [overflow-wrap:anywhere]">
				<AlbumLink track={track} />
				{track.album.releaseYear ? ` · ${track.album.releaseYear}` : ""}
			</p>
		</div>
	);
}

export default function Immersive() {
	// Only mounted while a view is open; the fallback covers the render in which it closes.
	const view = useFullscreen((s) => s.view) ?? "cover";
	const windowFullscreen = useFullscreen((s) => s.windowFullscreen);
	const track = usePlayer((s) => s.state?.item ?? null);
	const playing = usePlayer((s) => Boolean(s.state?.isPlaying));
	const loaded = usePlayer((s) => s.loaded);
	const failure = usePlayer((s) => s.error);
	const problem = failure ? errorMessage(failure) : null;
	const refresh = usePlayer((s) => s.refresh);
	const mystery = usePlayer((s) => unnamed(s.state));
	const transparency = useSettings((s) => s.transparency);
	// The player then sits on the window's glass, like the app, with no background of its own.
	const seeThrough = useSeeThrough(transparency);
	const keys = useKeyShortcuts();
	// No waves until the cover's colours are known: they fade in then, rather than change from the stand-in greens.
	const { colors, waiting, scheme } = useAlbumColors(!seeThrough);
	const motion = useWaveMotion(seeThrough);
	const lyrics = useLyrics(track);
	// A song without words gets the cover, with a note saying why. The view chosen stays for the next song.
	const showWords = useShowWords(lyrics);
	const layout: ImmersiveView = view === "cover" || !showWords ? "cover" : view;
	usePollingBoost(layout !== "cover");
	const words = useOnDemand(fullScreen.lyrics, layout !== "cover", () => {
		// Not switchImmersive, which would remember it as the user's choice.
		useFullscreen.setState({ view: "cover" });
		couldNotOpen("the lyrics", () => {
			if (useFullscreen.getState().view) switchImmersive(view);
			else void openImmersive(view);
		});
	});
	// Fetched ahead of a switch to the words.
	useEffect(() => void quietly(fullScreen.lyrics), []);
	// The desktop title bar stays usable above the player while the window has its frame.
	const belowTitleBar = IS_DESKTOP && !windowFullscreen;
	const rootRef = useRef<HTMLDivElement>(null);
	const idle = useIdle();
	const [devicesOpen, setDevicesOpen] = useState(false);

	// An artist's or the album's page would open unseen behind the player.
	useClosesOnMove(true, () => void closeImmersive());
	useClosesOnBack(true, () => void closeImmersive());

	useEffect(() => {
		rootRef.current?.focus({ preventScroll: true });
		return () => {
			const previous = takeReturnFocus();
			// The app behind is inert, and can't take focus, until after this frame.
			requestAnimationFrame(() => {
				if (previous?.isConnected && !document.querySelector('[role="dialog"].immersive')) previous.focus({ preventScroll: true });
			});
		};
	}, []);

	// Capture phase: app-wide shortcuts mustn't navigate behind the player.
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			// A dialog over the player (the developer log) has the keys: Esc closes that, not the player.
			if (topDialog()) return;
			const key = e.key.toLowerCase();
			const typing = isTypingTarget(e.target);
			// Single-key shortcuts can be turned off (WCAG 2.1.4).
			const letters = !typing && useSettings.getState().singleKeyShortcuts;
			if (e.key === "Escape" || (key === "f" && letters && !e.ctrlKey && !e.metaKey)) {
				e.preventDefault();
				e.stopImmediatePropagation();
				// The repeats of a held key would close, reopen and close again.
				if (!e.repeat) void closeImmersive();
			} else if (VIEW_KEYS[key] && letters && !e.ctrlKey && !e.metaKey && !e.altKey) {
				e.preventDefault();
				e.stopImmediatePropagation();
				switchImmersive(VIEW_KEYS[key]);
			} else if (["/", "?", "g"].includes(key) || ((e.ctrlKey || e.metaKey) && key === "k")) {
				e.stopImmediatePropagation();
			} else if (e.key === "Tab" && rootRef.current) {
				const items = Array.from(rootRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null);
				if (!items.length) return;
				const first = items[0];
				const last = items[items.length - 1];
				if (e.shiftKey && (document.activeElement === first || document.activeElement === rootRef.current)) {
					e.preventDefault();
					last.focus();
				} else if (!e.shiftKey && document.activeElement === last) {
					e.preventDefault();
					first.focus();
				}
			}
		};
		window.addEventListener("keydown", onKey, true);
		return () => window.removeEventListener("keydown", onKey, true);
	}, []);

	const lyricsTools = words ? (
		<Controls idle={idle} className="flex flex-wrap items-center gap-2">
			<words.LyricsBadge state={lyrics} />
			{lyrics.lyrics?.kind === "synced" ? <words.LyricsTiming /> : null}
		</Controls>
	) : null;
	const lyricsPanel = words ? (
		<words.LyricsPanel key={track?.id || track?.uri} track={track} state={lyrics} variant="full" className="min-h-0 flex-1" />
	) : (
		<div className="min-h-0 flex-1">
			<LyricsSkeleton variant="full" />
		</div>
	);

	return (
		<div
			ref={rootRef}
			role="dialog"
			aria-modal="true"
			aria-label={LABELS[view]}
			tabIndex={-1}
			data-idle={idle}
			data-view={view}
			style={{ top: belowTitleBar ? (IS_MAC ? MAC_TITLE_BAR_HEIGHT : "2.25rem") : 0 }}
			className={cn("immersive fixed inset-x-0 bottom-0 z-[75] flex animate-fade-in flex-col overflow-hidden pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] text-fg outline-none", idle && "cursor-none")}
		>
			{seeThrough || waiting ? null : (
				<div aria-hidden className="absolute inset-0 -z-10 animate-fade-in">
					<AlbumWaves colors={colors} motion={motion} gloss={scheme === "light" ? 0.12 : 0.26} />
					<div className="immersive-veil absolute inset-0" />
				</div>
			)}

			<Controls idle={idle} className="flex items-center gap-3 px-4 pt-4 sm:px-8 sm:pt-6 short:pt-2!">
				<Segmented
					size="sm"
					label="Full-screen view"
					value={view}
					onChange={(v) => switchImmersive(v)}
					options={[
						{ value: "cover", label: "Cover", shortcut: keys("C") },
						{ value: "lyrics", label: "Lyrics", shortcut: keys("L") },
						{ value: "both", label: "Both", shortcut: keys("B") },
					]}
				/>
				<div className="flex-1" />
				<IconButton label={windowFullscreen ? "Show the window frame" : "Fill the screen"} onClick={() => void toggleWindowFullscreen()} aria-keyshortcuts={IS_DESKTOP ? WINDOW_FULLSCREEN_KEYS : undefined}>
					{windowFullscreen ? <Minimize2 aria-hidden className="size-5" /> : <Maximize2 aria-hidden className="size-5" />}
				</IconButton>
				<IconButton label="Close full screen" onClick={() => void closeImmersive()} aria-keyshortcuts="Escape">
					<X aria-hidden className="size-5" />
				</IconButton>
			</Controls>

			{/* The player bar's own is out of reach behind the player. Where there's room it sits between the controls, so that
			    nothing under it moves. */}
			<div className="mx-auto mt-3 max-w-[calc(100%-2rem)] shrink-0 overflow-hidden rounded-2xl border border-line-strong bg-surface-2 shadow-pop empty:hidden *:border-b-0 lg:absolute lg:top-5 lg:left-1/2 lg:mt-0 lg:w-max lg:max-w-[calc(100%-33rem)] lg:-translate-x-1/2">
				<IssueBanner onDevices={() => setDevicesOpen(true)} />
			</div>
			<DevicesOnDemand open={devicesOpen} onOpen={() => setDevicesOpen(true)} onClose={() => setDevicesOpen(false)} />

			{!track ? (
				<div className="grid flex-1 place-items-center px-6 text-center">
					{/* Before the player's first answer, or without one, "nothing is playing" would be a guess. */}
					{problem ? (
						<div>
							<Disc3 aria-hidden className="mx-auto size-12 text-accent-text" />
							<h2 className="mt-4 text-2xl font-bold">Couldn't check your player</h2>
							<p className="mt-2 max-w-md text-muted">{`${problem.title}. ${problem.detail}`}</p>
							<Button variant="outline" size="sm" className="mt-4" icon={<RefreshCw aria-hidden className="size-4" />} onClick={() => void refresh()}>
								Try again
							</Button>
						</div>
					) : loaded ? (
						<div>
							<Disc3 aria-hidden className="mx-auto size-12 text-accent-text" />
							<h2 className="mt-4 text-2xl font-bold">{mystery?.title ?? "Nothing is playing"}</h2>
							<p className="mt-2 text-muted">{mystery?.detail ?? "Start a song and it shows up here."}</p>
						</div>
					) : (
						<Spinner label="Checking your player" />
					)}
				</div>
			) : layout === "cover" ? (
				<div className="mx-auto grid min-h-0 w-full max-w-7xl flex-1 content-center-safe items-center gap-8 overflow-y-auto px-6 pt-4 pb-10 md:grid-cols-[auto_minmax(0,1fr)] md:gap-14 lg:px-12 sideways:grid-cols-[auto_minmax(0,1fr)] sideways:pt-2! sideways:pb-4!">
					{/* The shadow is lighter on a light scheme, so that the text over it keeps 4.5:1. */}
					<TiltCover className="mx-auto rounded-2xl">
						<Artwork
							key={track.id}
							images={track.album.images}
							size={640}
							priority
							alt={`${track.album.name} cover`}
							className="aspect-square w-[min(72vw,44vh,max(8rem,100dvh-23.5rem))] animate-pop sideways:w-[min(36vw,60vh)]! rounded-2xl shadow-[0_32px_90px_-24px_rgb(0_0_0/0.7)] md:w-[min(40vw,64vh)] [[data-scheme=light]_&]:shadow-[0_32px_90px_-24px_rgb(0_0_0/0.35)]"
						/>
					</TiltCover>
					<div className="min-w-0 text-center md:text-left sideways:text-left">
						<TrackTitle track={track} playing={playing} />
						{view !== "cover" ? <LyricsNotice state={lyrics} className="mt-6" /> : null}
						<Controls idle={idle} className="mt-10 max-w-xl space-y-5 max-md:mx-auto sideways:mt-3! sideways:space-y-2!">
							<ProgressBar />
							<TransportControls size="lg" />
							<div className="flex justify-center md:justify-start sideways:justify-start">
								<VolumeControl />
							</div>
						</Controls>
					</div>
				</div>
			) : layout === "both" ? (
				<div className="mx-auto grid min-h-0 w-full max-w-[120rem] flex-1 grid-rows-[auto_minmax(0,1fr)] gap-x-12 gap-y-3 px-4 pt-3 pb-6 sm:px-8 md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] md:grid-rows-1 md:pt-0 lg:px-12 sideways:grid-cols-2! sideways:grid-rows-1! sideways:gap-x-6! sideways:pt-0! sideways:pb-3!">
					<section aria-label="Now playing" className="flex min-w-0 items-center gap-4 md:flex-col md:justify-center-safe md:gap-0 md:overflow-y-auto md:py-4 sideways:grid! sideways:grid-cols-[auto_minmax(0,1fr)] sideways:content-center-safe sideways:gap-3! sideways:overflow-y-auto sideways:py-1!">
						<TiltCover className="shrink-0 rounded-xl md:rounded-2xl">
							<Artwork
								key={track.id}
								images={track.album.images}
								size={640}
								priority
								alt={`${track.album.name} cover`}
								className="aspect-square w-16 shrink-0 animate-pop sideways:w-20! rounded-xl shadow-card md:w-[min(30vw,44vh)] md:rounded-2xl md:shadow-[0_32px_90px_-24px_rgb(0_0_0/0.7)] md:[[data-scheme=light]_&]:shadow-[0_32px_90px_-24px_rgb(0_0_0/0.35)]"
							/>
						</TiltCover>
						<div className="min-w-0 md:mt-8 md:w-[min(30vw,44vh)] md:min-w-72 sideways:contents">
							<TrackTitle track={track} playing={playing} compact />
							<Controls idle={idle} className="mt-8 space-y-4 max-md:hidden sideways:col-span-2 sideways:mt-0! sideways:block! sideways:space-y-2!">
								<ProgressBar />
								<TransportControls />
								<VolumeControl />
							</Controls>
						</div>
					</section>
					<section aria-label="Lyrics" className="flex min-h-0 min-w-0 flex-col [container-type:inline-size]">
						<div className="flex justify-end md:pt-2">{lyricsTools}</div>
						{lyricsPanel}
						<Controls idle={idle} className="space-y-3 md:hidden sideways:hidden">
							<ProgressBar />
							<TransportControls />
						</Controls>
					</section>
				</div>
			) : (
				<div className="flex min-h-0 flex-1 flex-col">
					<div className="mx-auto flex w-full max-w-[min(100%,calc(72rem+5rem))] flex-wrap items-center gap-x-4 gap-y-2 px-4 pt-3 sm:px-6 lg:px-10 short:pt-1!">
						<Artwork images={track.album.images} size={64} className="size-12 shrink-0 rounded-lg shadow-card sm:size-14" />
						<div className="min-w-0 flex-[1_1_14rem] sideways:flex-[1_1_8rem]!">
							<h2 className="truncate text-lg font-extrabold">{track.name}</h2>
							<p className="truncate text-sm text-muted">
								<ArtistLinks track={track} />
							</p>
						</div>
						{lyricsTools}
					</div>
					{lyricsPanel}
					<Controls idle={idle} className="mx-auto w-full max-w-3xl space-y-3 px-6 pb-6 short:space-y-1! short:pb-3!">
						<ProgressBar />
						<TransportControls />
					</Controls>
				</div>
			)}
		</div>
	);
}
