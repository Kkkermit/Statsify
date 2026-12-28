import { describe, expect, it } from "vitest";
import { MOBILE_TABS, NAV } from "../components/layout/nav";
import { DEFAULT_OVERVIEW } from "./layout";
import {
	DEFAULT_CARDS,
	DEFAULT_RELEASES,
	DEFAULT_SONGS,
	defaultNav,
	mergeOrder,
	sanitizeLayout,
	sanitizeNav,
	sanitizeSections,
} from "./pageOptions";
import { HOME } from "./start";

const NAV_PATHS = NAV.map((n) => n.to);

describe("an empty or missing layout", () => {
	it("is the default Overview, sidebar, tabs and start page", () => {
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
