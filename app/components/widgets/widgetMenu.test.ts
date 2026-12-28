import { beforeEach, describe, expect, it } from "vitest";
import { defaultOverview, useLayout, type WidgetInstance } from "../../settings/layout";
import { testWidget as widget } from "../testUtils";
import { widgetLabel, widgetMenu } from "./widgetMenu";

const labels = (w: WidgetInstance) =>
	widgetMenu(w).map((i) => `${i.group ?? ""}/${i.label}${i.checked ? " ✓" : ""}`);

beforeEach(() => useLayout.setState({ overview: defaultOverview() }));

describe("a widget's menu and name", () => {
	it("offers Width, Rows and Range as the type takes them, the current one ticked", () => {
		expect(labels(widget("top-tracks", { range: "long_term", rows: 10 }))).toEqual([
			"Width/Full width ✓",
			"Width/Half width",
			"Rows/6 rows",
			"Rows/10 rows ✓",
			"Range/Last 4 weeks",
			"Range/Last 6 months",
			"Range/Last year ✓",
		]);
		// Four tiles take the whole width.
		expect(labels(widget("key-stats"))).toEqual([]);
		expect(labels(widget("recent"))).toEqual([
			"Width/Full width ✓",
			"Width/Half width",
			"Rows/6 rows ✓",
			"Rows/10 rows",
		]);
		expect(labels(widget("playlist", { playlistId: "abc", playlistName: "Road trip" }))).toEqual([
			"Width/Full width ✓",
			"Width/Half width",
			"Rows/6 rows ✓",
			"Rows/10 rows",
			"/Choose another playlist…",
		]);
	});

	it("reads options checked: ones that are wrong for the type, or malformed, count as the default", () => {
		const hostile = widget("top-tracks", { range: "forever", rows: 99, playlistId: "x", playlistName: "Not here" });
		expect(labels(hostile)).toContain("Range/Last 4 weeks ✓");
		expect(labels(hostile)).toContain("Rows/6 rows ✓");
		expect(widgetLabel(hostile)).toBe("Top tracks");
		expect(widgetLabel(widget("top-artists", { range: "medium_term" }))).toBe("Top artists · 6 months");
		expect(widgetLabel(widget("playlist", { playlistId: "abc", playlistName: "Road trip" }))).toBe(
			"Road trip",
		);
		expect(widgetLabel(widget("playlist", { playlistId: "../x", playlistName: "Road trip" }))).toBe(
			"Playlist",
		);
	});

	it("changes the widget it belongs to, and only it, checked as it's kept", () => {
		const second = widget("top-tracks", {}, "top-tracks-2");
		useLayout.setState({ overview: [...defaultOverview(), second] });
		const range = widgetMenu(second).find((i) => i.label === "Last year");
		range?.onSelect();
		const half = widgetMenu(second).find((i) => i.label === "Half width");
		half?.onSelect();
		const overview = useLayout.getState().overview;
		expect(overview.at(-1)).toEqual({ ...second, width: "half", options: { range: "long_term" } });
		expect(overview.slice(0, -1)).toEqual(defaultOverview());
	});
});
