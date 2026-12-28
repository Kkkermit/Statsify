import { beforeEach, describe, expect, it } from "vitest";
import {
	DEFAULT_OVERVIEW,
	MAX_WIDGETS,
	overviewRows,
	sanitizeOverview,
	setOverviewWidgets,
	setWidgetOptions,
	useLayout,
	widgetOptions,
	type WidgetInstance,
} from "./layout";
import {
	sanitizeLayout,
	sanitizeNav,
	setCardOptions,
	setNavPrefs,
	setReleasesPrefs,
	setSections,
	setSongListOptions,
} from "./pageOptions";
import { HOME, sanitizeStart, setStart } from "./start";

const w = (id: string, type: string, extra: Record<string, unknown> = {}) => ({
	id,
	type,
	width: "full",
	options: {},
	...extra,
});

describe("the Overview's widgets", () => {
	it("keeps known types with well-formed ids, and drops the rest", () => {
		const out = sanitizeOverview([
			w("now-playing", "now-playing"),
			w("Bad Id", "recent"),
			w("x".repeat(25), "recent"),
			w("ok", "no-such-widget"),
			w("constructor", "__proto__"),
			null,
			"key-stats",
			7,
			w("recent", "recent", { width: "half" }),
		]);
		expect(out).toEqual([
			{ id: "now-playing", type: "now-playing", width: "full", options: {} },
			{ id: "recent", type: "recent", width: "half", options: {} },
		]);
	});

	it("takes a type twice only if it may be on the page more than once, and never an id twice", () => {
		const out = sanitizeOverview([
			w("top-tracks", "top-tracks"),
			w("top-tracks-2", "top-tracks"),
			w("top-tracks", "top-artists"),
			w("key-stats", "key-stats"),
			w("key-stats-2", "key-stats"),
			w("p1", "playlist"),
			w("p2", "playlist"),
			w("a1", "top-albums"),
			w("a2", "top-albums"),
		]);
		expect(out.map((x) => x.id)).toEqual(["top-tracks", "top-tracks-2", "key-stats", "p1", "p2", "a1", "a2"]);
	});

	it(`holds at most ${MAX_WIDGETS}, and looks at only so many entries`, () => {
		const many = Array.from({ length: 40 }, (_, i) => w(`t${i}`, "top-tracks"));
		expect(sanitizeOverview(many)).toHaveLength(MAX_WIDGETS);
		const huge = [...Array.from({ length: 100_000 }, () => null), w("recent", "recent")];
		// Only the first 64 are looked at: none usable there, so the default.
		expect(sanitizeOverview(huge)).toEqual(DEFAULT_OVERVIEW);
	});

	it("keeps only the options the widget's type takes, of the right kind", () => {
		const [tracks, recent, artists, playlist, clock] = sanitizeOverview([
			w("top-tracks", "top-tracks", { options: { range: "long_term", rows: 10, playlistId: "abc" } }),
			w("recent", "recent", { options: { range: "long_term", rows: 7 } }),
			w("top-artists", "top-artists", { options: { range: "forever", rows: 6 } }),
			w("playlist", "playlist", {
				options: { playlistId: "37i9dQZF1DXcBWIGoYBM5M", playlistName: "Road trip", rows: 6 },
			}),
			w("listening-clock", "listening-clock", { width: "wide", options: "all" }),
		]);
		expect(widgetOptions(tracks)).toEqual({ range: "long_term", rows: 10 });
		expect(tracks.options).toEqual({ range: "long_term", rows: 10 });
		expect(recent.options).toEqual({});
		expect(widgetOptions(recent)).toEqual({});
		expect(widgetOptions(artists)).toEqual({});
		expect(widgetOptions(playlist)).toEqual({
			playlistId: "37i9dQZF1DXcBWIGoYBM5M",
			playlistName: "Road trip",
			rows: 6,
		});
		expect(clock).toEqual({ id: "listening-clock", type: "listening-clock", width: "full", options: {} });
		expect(widgetOptions({ type: "playlist", options: { playlistId: "../me", playlistName: "x" } })).toEqual({});
		expect(widgetOptions({ type: "playlist", options: { playlistId: "abc", playlistName: "x".repeat(301) } })).toEqual({
			playlistId: "abc",
			playlistName: "x".repeat(300),
		});
	});

	it("keeps an empty Overview empty, but puts back the default for one that held only junk or isn't a list", () => {
		expect(sanitizeOverview([])).toEqual([]);
		expect(sanitizeOverview([null, 1, "x"])).toEqual(DEFAULT_OVERVIEW);
		expect(sanitizeOverview({ 0: w("recent", "recent") })).toEqual(DEFAULT_OVERVIEW);
	});

	it("survives JSON built to pollute prototypes", () => {
		const raw = JSON.parse(
			'[{"id":"recent","type":"recent","__proto__":{"width":"half"},"options":{"__proto__":{"rows":10}}}]',
		) as unknown;
		const [recent] = sanitizeOverview(raw);
		expect(recent.width).toBe("full");
		expect(widgetOptions(recent)).toEqual({});
		expect(Object.getPrototypeOf(recent.options)).toBe(Object.prototype);
		expect(({} as Record<string, unknown>).width).toBeUndefined();
		expect(({} as Record<string, unknown>).rows).toBeUndefined();
		const layout = sanitizeLayout(
			JSON.parse(
				'{"__proto__":{"overview":[]},"sections":{"__proto__":{"order":["x"]}},"cards":{"constructor":{"view":"list"}}}',
			),
		);
		expect(layout.overview).toEqual(DEFAULT_OVERVIEW);
		expect(layout.sections).toEqual({});
		expect(layout.cards).toEqual({});
	});
});

