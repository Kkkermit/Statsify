import { describe, expect, it } from "vitest";
import {
	ACCENT_PRESETS,
	accentTokens,
	contrast,
	hexToRgb,
	hslToRgb,
	rgbToHex,
	rgbToOklab,
	SURFACES,
	type ResolvedTheme,
} from "./accent";
import { DEFAULT_COLORS, pickAlbumAccent, sanitizeColors, useColors } from "./colors";
import { tintTheme, TINT_CHROMA } from "./tint";

/** Text and track tokens per theme, as index.css sets them (independent of tint.ts's own table). */
const TEXT: Record<
	Exclude<ResolvedTheme, "contrast">,
	{ muted: string; subtle: string; track: string; danger: string }
> = {
	midnight: { muted: "#b3b3b3", subtle: "#8f8f8f", track: "#6b6b6b", danger: "#ff6b6b" },
	oled: { muted: "#b3b3b3", subtle: "#8f8f8f", track: "#6b6b6b", danger: "#ff6b6b" },
	forest: { muted: "#b5c4b8", subtle: "#8fa394", track: "#6b7a6e", danger: "#ff6b6b" },
	light: { muted: "#4b5249", subtle: "#646b62", track: "#7d857b", danger: "#c62828" },
};

const ratio = (a: string, b: string) => contrast(hexToRgb(a), hexToRgb(b));

/** A surface with an `rgb(r g b / a)` veil painted over it, as #rrggbb. */
function over(surface: string, rgba: string): string {
	const [r, g, b, a] = (rgba.match(/[\d.]+/g) ?? []).map(Number);
	const s = hexToRgb(surface);
	return rgbToHex([r, g, b].map((c, i) => s[i] * (1 - a) + (c / 255) * a) as [number, number, number]);
}

