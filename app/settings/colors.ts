/**
 * Colour choices beyond the accent preset (`ss.colors`): where the accent comes from (your choice
 * or the playing song's cover), a tint in the background and panels (tint.ts), and a chart colour
 * of its own. The defaults change nothing. The accent preset and custom accent stay in
 * `ss.settings`, whose version this store leaves alone, so an older Statsify that doesn't know
 * these keeps them for a newer one.
 */
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { anyVersion, appStorage, followOtherTabs } from "../lib/storage";
import { normalizeHex, rgbToHex, rgbToOklab } from "./accent";

/** Where the accent comes from: the colour you chose, or the playing song's cover. */
export type AccentFrom = "choice" | "album";
/** The background tint: none, a colour you choose, or the playing song's cover. */
export type TintFrom = "off" | "choice" | "album";
export type TintStrength = 1 | 2 | 3;
/** Charts and heatmaps: in the accent, or in a colour of their own. */
export type ChartFrom = "accent" | "choice";

export interface Colors {
	accentFrom: AccentFrom;
	tint: TintFrom;
	/** #rrggbb: the tint's hue when `tint` is "choice". */
	tintColor: string;
	tintStrength: TintStrength;
	chartFrom: ChartFrom;
	/** #rrggbb: charts and heatmaps when `chartFrom` is "choice". */
	chartColor: string;
}

export const DEFAULT_COLORS: Colors = {
	accentFrom: "choice",
	tint: "off",
	tintColor: "#4dabf7",
	tintStrength: 2,
	chartFrom: "accent",
	chartColor: "#4dabf7",
};

const pick = <T extends string | number>(value: unknown, allowed: readonly T[], fallback: T): T =>
	(allowed as readonly unknown[]).includes(value) ? (value as T) : fallback;

/** Storage can hold anything: keep each field only if it is one this version understands. */
export function sanitizeColors(raw: unknown): Colors {
	const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
	const d = DEFAULT_COLORS;
	return {
		accentFrom: pick(r.accentFrom, ["choice", "album"], d.accentFrom),
		tint: pick(r.tint, ["off", "choice", "album"], d.tint),
		tintColor: normalizeHex(r.tintColor) ?? d.tintColor,
		tintStrength: pick(r.tintStrength, [1, 2, 3], d.tintStrength),
		chartFrom: pick(r.chartFrom, ["accent", "choice"], d.chartFrom),
		chartColor: normalizeHex(r.chartColor) ?? d.chartColor,
	};
}

interface ColorsStore extends Colors {
	set: <K extends keyof Colors>(key: K, value: Colors[K]) => void;
	reset: () => void;
}

export const useColors = create<ColorsStore>()(
	persist(
		(set) => ({
			...DEFAULT_COLORS,
			set: (key, value) => set({ [key]: value } as Partial<Colors>),
			reset: () => set(DEFAULT_COLORS),
		}),
		{
			name: "ss.colors",
			version: 1,
			migrate: anyVersion,
			storage: createJSONStorage(() => appStorage),
			partialize: ({ set: _set, reset: _reset, ...rest }) => rest,
			merge: (persisted, current) => ({ ...current, ...sanitizeColors(persisted) }),
		},
	),
);
followOtherTabs(useColors);

/** Below this OKLCH chroma a colour reads as grey: a black-and-white cover gives no accent. */
const MIN_ALBUM_CHROMA = 0.05;

/**
 * The accent a cover gives (#rrggbb): the most colourful of its palette colours (0..255), or null
 * when none is colourful enough (a black-and-white cover), so your own accent stays. Its lightness
 * doesn't matter: the accent engine moves it until it reads on the theme.
 */
export function pickAlbumAccent(palette: readonly (readonly number[])[] | null | undefined): string | null {
	let best: string | null = null;
	let most = MIN_ALBUM_CHROMA;
	for (const c of palette ?? []) {
		const rgb = [c[0] / 255, c[1] / 255, c[2] / 255] as [number, number, number];
		const [, a, b] = rgbToOklab(rgb);
		const chroma = Math.hypot(a, b);
		if (chroma >= most) {
			most = chroma;
			best = rgbToHex(rgb);
		}
	}
	return best;
}
