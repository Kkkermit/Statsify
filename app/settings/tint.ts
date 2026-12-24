/**
 * Background tint: the theme's canvas, panels and borders take on a little of a colour's hue (the
 * one you chose, or the playing song's), each keeping its own lightness (OKLab L), so the theme
 * keeps its depth and its text keeps its contrast. The tinted surfaces are checked against the
 * theme's text: muted text >= 7:1 (6.5:1 on Light's third surface, 6.7:1 untinted), subtle text
 * >= 4.5:1, a slider's empty track >= 3:1 and tooltip text >= 7:1. If any falls short the chroma
 * comes down until all pass. The accent is then worked out against the tinted surfaces
 * (accentTokens' `table`). Never for High contrast.
 *
 * Loaded on demand (apply.ts), only while a tint is on: nobody without one downloads it.
 */
import {
	contrast,
	hexToRgb,
	inGamut,
	oklabToLinear,
	rgbToHex,
	rgbToOklab,
	SURFACES,
	toGamma,
	type ResolvedTheme,
	type Rgb,
	type SurfaceTable,
} from "./accent";
import type { TintStrength } from "./colors";

/** The OKLCH chroma the surfaces take at each strength (before any check lowers it). */
export const TINT_CHROMA: Record<TintStrength, number> = { 1: 0.012, 2: 0.022, 3: 0.032 };

/** Borders are a light (dark on Light) veil of the hue, this much more colourful than the surfaces. */
const BORDER_CHROMA = 3;

type TintedTheme = Exclude<ResolvedTheme, "contrast">;

interface ThemeTokens {
	muted: string;
	subtle: string;
	track: string;
	/** The borders' lightness (OKLab) and their two opacities. */
	border: [number, number, number];
	/** Where the tooltip isn't drawn on --surface-3 (Light's dark tooltip): its fill and text. */
	tip?: { bg: string; fg: string; muted: string };
}

/** Each theme's text, track and border tokens, as index.css sets them (keep in step). */
const TOKENS: Record<TintedTheme, ThemeTokens> = {
	midnight: { muted: "#b3b3b3", subtle: "#8f8f8f", track: "#6b6b6b", border: [0.97, 0.08, 0.16] },
	oled: { muted: "#b3b3b3", subtle: "#8f8f8f", track: "#6b6b6b", border: [0.97, 0.09, 0.18] },
	forest: { muted: "#b5c4b8", subtle: "#8fa394", track: "#6b7a6e", border: [0.96, 0.09, 0.18] },
	light: {
		muted: "#4b5249",
		subtle: "#646b62",
		track: "#7d857b",
		border: [0.15, 0.09, 0.18],
		tip: { bg: "#1d211c", fg: "#ffffff", muted: "#c8cec5" },
	},
};

/** The colour at OKLab lightness L, chroma C and hue h (radians), its chroma cut to fit sRGB, as #rrggbb. */
function oklch(L: number, C: number, h: number): Rgb {
	const at = (k: number) => oklabToLinear([L, C * k * Math.cos(h), C * k * Math.sin(h)]);
	let k = 1;
	if (!inGamut(at(1))) {
		let lo = 0;
		let hi = 1;
		for (let i = 0; i < 16; i++) {
			const mid = (lo + hi) / 2;
			if (inGamut(at(mid))) lo = mid;
			else hi = mid;
		}
		k = lo;
	}
	return hexToRgb(rgbToHex(at(k).map((c) => toGamma(Math.min(1, Math.max(0, c)))) as Rgb));
}

const lightness = (hex: string) => rgbToOklab(hexToRgb(hex))[0];
const atLeast = (fg: string, backgrounds: Rgb[], min: number) =>
	backgrounds.every((bg) => contrast(hexToRgb(fg), bg) >= min);

export interface Tint {
	/** The tinted canvas and surfaces, for accentTokens. */
	table: SurfaceTable;
	/** The CSS custom properties to set on <html>. */
	vars: Record<string, string>;
}

/**
 * The theme's surfaces tinted with `hex`'s hue at `strength`, or null when there is nothing to
 * tint: High contrast, or a grey (no hue to lend).
 */
export function tintTheme(hex: string, theme: ResolvedTheme, strength: TintStrength): Tint | null {
	if (theme === "contrast") return null;
	const tokens = TOKENS[theme];
	const [, a, b] = rgbToOklab(hexToRgb(hex));
	if (Math.hypot(a, b) < 0.02) return null;
	const h = Math.atan2(b, a);
	const base = SURFACES[theme];
	const levels = [base.bg, ...base.surfaces, tokens.tip?.bg ?? base.bg].map(lightness);

	const build = (C: number) => {
		const [bg, s1, s2, s3, tip] = levels.map((L) => oklch(L, C, h));
		return { bg, s1, s2, s3, tip };
	};
	const passes = ({ bg, s1, s2, s3, tip }: ReturnType<typeof build>) => {
		const light = theme === "light";
		return (
			atLeast(tokens.muted, light ? [bg, s1, s2] : [bg, s1, s2, s3], 7) &&
			(!light || atLeast(tokens.muted, [s3], 6.5)) &&
			atLeast(tokens.subtle, [bg, s1, s2, s3], 4.5) &&
			atLeast(tokens.track, [bg, s1, s2], 3) &&
			(!tokens.tip || (atLeast(tokens.tip.fg, [tip], 7) && atLeast(tokens.tip.muted, [tip], 7)))
		);
	};

	let C = TINT_CHROMA[strength];
	if (!passes(build(C))) {
		// The largest chroma that still passes (at 0, the theme's own lightness in grey).
		let lo = 0;
		let hi = C;
		for (let i = 0; i < 10; i++) {
			const mid = (lo + hi) / 2;
			if (passes(build(mid))) lo = mid;
			else hi = mid;
		}
		C = lo;
		if (!passes(build(C))) return null;
	}
	const t = build(C);
	const [borderL, thin, strong] = tokens.border;
	const line = oklch(borderL, C * BORDER_CHROMA, h)
		.map((c) => Math.round(c * 255))
		.join(" ");
	const table: SurfaceTable = { bg: rgbToHex(t.bg), surfaces: [rgbToHex(t.s1), rgbToHex(t.s2), rgbToHex(t.s3)] };
	const vars: Record<string, string> = {
		"--bg": table.bg,
		"--surface-1": table.surfaces[0],
		"--surface-2": table.surfaces[1],
		"--surface-3": table.surfaces[2],
		"--border": `rgb(${line} / ${thin})`,
		"--border-strong": `rgb(${line} / ${strong})`,
	};
	if (tokens.tip) vars["--tip-bg"] = rgbToHex(t.tip);
	return { table, vars };
}