/** Deterministic pseudo-random numbers (mulberry32), so a failure names a colour that fails again. */
function random(seed: number): () => number {
	let a = seed;
	return () => {
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const chroma = (hex: string) => {
	const [, a, b] = rgbToOklab(hexToRgb(hex));
	return Math.hypot(a, b);
};

describe("background tint", () => {
	// 200 tints of every hue, at random saturation and lightness; and the accents on top of them:
	// the nine presets and one colour of your own (a different one with each tint).
	const rnd = random(1_400);
	const randomColour = () => rgbToHex(hslToRgb([rnd() * 360, 0.3 + rnd() * 0.7, 0.15 + rnd() * 0.75]));
	const HUES = Array.from({ length: 200 }, randomColour);
	const CUSTOM = Array.from({ length: 200 }, randomColour);
	const THEMES: ResolvedTheme[] = ["midnight", "oled", "forest", "light", "contrast"];

	it.each(THEMES)(
		"keeps every text, track, tooltip and accent target on tinted %s, for every preset, hue and strength",
		(theme) => {
			let tinted = 0;
			for (const [n, tint] of HUES.entries()) {
				for (const strength of [1, 2, 3] as const) {
					const t = tintTheme(tint, theme, strength);
					const at = `tint ${tint} at ${strength} on ${theme}`;
					const table = t?.table ?? SURFACES[theme];
					const { bg, surfaces } = table;
					const [s1, s2, s3] = surfaces;
					if (theme === "contrast") expect(t, at).toBeNull();
					if (t && theme !== "contrast") {
						tinted++;
						const text = TEXT[theme];
						for (const s of [bg, s1, s2]) expect(ratio(text.muted, s), `${at}: muted`).toBeGreaterThanOrEqual(7);
						expect(ratio(text.muted, s3), `${at}: muted on surface 3`).toBeGreaterThanOrEqual(
							theme === "light" ? 6.5 : 7,
						);
						for (const s of [bg, s1, s2, s3])
							expect(ratio(text.subtle, s), `${at}: subtle`).toBeGreaterThanOrEqual(4.5);
						for (const s of [bg, s1, s2]) expect(ratio(text.track, s), `${at}: track`).toBeGreaterThanOrEqual(3);
						for (const s of [bg, s1, s2]) expect(ratio(text.danger, s), `${at}: danger`).toBeGreaterThanOrEqual(4.5);
						if (theme === "light") {
							expect(ratio("#ffffff", t.vars["--tip-bg"]), `${at}: tooltip`).toBeGreaterThanOrEqual(7);
							expect(ratio("#c8cec5", t.vars["--tip-bg"]), `${at}: tooltip muted`).toBeGreaterThanOrEqual(7);
						}
						// Each surface keeps its lightness; only the hue and a little chroma change.
						const base = SURFACES[theme];
						for (const [i, s] of [bg, ...surfaces].entries()) {
							expect(
								Math.abs(rgbToOklab(hexToRgb(s))[0] - rgbToOklab(hexToRgb([base.bg, ...base.surfaces][i]))[0]),
								at,
							).toBeLessThan(0.012);
							expect(chroma(s), at).toBeLessThanOrEqual(TINT_CHROMA[strength] + 0.006);
						}
						// Every token is a colour CSS understands (and the start-up script accepts).
						for (const v of Object.values(t.vars)) expect(v).toMatch(/^(#[0-9a-f]{6}|rgb\(\d+ \d+ \d+ \/ [\d.]+\))$/);
					}
					// Every accent, worked out on these surfaces.
					for (const accent of [...ACCENT_PRESETS.map((p) => p.color), CUSTOM[n]]) {
						const a = accentTokens(accent, theme, table);
						const on = `${at}, accent ${accent}`;
						for (const s of [bg, ...surfaces])
							expect(ratio(a["--accent-text"], s), `${on}: text`).toBeGreaterThanOrEqual(4.5);
						for (const s of surfaces)
							expect(
								ratio(a["--accent-text"], over(s, a["--accent-soft"])),
								`${on}: text on its tint`,
							).toBeGreaterThanOrEqual(4.5);
						expect(ratio(a["--accent-ink"], a["--accent"]), `${on}: ink`).toBeGreaterThanOrEqual(4.5);
						expect(ratio(a["--chart-1"], s1), `${on}: chart`).toBeGreaterThanOrEqual(3);
						expect(ratio(a["--chart-ink"], a["--chart-1"]), `${on}: chart ink`).toBeGreaterThanOrEqual(4.5);
					}
				}
			}
			// Only greys go untinted: nearly every colour tints every theme but High contrast.
			if (theme !== "contrast") expect(tinted).toBeGreaterThan(HUES.length * 3 * 0.9);
		},
		// 6,000 accents a theme: room for a busy machine.
		30_000,
	);

	it("shows: stronger is more colourful, and the hue is the tint's", () => {
		const weak = tintTheme("#4dabf7", "midnight", 1)!;
		const strong = tintTheme("#4dabf7", "midnight", 3)!;
		expect(chroma(strong.table.surfaces[1])).toBeGreaterThan(chroma(weak.table.surfaces[1]));
		const [, a, b] = rgbToOklab(hexToRgb(strong.table.surfaces[1]));
		const [, ta, tb] = rgbToOklab(hexToRgb("#4dabf7"));
		const angle = Math.abs(Math.atan2(b, a) - Math.atan2(tb, ta));
		expect(Math.min(angle, 2 * Math.PI - angle)).toBeLessThan(0.15);
		// OLED stays pure black where it is black; its panels take the tint.
		const oled = tintTheme("#ff6b6b", "oled", 3)!;
		expect(oled.vars["--bg"]).toBe("#000000");
		expect(oled.vars["--surface-1"]).not.toBe("#0b0b0b");
	});

	it("never tints High contrast, and a grey has no hue to lend", () => {
		expect(tintTheme("#4dabf7", "contrast", 3)).toBeNull();
		for (const grey of ["#808080", "#f5f5f5", "#000000", "#ffffff"]) expect(tintTheme(grey, "midnight", 3)).toBeNull();
	});
});

describe("album accent", () => {
	it("takes the cover's most colourful colour", () => {
		expect(
			pickAlbumAccent([
				[40, 40, 40],
				[200, 30, 30],
				[120, 90, 90],
				[240, 240, 240],
			]),
		).toBe("#c81e1e");
		expect(
			pickAlbumAccent([
				[20, 60, 200],
				[200, 30, 30],
			]),
		).toBe("#143cc8");
	});

	it("gives none for a black-and-white or nearly grey cover, so your own accent stays", () => {
		expect(
			pickAlbumAccent([
				[0, 0, 0],
				[255, 255, 255],
				[128, 128, 128],
				[60, 60, 60],
			]),
		).toBeNull();
		// The palette's filler colours for a flat grey cover are only faintly tinted.
		expect(
			pickAlbumAccent([
				[128, 128, 128],
				[119, 115, 114],
				[146, 140, 139],
				[104, 101, 100],
			]),
		).toBeNull();
		expect(pickAlbumAccent(null)).toBeNull();
		expect(pickAlbumAccent([])).toBeNull();
	});
});

describe("colour settings", () => {
	it("keep only values this version understands", () => {
		expect(sanitizeColors(undefined)).toEqual(DEFAULT_COLORS);
		expect(
			sanitizeColors({
				accentFrom: "album",
				tint: "choice",
				tintColor: "#ABC",
				tintStrength: 3,
				chartFrom: "choice",
				chartColor: "ff0000",
			}),
		).toEqual({
			accentFrom: "album",
			tint: "choice",
			tintColor: "#aabbcc",
			tintStrength: 3,
			chartFrom: "choice",
			chartColor: "#ff0000",
		});
		expect(
			sanitizeColors({
				accentFrom: "radio",
				tint: "on",
				tintColor: "url(x)",
				tintStrength: "3",
				chartFrom: ["choice"],
				chartColor: "red;}",
				__proto__: { tint: "album" },
			}),
		).toEqual(DEFAULT_COLORS);
		expect(sanitizeColors({ tintStrength: 4 }).tintStrength).toBe(2);
	});

	it("reset with Reset appearance, back to the defaults that change nothing", () => {
		useColors.getState().set("tint", "album");
		useColors.getState().set("chartColor", "#ff0000");
		useColors.getState().reset();
		expect(sanitizeColors(useColors.getState())).toEqual(DEFAULT_COLORS);
	});
});