describe("rows of the Overview", () => {
	const at = (...widths: ("full" | "half")[]) =>
		overviewRows(widths.map((width, i) => ({ id: `w${i}`, width }))).map((row) => row.map((x) => x.id).join("+"));
	it("pairs half-width widgets in order; one without a partner spans its row", () => {
		expect(at("full", "half", "half", "full")).toEqual(["w0", "w1+w2", "w3"]);
		expect(at("half", "full", "half")).toEqual(["w0", "w1", "w2"]);
		expect(at("half", "half", "half")).toEqual(["w0+w1", "w2"]);
		expect(at()).toEqual([]);
		expect(overviewRows(DEFAULT_OVERVIEW).map((row) => row.length)).toEqual([1, 1, 2, 1, 1]);
	});
});

describe("the store", () => {
	beforeEach(async () => {
		localStorage.clear();
		await useLayout.persist.rehydrate();
	});

	it("reads what was saved, checking the Overview and keeping the rest as stored, for what reads it to check", async () => {
		localStorage.setItem(
			"ss.layout",
			JSON.stringify({
				state: {
					overview: [w("recent", "recent"), w("recent", "recent")],
					nav: { hidden: ["/settings"] },
					start: { kind: "page", path: "/streams" },
					songs: { density: "compact" },
					cards: "x",
				},
				version: 1,
			}),
		);
		await useLayout.persist.rehydrate();
		const s = useLayout.getState();
		expect(s.overview.map((x) => x.id)).toEqual(["recent"]);
		expect(s.nav).toEqual({ hidden: ["/settings"] });
		expect(sanitizeNav(s.nav).hidden).toEqual([]);
		expect(s.start).toEqual({ kind: "page", path: "/streams" });
		expect(s.songs).toEqual({ density: "compact" });
		expect(sanitizeLayout(s).cards).toEqual({});
	});

	it('drops what it couldn\'t write back, and a "__proto__" key, so later changes still save, as stored', async () => {
		const deep = "[".repeat(6_000) + "]".repeat(6_000);
		useLayout.setState(useLayout.getInitialState(), true);
		localStorage.setItem(
			"ss.layout",
			`{"state":{"__proto__":{"start":{"kind":"page","path":"/library"},"nav":{"hidden":["/top"]}},` +
				`"sections":${deep},"cards":{"library":{"view":"list"},"junk":"${"x".repeat(30_000)}"},` +
				`"overview":[{"id":"recent","type":"recent","options":{"rows":10,"deep":${deep}}},` +
				`{"id":"top-tracks","type":"top-tracks","options":{"rows":10,"__proto__":{"range":"long_term"}}}],` +
				`"songs":{"density":"compact"},"future":{"part":[1,2,3]}},"version":1}`,
		);
		await useLayout.persist.rehydrate();
		const s = useLayout.getState();
		expect(s.sections).toBeUndefined();
		expect(s.cards).toBeUndefined();
		expect(s.overview.map((x) => x.options)).toEqual([{ rows: 10 }, { rows: 10 }]);
		// A newer version's part, and parts that fit, are kept as they were.
		expect(s).toMatchObject({ songs: { density: "compact" }, future: { part: [1, 2, 3] } });
		// A change saves, and nothing the "__proto__" held becomes part of the layout.
		setOverviewWidgets([...s.overview].reverse());
		const saved = JSON.parse(localStorage.getItem("ss.layout")!) as { state: Record<string, unknown> };
		expect(Object.keys(saved.state).sort()).toEqual(["future", "overview", "songs"]);
		expect(sanitizeStart(useLayout.getState().start)).toEqual(HOME);
		expect(sanitizeNav(useLayout.getState().nav).hidden).toEqual([]);
		expect(Object.getPrototypeOf(useLayout.getState())).toBe(Object.prototype);
	});

	it("takes a layout saved by another version (newer or older) rather than dropping it", async () => {
		localStorage.setItem(
			"ss.layout",
			JSON.stringify({ state: { overview: [], start: { kind: "page", path: "/recent" } }, version: 7 }),
		);
		await useLayout.persist.rehydrate();
		expect(useLayout.getState().overview).toEqual([]);
		expect(useLayout.getState().start).toEqual({ kind: "page", path: "/recent" });
	});

	it("follows a part another tab put back to its default, rather than keeping and saving its own", async () => {
		const saved = (state: unknown) => localStorage.setItem("ss.layout", JSON.stringify({ state, version: 1 }));
		saved({ overview: DEFAULT_OVERVIEW, sections: { artist: { order: [], hidden: ["albums"] } } });
		await useLayout.persist.rehydrate();
		// Cancel in the other tab: the sections it began with were none.
		saved({ overview: DEFAULT_OVERVIEW });
		await useLayout.persist.rehydrate();
		expect(useLayout.getState().sections).toBeUndefined();
	});

	it("saves each change as it's made, checked", () => {
		setOverviewWidgets([
			...DEFAULT_OVERVIEW.slice(1),
			{ id: "bad id", type: "recent", width: "full", options: {} } as WidgetInstance,
		]);
		setStart({ kind: "page", path: "/insights" });
		setNavPrefs({ hidden: ["/streams", "/settings"] });
		setSongListOptions({ density: "compact" });
		setCardOptions("library", { view: "list" });
		setReleasesPrefs({ days: 7 });
		setSections("insights", { order: ["records"], hidden: ["podcasts"] });
		setWidgetOptions("top-tracks", { rows: 10, range: "long_term", playlistId: "abc" });
		const saved = sanitizeLayout((JSON.parse(localStorage.getItem("ss.layout")!) as { state: unknown }).state);
		expect(saved.overview.map((x) => x.id)).toEqual(DEFAULT_OVERVIEW.slice(1).map((x) => x.id));
		expect(saved.overview.find((x) => x.id === "top-tracks")?.options).toEqual({ rows: 10, range: "long_term" });
		expect(saved.start).toEqual({ kind: "page", path: "/insights" });
		expect(saved.nav.hidden).toEqual(["/streams"]);
		expect(saved.songs.density).toBe("compact");
		expect(saved.cards).toEqual({ library: { view: "list", size: "large" } });
		expect(saved.releases.days).toBe(7);
		expect(saved.sections).toEqual({ insights: { order: ["records"], hidden: ["podcasts"] } });
		setSections("insights", null);
		expect(useLayout.getState().sections).toEqual({});
	});
});
