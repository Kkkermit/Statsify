/**
 * How the album-colour backdrop is layered. See-through, the window shows exactly as much of what's
 * behind it as the transparency level says: the backdrop is the theme's canvas at that level, with the
 * album's colours as a tint (at full strength they look like a coloured sheet, not glass).
 */
import { transparencyVars } from "../settings/apply";
import type { Settings } from "../settings/store";

export const SEE_THROUGH_TINT = 0.4;

/**
 * A full-screen desktop window is never see-through, so there "Album colour background" decides. The
 * backdrop stays under the full-screen player, which would otherwise fade in over a bare canvas.
 */
export function backdropShown({
	contrast,
	seeThrough,
	ambient,
	albumBackground,
	windowFullscreen,
}: {
	contrast: boolean;
	seeThrough: boolean;
	ambient: boolean;
	albumBackground: Settings["albumBackground"];
	windowFullscreen: boolean;
}): boolean {
	if (contrast) return false;
	if (seeThrough) return ambient;
	return albumBackground === "always" || (albumBackground === "fullscreen" && windowFullscreen);
}

export interface BackdropLayers {
	/** Of the whole backdrop. */
	opacity: number;
	/** Of the album's colours over the theme's canvas. */
	waves: number;
}

export function backdropLayers({
	seeThrough,
	level,
	tinted,
}: {
	seeThrough: boolean;
	level: number;
	tinted: boolean;
}): BackdropLayers {
	if (!seeThrough) return { opacity: 1, waves: 1 };
	// The canvas's own coverage, so album colours never change how see-through the window is.
	return { opacity: transparencyVars(true, level).bg, waves: tinted ? SEE_THROUGH_TINT : 0 };
}
