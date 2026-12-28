import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useToasts } from "../../lib/notify";
import { defaultOverview, setOverviewWidgets, useLayout, type WidgetInstance } from "../../settings/layout";
import { sanitizeSections, setSections } from "../../settings/pageOptions";
import { endCustomise } from "./customiseStore";
import { begin, leave, moveAmong, offerUndo, returnWidget } from "./editing";

const titles = () => useToasts.getState().toasts.map((t) => t.title);
const ids = (widgets: readonly WidgetInstance[] | null) => widgets?.map((w) => w.id);
const W = (type: WidgetInstance["type"], options = {}, id: string = type): WidgetInstance => ({
	id,
	type,
	width: "half",
	options,
});

beforeEach(() => {
	useLayout.setState({ overview: defaultOverview(), sections: undefined });
	useToasts.setState({ toasts: [] });
});
afterEach(() => endCustomise());

describe("leaving customise mode", () => {
	it("takes the offers of Undo away on Cancel: they'd bring back what was cancelled", () => {
		begin("overview", "/");
		offerUndo("Removed Key stats", () => undefined);
		leave(true);
		expect(titles()).toEqual([]);
	});

	it("keeps them after Done, and through a later Cancel, which leaves those changes alone", () => {
		begin("overview", "/");
		setOverviewWidgets(defaultOverview().slice(1));
		offerUndo("Removed Now playing", () => undefined);
		leave(false);
		begin("overview", "/");
		leave(true);
		expect(titles()).toEqual(["Removed Now playing"]);
		expect(useLayout.getState().overview).toHaveLength(5);
	});

	it("puts back only its own page's sections: another page's, laid out in another tab, stay", () => {
		setSections("artist", { order: ["albums", "ranking"], hidden: [] });
		begin("insights", "/insights");
		setSections("insights", { order: [], hidden: ["records"] });
		setSections("artist", { order: ["albums", "ranking"], hidden: ["in-top"] });
		leave(true);
		expect(sanitizeSections(useLayout.getState().sections)).toEqual({
			artist: { order: ["albums", "ranking"], hidden: ["in-top"] },
		});
	});
});

describe("Undo of a removed widget", () => {
	const page = [W("now-playing"), W("recent"), W("pinned")];

	it("puts it back at its place, or last on a page that has got shorter", () => {
		expect(ids(returnWidget(page, W("top-tracks"), 1))).toEqual(["now-playing", "top-tracks", "recent", "pinned"]);
		expect(ids(returnWidget(page, W("top-tracks"), 9))).toEqual(["now-playing", "recent", "pinned", "top-tracks"]);
	});

	it("never pushes another off a full page", () => {
		const full = Array.from({ length: 16 }, (_, i) => W("top-tracks", {}, `top-tracks-${i}`));
		expect(returnWidget(full, W("key-stats"), 0)).toBeNull();
	});

	it("brings it back beside another of its type added since under its id, and moves back one that's the same", () => {
		const yearly = W("top-tracks", { range: "long_term" });
		const back = returnWidget([...page, W("top-tracks")], yearly, 0);
		expect(ids(back)).toEqual(["top-tracks-2", "now-playing", "recent", "pinned", "top-tracks"]);
		expect(back?.[0].options).toEqual({ range: "long_term" });
		expect(ids(returnWidget([...page, W("top-tracks")], W("top-tracks"), 0))).toEqual([
			"top-tracks",
			"now-playing",
			"recent",
			"pinned",
		]);
	});

	it("replaces one of a type the page holds once", () => {
		expect(returnWidget([W("pinned"), W("recent")], W("recent", { rows: 10 }), 0)).toEqual([
			W("recent", { rows: 10 }),
			W("pinned"),
		]);
	});
});

describe("moveAmong", () => {
	it("moves a key among those shown, leaving the others where they are", () => {
		const full = ["a", "hidden", "b", "c", "away"];
		expect(moveAmong(full, ["a", "b", "c"], "a", 2)).toEqual(["hidden", "b", "c", "a", "away"]);
		expect(moveAmong(full, ["a", "b", "c"], "c", 0)).toEqual(["c", "a", "hidden", "b", "away"]);
		expect(moveAmong(full, ["a", "b", "c"], "b", 1)).toEqual(full);
	});
});
