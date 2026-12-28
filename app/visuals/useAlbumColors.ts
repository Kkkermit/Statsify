import { useMemo } from "react";
import { useMediaQuery } from "../lib/hooks";
import { pickImage } from "../lib/images";
import { usePlayer } from "../player/store";
import { resolveTheme, useReducedMotion } from "../settings/apply";
import { useSettings } from "../settings/store";
import type { WaveMotion } from "./AlbumWaves";
import { FALLBACK_PALETTE, toneForBackground, useArtworkPaletteState, type RGB } from "./palette";

type Scheme = "dark" | "light";

/**
 * The playing song's colours, toned for the theme. The logo greens stand in (`real` is false) while its
 * artwork gives none; while `waiting`, show no waves rather than the greens, which would glide into the
 * cover's colours.
 */
export function useAlbumColors(enabled = true): { colors: RGB[]; real: boolean; waiting: boolean; scheme: Scheme } {
	const theme = useSettings((s) => s.theme);
	const prefersLight = useMediaQuery("(prefers-color-scheme: light)");
	const scheme = resolveTheme(theme, prefersLight) === "light" ? "light" : "dark";
	const art = usePlayer((s) => pickImage(s.state?.item?.album.images, 64));
	// Until the player first answers, whether anything is playing isn't known: that's waiting too.
	const loaded = usePlayer((s) => s.loaded);
	const { colors, waiting } = useArtworkPaletteState(enabled ? art : null);
	const toned = useMemo(() => toneForBackground(colors ?? FALLBACK_PALETTE, scheme), [colors, scheme]);
	return { colors: toned, real: colors !== null, waiting: waiting || (enabled && !loaded), scheme };
}

export function useWaveMotion(transparent: boolean): WaveMotion {
	const reduced = useReducedMotion();
	const perf = useSettings((s) => s.performance);
	return reduced || perf ? "still" : transparent ? "drift" : "flow";
}
