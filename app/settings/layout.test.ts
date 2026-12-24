import { beforeEach, describe, expect, it } from "vitest";
import { MOBILE_TABS, NAV } from "../components/layout/nav";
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
	defaultNav,
	mergeOrder,
	sanitizeNav,
	DEFAULT_CARDS,
	DEFAULT_RELEASES,
	DEFAULT_SONGS,
	sanitizeLayout,
	setCardOptions,
	setNavPrefs,
	setReleasesPrefs,
	setSections,
	setSongListOptions,
	sanitizeSections,
} from "./pageOptions";
import { HOME, sanitizeStart, setStart } from "./start";

const NAV_PATHS = NAV.map((n) => n.to);
const w = (id: string, type: string, extra: Record<string, unknown> = {}) => ({
	id,
	type,
	width: "full",
	options: {},
	...extra,
});

describe("an empty or missing layout", () => {
	it("is the layout Statsify always had: today's Overview, sidebar, tabs and start page", () => {
		const layout = sanitizeLayout(undefined);
		expect(layout.overview).toEqual(DEFAULT_OVERVIEW);
		expect(layout.overview.map((x) => [x.type, x.width])).toEqual([
			["now-playing", "full"],
			["key-stats", "full"],
			["top-tracks", "half"],
			["recent", "half"],
			["top-artists", "full"],
			["listening-clock", "full"],
		]);
		// A default widget's id is its type.
		expect(layout.overview.every((x) => x.id === x.type)).toBe(true);
		expect(layout.nav).toEqual({ order: NAV_PATHS, hidden: [], tabs: MOBILE_TABS });
		expect(layout.start).toEqual(HOME);
		expect(layout.songs).toEqual(DEFAULT_SONGS);
		expect(layout.cards).toEqual({});
		expect(layout.sections).toEqual({});
		expect(layout.releases).toEqual(DEFAULT_RELEASES);
	});

	it("survives anything in storage", () => {
		for (const raw of [
			null,
			0,
			"x",
			[],
			true,
			{ overview: "x", nav: 3, start: [], songs: "loud", cards: [1], sections: null, releases: 7 },
		]) {
			const layout = sanitizeLayout(raw);
			expect(layout.overview).toEqual(DEFAULT_OVERVIEW);
			expect(layout.nav).toEqual(defaultNav());
			expect(layout.start).toEqual(HOME);
			expect(layout.songs).toEqual(DEFAULT_SONGS);
		}
	});

	it("doesn't share the defaults: changing one copy leaves the next alone", () => {
		const a = sanitizeLayout(undefined);
		a.overview[0].width = "half";
		a.nav.order.reverse();
		expect(sanitizeLayout(undefined).overview[0].width).toBe("full");
		expect(sanitizeLayout(undefined).nav.order).toEqual(NAV_PATHS);
	});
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
		// As the store loads: nothing else is kept, so nothing else is written back.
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

describe("sections", () => {
	it("are kept per page as ids of the right shape; the page decides which it knows", () => {
		expect(
			sanitizeSections({
				insights: { order: ["records", "habits", "Bad", "records", 4, "x".repeat(25)], hidden: ["podcasts"] },
				"now-playing": { order: "lyrics" },
				nowhere: { order: ["a"] },
				artist: [],
			}),
		).toEqual({
			insights: { order: ["records", "habits"], hidden: ["podcasts"] },
			"now-playing": { order: [], hidden: [] },
		});
	});

	it("a saved order meets sections added later: they take their default place", () => {
		// Insights gains "discovery" (after "habits") in a later version.
		expect(mergeOrder(["habits", "charts", "records"], ["charts", "records", "habits", "discovery"])).toEqual([
			"habits",
			"discovery",
			"charts",
			"records",
		]);
		// A new first section goes first; ids no longer known are dropped; repeats count once.
		expect(mergeOrder(["b", "gone", "a", "b"], ["new", "a", "b"])).toEqual(["new", "b", "a"]);
		expect(mergeOrder([], ["a", "b"])).toEqual(["a", "b"]);
	});
});

describe("the sidebar and the phone tabs", () => {
	it("keep every page, each in its saved place, and put pages added since where they go by default", () => {
		const order = ["/settings", "/streams", "/", "/nowhere", "/streams"];
		const nav = sanitizeNav({ order, hidden: [], tabs: MOBILE_TABS });
		expect(nav.order.filter((p: string) => order.includes(p))).toEqual(["/settings", "/streams", "/"]);
		expect([...nav.order].sort()).toEqual([...NAV_PATHS].sort());
		// Each page missing from the saved order follows the one before it by default.
		expect(nav.order.indexOf("/recent")).toBe(nav.order.indexOf("/streams") + 1);
		expect(nav.order.indexOf("/top")).toBe(nav.order.indexOf("/") + 1);
	});

	it("never hide Settings", () => {
		expect(sanitizeNav({ hidden: ["/settings", "/streams", "/nowhere", "/streams"] }).hidden).toEqual(["/streams"]);
	});

	it("have exactly four different tabs, or the default four", () => {
		expect(sanitizeNav({ tabs: ["/", "/streams", "/library", "/settings"] }).tabs).toEqual([
			"/",
			"/streams",
			"/library",
			"/settings",
		]);
		for (const tabs of [
			["/", "/streams", "/library"],
			["/", "/", "/library", "/settings"],
			["/", "/streams", "/library", "/nowhere"],
			["/", "/streams", "/library", "/settings", "/top"],
			"/",
		])
			expect(sanitizeNav({ tabs }).tabs).toEqual(MOBILE_TABS);
	});
});

describe("the start page", () => {
	it("is a page from the allowed list", () => {
		for (const path of [
			"/",
			"/top/tracks",
			"/streams",
			"/recent",
			"/insights",
			"/library",
			"/search",
			"/now-playing",
			"/releases",
		])
			expect(sanitizeStart({ kind: "page", path })).toEqual({ kind: "page", path });
		for (const path of ["/settings", "/top", "https://evil.example", "/library?folder=x", ""])
			expect(sanitizeStart({ kind: "page", path })).toEqual(HOME);
	});

	it("or a playlist, album, artist or folder of one account, with a well-formed id", () => {
		const item = { kind: "playlist", id: "37i9dQZF1DXcBWIGoYBM5M", name: "Road trip", account: "user:alice" };
		expect(sanitizeStart(item)).toEqual(item);
		expect(sanitizeStart({ ...item, kind: "folder", id: "abc123", extra: 1 })).toEqual({
			...item,
			kind: "folder",
			id: "abc123",
		});
		for (const bad of [
			{ ...item, kind: "track" },
			{ ...item, id: "a/b" },
			{ ...item, id: "x".repeat(65) },
			{ ...item, name: "" },
			{ ...item, name: "x".repeat(301) },
			{ ...item, account: "" },
			{ ...item, account: "x".repeat(81) },
			{ ...item, account: 5 },
		])
			expect(sanitizeStart(bad)).toEqual(HOME);
	});
});

describe("song lists, card pages and New releases", () => {
	it("keep only known values", () => {
		const layout = sanitizeLayout({
			songs: { density: "compact", album: false, added: "no", duration: 0 },
			cards: {
				library: { view: "list", size: "huge" },
				top: { size: "small" },
				releases: "grid",
				playlist: { view: "list" },
			},
			releases: { days: 14, kinds: "singles", background: false },
		});
		expect(layout.songs).toEqual({ density: "compact", album: false, added: true, duration: true });
		expect(layout.cards).toEqual({ library: { view: "list", size: "large" }, top: { view: "grid", size: "small" } });
		expect(layout.releases).toEqual({ days: 14, kinds: "singles", background: false });
		expect(sanitizeLayout({ releases: { days: 31, kinds: "eps" } }).releases).toEqual(DEFAULT_RELEASES);
		expect(DEFAULT_CARDS).toEqual({ view: "grid", size: "large" });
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
		// Kept as stored ("x"), and read as nothing saved.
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
