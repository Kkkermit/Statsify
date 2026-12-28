/**
 * Colour choices beyond the accent preset (`ss.colors`): where the accent comes from, a background
 * tint and a chart colour of its own. The accent itself stays in `ss.settings`, so an older
 * Statsify that doesn't know this store leaves both as they are.
 */
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { anyVersion, appStorage, followOtherTabs } from "../lib/storage";
import { asRecord, pick } from "../lib/validate";
import { normalizeHex, rgbToHex, rgbToOklab } from "./accent";

export type TintStrength = 1 | 2 | 3;

interface Colors {
	/** The colour chosen in the settings, or the playing song's cover. */
	accentFrom: "choice" | "album";
	tint: "off" | "choice" | "album";
	/** #rrggbb, used when `tint` is "choice". */
	tintColor: string;
	tintStrength: TintStrength;
	/** Charts and heatmaps in the accent, or in `chartColor`. */
	chartFrom: "accent" | "choice";
	/** #rrggbb */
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

/** Storage can hold anything: every field is checked. */
export function sanitizeColors(raw: unknown): Colors {
	const r = asRecord(raw) ?? {};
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

/** The accent a cover gives: the most colourful of its palette (channels 0..255), if colourful enough. */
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
