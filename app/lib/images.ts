import type { SpotifyImage } from "../spotify/types";

/** The smallest variant (Spotify gives 640, 300 and 64 px) still sharp at this size on this screen. */
export function pickImage(images: SpotifyImage[] | undefined | null, displayPx: number): string | undefined {
	if (!images || images.length === 0) return undefined;
	const dpr = typeof window === "undefined" ? 1 : Math.min(window.devicePixelRatio || 1, 3);
	const needed = displayPx * dpr;
	const sized = images.filter((img) => img.width != null);
	if (sized.length === 0) return images[0]?.url;
	const sorted = [...sized].sort((a, b) => (a.width ?? 0) - (b.width ?? 0));
	return (sorted.find((img) => (img.width ?? 0) >= needed) ?? sorted[sorted.length - 1]).url;
}
