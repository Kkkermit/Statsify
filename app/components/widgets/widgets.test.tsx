import { act, screen, waitFor, within } from "@testing-library/react";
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
import * as releases from "../../releases/useReleases";
import { enterDemo, signOut } from "../../spotify/auth";
import * as endpoints from "../../spotify/endpoints";
import { renderWithProviders } from "../testUtils";
import { addableTypes, freshOptions, newWidgetId } from "./adding";
import { AddWidget } from "./AddWidget";
import { CATALOG } from "./catalog";
import { EXTRA_WIDGETS } from "./extraWidgets";
import { DEFAULT_WIDGETS } from "./registry";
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
	widgetMenu(w).map((i) => `${i.group ?? ""}/${i.label}${i.checked ? " ✓" : ""}`);

beforeEach(() => useLayout.setState({ overview: defaultOverview() }));
afterEach(() => vi.restoreAllMocks());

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

	it("from the gallery: at the end of the page, in its width, then says so and hands over its id", async () => {
		const user = userEvent.setup();
		const announce = vi.spyOn(await import("../../lib/notify"), "announce");
		const onAdded = vi.fn();
		renderWithProviders(<AddWidget onAdded={onAdded} />);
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
		renderWithProviders(<AddWidget onAdded={() => undefined} />);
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
		act(() => useLayout.setState({ overview: [...defaultOverview(), second] }));
		const range = widgetMenu(second).find((i) => i.label === "Last year");
		act(() => range?.onSelect());
		const half = widgetMenu(second).find((i) => i.label === "Half width");
		act(() => half?.onSelect());
		const overview = useLayout.getState().overview;
		expect(overview.at(-1)).toEqual({ ...second, width: "half", options: { range: "long_term" } });
		expect(overview.slice(0, -1)).toEqual(defaultOverview());
	});
});

describe("an album with no artist to name", () => {
	beforeEach(() => enterDemo());
	afterEach(() => signOut());

	it("is described without a stray dot, in Top albums and in New releases", async () => {
		const none = { id: "a1", name: "Untitled", uri: "spotify:album:a1", images: [], artists: [], releaseYear: 2020 };
		vi.spyOn(endpoints, "getTopTracks").mockResolvedValue([{ id: "t1", name: "Song", artists: [], album: none }] as never);
		vi.spyOn(releases, "useReleases").mockReturnValue({
			...releases.useReleasesView.getState(),
			ready: true,
			releases: [{ ...none, kind: "album", date: "2026-12-01", day: Date.now() - 86_400_000, tracks: 9, foundAt: 1 }],
		});
		const { "top-albums": TopAlbums, "new-releases": NewReleases } = EXTRA_WIDGETS;
		const props = (type: WidgetInstance["type"]) => ({ widget: widget(type), options: {}, day: Date.now() });
		renderWithProviders(
			<>
				{TopAlbums ? <TopAlbums {...props("top-albums")} /> : null}
				{NewReleases ? <NewReleases {...props("new-releases")} /> : null}
			</>,
		);
		const links = () => screen.getAllByRole("link", { name: "Untitled" });
		await waitFor(() => expect(links()).toHaveLength(2));
		for (const link of links()) expect(link.nextElementSibling?.textContent).toMatch(/^(2020|Album) · /);
	});
});

describe("the Playlist widget", () => {
	beforeEach(() => enterDemo());
	afterEach(() => signOut());

	it("is called by the playlist's name on Spotify after a rename there, for its frame too", async () => {
		const [playlist] = await endpoints.getMyPlaylists();
		const chosen = widget("playlist", { playlistId: playlist.id, playlistName: "Its old name", rows: 10 });
		act(() => useLayout.setState({ overview: [chosen] }));
		const { playlist: PlaylistWidget } = EXTRA_WIDGETS;
		if (!PlaylistWidget) throw new Error("No Playlist widget");
		renderWithProviders(<PlaylistWidget widget={chosen} options={chosen.options} day={0} />);
		expect(await screen.findByRole("heading", { name: playlist.name })).toBeInTheDocument();
		const [kept] = useLayout.getState().overview;
		expect(widgetLabel(kept)).toBe(playlist.name);
		expect(kept.options.rows).toBe(10);
	});
});
