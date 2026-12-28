import { describe, expect, it } from "vitest";
import { DEFAULT_COLORS, pickAlbumAccent, sanitizeColors, useColors } from "./colors";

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
		// What the palette fills in for a flat grey cover is only faintly tinted.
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
