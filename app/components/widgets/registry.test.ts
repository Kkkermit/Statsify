import { describe, expect, it } from "vitest";
import { DEFAULT_OVERVIEW, overviewRows, WIDGET_TYPES } from "../../settings/layout";
import { CATALOG } from "./catalog";
import { EXTRA_WIDGETS } from "./extraWidgets";
import { DEFAULT_WIDGETS } from "./registry";

describe("the registry", () => {
	it("knows every type: a gallery entry, and a way to draw it (the default six with the page, the rest in one file)", () => {
		for (const type of WIDGET_TYPES) {
			expect(CATALOG[type].description).toMatch(/\.$/);
			expect(CATALOG[type].widths.length).toBeGreaterThan(0);
			const atStart = DEFAULT_OVERVIEW.some((w) => w.type === type);
			expect(Boolean(DEFAULT_WIDGETS[type])).toBe(atStart);
			expect(Boolean(EXTRA_WIDGETS[type])).toBe(!atStart);
		}
	});

	it("has the default Overview as it always was: in this order, two lists side by side, and widths its widgets offer", () => {
		expect(DEFAULT_OVERVIEW.map((w) => [w.id, w.width])).toEqual([
			["now-playing", "full"],
			["key-stats", "full"],
			["top-tracks", "half"],
			["recent", "half"],
			["top-artists", "full"],
			["listening-clock", "full"],
		]);
		expect(overviewRows(DEFAULT_OVERVIEW).map((row) => row.map((w) => w.type))).toEqual([
			["now-playing"],
			["key-stats"],
			["top-tracks", "recent"],
			["top-artists"],
			["listening-clock"],
		]);
		for (const w of DEFAULT_OVERVIEW) expect(CATALOG[w.type].widths[0]).toBe(w.width);
		expect(DEFAULT_OVERVIEW.every((w) => Object.keys(w.options).length === 0)).toBe(true);
	});
});
