import { ExternalLink, Headphones, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef } from "react";
import { useNow } from "../../lib/hooks";
import { openExternal } from "../../lib/platform";
import { embedUrl, usePreview } from "../../player/preview";
import { useAuth } from "../../spotify/auth";
import { useSettings } from "../../settings/store";
import { useFullscreen } from "../../visuals/fullscreen";
import { Artwork, Equalizer } from "../media/Artwork";
import { IconButton } from "../ui/Button";
import { Presence } from "../ui/Presence";

/** The preview MP3 when Spotify gives one, otherwise its embed player. The demo's preview is silent. */
export function PreviewDock() {
	const track = usePreview((s) => s.track);
	const close = usePreview((s) => s.close);
	const demo = useAuth((s) => s.status === "demo");
	const volume = useSettings((s) => s.previewVolume);
	const startedAt = usePreview((s) => s.startedAt);
	const audioRef = useRef<HTMLAudioElement>(null);
	const now = useNow(1000, Boolean(track && demo));
	const remaining = Math.max(0, Math.min(30, 30 - Math.floor((now - startedAt) / 1000)));

	// The demo's preview ends as a real one does (the audio's onEnded).
	useEffect(() => {
		if (demo && track && remaining === 0) close();
	}, [demo, track, remaining, close]);

	useEffect(() => {
		if (audioRef.current) audioRef.current.volume = volume;
	}, [volume, track]);

	// The full-screen player covers the dock: the preview would play on with nothing to stop it.
	const covered = useFullscreen((s) => s.view !== null);
	useEffect(() => {
		if (covered) close();
	}, [covered, close]);

	// Focus inside it goes back to the page, or the keys that scroll would scroll nothing. As the store changes:
	// a moment later the dock is inert.
	useEffect(
		() =>
			usePreview.subscribe((s) => {
				if (!s.track && document.activeElement?.closest("[data-preview]")) document.getElementById("main")?.focus({ preventScroll: true });
			}),
		[],
	);

	// Before it's painted, or an Esc pressed as the dock appears would do nothing.
	useLayoutEffect(() => {
		if (!track) return;
		const onKey = (e: KeyboardEvent) => {
			// Esc is for a menu, dialog or More sheet opened over it first.
			if (e.key !== "Escape" || e.defaultPrevented || document.querySelector('dialog[open], [role="dialog"], [role="menu"]')) return;
			close();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [track, close]);

	return (
		<Presence items={track ? [track] : []} keyOf={(t) => t.id}>
			{(track, leaving) => (
				// On its way out the dock lets presses through, so this box takes them: the second click of a
				// double-click on Close would play the song behind it. Under the phone's More sheet (z-40 and up).
				// `data-preview` gives the page room to scroll its last rows clear of it (index.css).
				<div
					data-preview
					// A press the box itself takes leaves focus where closing the dock put it.
					onMouseDown={(e) => {
						if (e.target === e.currentTarget) e.preventDefault();
					}}
					className="fixed right-3 bottom-[calc(var(--player-h)+0.75rem)] z-30 w-[min(24rem,calc(100vw-1.5rem))] rounded-2xl sm:right-[calc(var(--queue-w)+1.25rem)]"
				>
					<aside
						aria-label={`Preview: ${track.name}`}
						className="overflow-hidden rounded-2xl border border-line-strong bg-surface-2 shadow-pop transition duration-220 ease-out-expo starting:translate-y-6 starting:scale-97 starting:opacity-0 leaving:translate-y-4 leaving:scale-97 leaving:opacity-0"
						{...leaving}
					>
						<div className="flex items-center gap-3 p-3">
							<Artwork images={track.album.images} size={48} className="size-12" />
							<div className="min-w-0 flex-1">
								<p className="flex items-center gap-1.5 text-xs font-semibold text-accent-text">
									<Headphones aria-hidden className="size-3.5" /> Preview
								</p>
								<p className="truncate text-sm font-semibold">{track.name}</p>
								<p className="truncate text-xs text-muted">{track.artists.map((a) => a.name).join(", ")}</p>
							</div>
							<IconButton label="Open in Spotify" size="sm" onClick={() => void openExternal(track.uri || track.url)}>
								<ExternalLink aria-hidden className="size-4" />
							</IconButton>
							<IconButton label="Close preview" size="sm" onClick={close}>
								<X aria-hidden className="size-4" />
							</IconButton>
						</div>
						{demo ? (
							<div className="flex items-center gap-3 border-t border-line px-4 py-3 text-sm text-muted">
								<Equalizer playing={remaining > 0} />
								<span className="flex-1">Demo preview (no audio)</span>
								<span className="tabular-nums" aria-live="off">
									0:{String(remaining).padStart(2, "0")}
								</span>
							</div>
						) : track.previewUrl ? (
							<div className="border-t border-line px-3 py-2">
								<audio
									ref={audioRef}
									src={track.previewUrl}
									autoPlay
									controls
									className="h-10 w-full"
									onEnded={close}
								/>
							</div>
						) : (
							<iframe
								aria-label={`Spotify preview of ${track.name}`}
								data-tip={`Spotify preview of ${track.name}`}
								src={embedUrl(track)}
								className="block h-20 w-full border-0"
								allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"
								loading="lazy"
							/>
						)}
					</aside>
				</div>
			)}
		</Presence>
	);
}
