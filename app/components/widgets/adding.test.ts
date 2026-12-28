import { describe, expect, it } from "vitest";
import { DEFAULT_OVERVIEW, WIDGET_TYPES } from "../../settings/layout";
import { testWidget as widget } from "../testUtils";
import { addableTypes, freshOptions, newWidgetId } from "./adding";

describe("adding a widget", () => {
	it("gives the first of a type its type as its id, then type-2, type-3…", () => {
		expect(newWidgetId("pinned", DEFAULT_OVERVIEW)).toBe("pinned");
		expect(newWidgetId("top-tracks", DEFAULT_OVERVIEW)).toBe("top-tracks-2");
		expect(newWidgetId("top-tracks", [...DEFAULT_OVERVIEW, widget("top-tracks", {}, "top-tracks-2")])).toBe(
			"top-tracks-3",
		);
		expect(newWidgetId("listening-clock", [])).toBe("listening-clock");
	});

	it("starts another of a type on a period the page doesn't show yet", () => {
		const page = [widget("top-tracks"), widget("top-tracks", { range: "medium_term" }, "top-tracks-2")];
		expect(freshOptions("top-tracks", [])).toEqual({});
		expect(freshOptions("top-tracks", page)).toEqual({ range: "long_term" });
		// A range that isn't one counts as the default.
		expect(freshOptions("top-albums", [widget("top-albums", { range: "forever" })])).toEqual({
			range: "medium_term",
		});
		expect(freshOptions("recent", page)).toEqual({});
	});

	it("offers each type not on the page, and those that can be there more than once", () => {
		expect(addableTypes(DEFAULT_OVERVIEW)).toEqual([
			"top-tracks",
			"top-artists",
			"new-releases",
			"pinned",
			"playlist",
			"this-week",
			"on-this-day",
			"never-played",
			"top-genres",
			"top-albums",
			"quick-links",
		]);
		expect(addableTypes([])).toEqual([...WIDGET_TYPES]);
	});
});
