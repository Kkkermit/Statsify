/**
 * How the album-colour backdrop (AlbumBackdrop) is layered behind the app.
 *
 * Opaque, the waves fill the window. See-through, the window must show exactly as much of what's
 * behind it as the transparency level says, so the backdrop is the theme's own canvas at that
 * level, with the album colours mixed in as a tint: toned album colours are far lighter than the
 * near-black canvas, so at full strength they read as a coloured sheet, not glass. Without colours
 * from artwork the glass stays neutral.
 */
import { transparencyVars } from "../settings/apply";
import type { Settings } from "../settings/store";

export const SEE_THROUGH_TINT = 0.4;

/**
 * Whether the backdrop is there at all. A full-screen desktop window is never see-through, so it
 * goes by "Album colour background", as with transparency off, not to a bare theme canvas. It stays
 * under the full-screen player: see-through, the window's glass is the player's background too;
 * opaque, the player would otherwise fade in over a bare canvas.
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
	/** Opacity of the whole backdrop: in see-through mode, how much of what's behind is covered. */
	opacity: number;
	/** Opacity of the album-colour waves over the theme's neutral canvas (0: neutral glass). */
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
	// The same coverage the canvas has without album colours, so turning them on never makes the
	// window more or less see-through.
	return { opacity: transparencyVars(true, level).bg, waves: tinted ? SEE_THROUGH_TINT : 0 };
}
