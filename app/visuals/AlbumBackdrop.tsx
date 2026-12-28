import { useLayoutEffect, useState } from "react";
import { useMediaQuery } from "../lib/hooks";
import { resolveTheme } from "../settings/apply";
import { useSettings } from "../settings/store";
import { AlbumWaves } from "./AlbumWaves";
import { backdropLayers, backdropShown } from "./backdrop";
import { useFullscreen, useSeeThrough } from "./fullscreen";
import { useAlbumColors, useWaveMotion } from "./useAlbumColors";
import type { RGB } from "./palette";

/** Album colours behind the whole app: flowing waves, or a tint in the see-through glass. */
export function AlbumBackdrop() {
	const s = useSettings();
	const prefersLight = useMediaQuery("(prefers-color-scheme: light)");
	// Entering counts: the page turns solid just before the window grows, and needs its backdrop in that frame.
	const windowFullscreen = useFullscreen((f) => f.windowFullscreen || f.enteringFullscreen);
	const immersive = useFullscreen((f) => f.view !== null);
	const seeThrough = useSeeThrough(s.transparency);
	const contrast = resolveTheme(s.theme, prefersLight) === "contrast";
	const active = backdropShown({ contrast, seeThrough, ambient: s.ambient, albumBackground: s.albumBackground, windowFullscreen });
	const { colors, real, waiting, scheme } = useAlbumColors(active);
	const waveMotion = useWaveMotion(seeThrough);
	// The full-screen player's own waves cover an opaque backdrop, so one still frame is enough.
	const motion = immersive && !seeThrough ? "still" : waveMotion;
	// Kept so that the tint can fade out in its colours once the artwork is gone.
	const [kept, setKept] = useState<RGB[] | null>(null);
	if (real && kept !== colors) setKept(colors);
	const layers = backdropLayers({ seeThrough, level: s.transparencyLevel, tinted: real });
	// No stand-in greens while a cover is being read: they would glide into its colours.
	const waveColors = seeThrough ? kept : waiting ? null : colors;

	// Before the paint: a frame of the backdrop without the attribute would show the app's canvas over it as well.
	useLayoutEffect(() => {
		document.documentElement.dataset.backdrop = active ? "album" : "plain";
		return () => {
			document.documentElement.dataset.backdrop = "plain";
		};
	}, [active]);

	if (!active) return null;
	return (
		<div aria-hidden data-testid="album-backdrop" data-tint={layers.waves > 0 ? "album" : "none"} className="pointer-events-none fixed inset-0 -z-10" style={{ opacity: layers.opacity }}>
			{/* The see-through glass itself, and what shows until opaque waves fade in. */}
			<div className="absolute inset-0 bg-canvas" />
			{waveColors ? (
				<div className="absolute inset-0 animate-fade-in transition-opacity duration-700" style={{ opacity: layers.waves }}>
					<AlbumWaves colors={waveColors} motion={layers.waves > 0 ? motion : "still"} gloss={seeThrough ? 0.08 : scheme === "light" ? 0.1 : 0.16} />
				</div>
			) : null}
		</div>
	);
}
