import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	DEFAULT_OVERVIEW,
	defaultOverview,
	MAX_WIDGETS,
	overviewRows,
	useLayout,
	WIDGET_TYPES,
	type WidgetInstance,
} from "../../settings/layout";
import { renderWithProviders } from "../testUtils";
import { addableTypes, freshOptions, newWidgetId } from "./adding";
import { AddWidget } from "./AddWidget";
import { CATALOG } from "./catalog";
import { EXTRA_WIDGETS } from "./extraWidgets";
import { WIDGET_HOST, WIDGETS } from "./registry";
import { widgetLabel, widgetMenu } from "./widgetMenu";

const widget = (
	type: WidgetInstance["type"],
	options: Record<string, unknown> = {},
	id: string = type,
): WidgetInstance => ({
	id,
	type,
	width: "full",
	options,
});
const labels = (w: WidgetInstance) =>
	widgetMenu(w, WIDGET_HOST).map((i) => `${i.group ?? ""}/${i.label}${i.checked ? " ✓" : ""}`);

beforeEach(() => useLayout.setState({ overview: defaultOverview() }));
afterEach(() => vi.restoreAllMocks());

describe("the registry", () => {
	it("knows every type: a name, a gallery entry, and a way to draw it (the default six with the page, the rest in one file)", () => {
		for (const type of WIDGET_TYPES) {
			expect(WIDGETS[type].title).toBeTruthy();
			expect(CATALOG[type].description).toMatch(/\.$/);
			expect(CATALOG[type].widths.length).toBeGreaterThan(0);
			const atStart = DEFAULT_OVERVIEW.some((w) => w.type === type);
			expect(Boolean(WIDGETS[type].Component)).toBe(atStart);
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
		// Added back from the gallery, a default widget takes the width it has on the default page.
		for (const w of DEFAULT_OVERVIEW) expect(CATALOG[w.type].widths[0]).toBe(w.width);
		expect(DEFAULT_OVERVIEW.every((w) => Object.keys(w.options).length === 0)).toBe(true);
	});
});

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
		expect(freshOptions("top-tracks", [], WIDGET_HOST)).toEqual({});
		expect(freshOptions("top-tracks", page, WIDGET_HOST)).toEqual({ range: "long_term" });
		// A range that isn't one counts as the default.
		expect(freshOptions("top-albums", [widget("top-albums", { range: "forever" })], WIDGET_HOST)).toEqual({
			range: "medium_term",
		});
		expect(freshOptions("recent", page, WIDGET_HOST)).toEqual({});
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
			"top-genres",
			"top-albums",
			"quick-links",
		]);
		expect(addableTypes([])).toEqual([...WIDGET_TYPES]);
	});

	it("from the gallery: at the end of the page, in its width, then says so and hands over its id", async () => {
		const user = userEvent.setup();
		const announce = vi.spyOn(await import("../../lib/notify"), "announce");
		const onAdded = vi.fn();
		renderWithProviders(<AddWidget host={WIDGET_HOST} onAdded={onAdded} />);
		await user.click(screen.getByRole("button", { name: "Add widget" }));
		const gallery = screen.getByRole("dialog", { name: "Add widget" });
		const item = within(gallery).getByRole("button", { name: "Top tracks" });
		expect(item).toHaveAccessibleDescription(/On your Overview: add another/);
		await user.click(item);
		const added = useLayout.getState().overview.at(-1);
		expect(added).toEqual({ id: "top-tracks-2", type: "top-tracks", width: "half", options: { range: "medium_term" } });
		expect(onAdded).toHaveBeenCalledWith("top-tracks-2");
		expect(announce).toHaveBeenCalledWith("Added Top tracks at the end of the page");
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("says when the page is full rather than offering more", async () => {
		const user = userEvent.setup();
		act(() =>
			useLayout.setState({
				overview: Array.from({ length: MAX_WIDGETS }, (_, i) => widget("top-tracks", {}, `top-tracks-${i + 2}`)),
			}),
		);
		renderWithProviders(<AddWidget host={WIDGET_HOST} onAdded={() => undefined} />);
		await user.click(screen.getByRole("button", { name: "Add widget" }));
		expect(screen.getByText(/holds up to 16 widgets/)).toBeInTheDocument();
		expect(screen.queryByRole("list", { name: "Widgets you can add" })).toBeNull();
	});
});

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
		// Four tiles take the whole width: nothing to choose.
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
		expect(widgetLabel(hostile, WIDGET_HOST)).toBe("Top tracks");
		expect(widgetLabel(widget("top-artists", { range: "medium_term" }), WIDGET_HOST)).toBe("Top artists · 6 months");
		expect(widgetLabel(widget("playlist", { playlistId: "abc", playlistName: "Road trip" }), WIDGET_HOST)).toBe(
			"Road trip",
		);
		expect(widgetLabel(widget("playlist", { playlistId: "../x", playlistName: "Road trip" }), WIDGET_HOST)).toBe(
			"Playlist",
		);
	});

	it("changes the widget it belongs to, and only it, checked as it's kept", () => {
		const second = widget("top-tracks", {}, "top-tracks-2");
		act(() => useLayout.setState({ overview: [...defaultOverview(), second] }));
		const range = widgetMenu(second, WIDGET_HOST).find((i) => i.label === "Last year");
		act(() => range?.onSelect());
		const half = widgetMenu(second, WIDGET_HOST).find((i) => i.label === "Half width");
		act(() => half?.onSelect());
		const overview = useLayout.getState().overview;
		expect(overview.at(-1)).toEqual({ ...second, width: "half", options: { range: "long_term" } });
		expect(overview.slice(0, -1)).toEqual(defaultOverview());
	});
});
