import { afterEach, describe, expect, it } from "vitest";
import { placeTip, tipKeys, tipRepeatsName } from "./tips";

const hosts: HTMLElement[] = [];

function el(html: string): HTMLElement {
	const host = document.createElement("div");
	host.innerHTML = html;
	document.body.append(host);
	hosts.push(host);
	return host.firstElementChild as HTMLElement;
}

afterEach(() => {
	for (const host of hosts.splice(0)) host.remove();
});

describe("tipKeys", () => {
	it("shows the first working combination as chips, in the app's key names", () => {
		const next = el(`<button aria-keyshortcuts="Shift+ArrowRight">Next</button>`);
		expect(tipKeys(next, true)).toEqual([["Shift", "→"]]);
		const search = el(`<input aria-keyshortcuts="/ Control+K">`);
		expect(tipKeys(search, true)).toEqual([["/"]]);
		expect(tipKeys(search, false)).toEqual([["Ctrl", "K"]]);
	});

	it("shows sequences from data-tip-keys, none while single keys are off, and none when empty", () => {
		const link = el(`<a data-tip-keys="G O" aria-keyshortcuts="Alt+ArrowUp">Overview</a>`);
		expect(tipKeys(link, true)).toEqual([["G"], ["O"]]);
		expect(tipKeys(link, false)).toEqual([]);
		expect(tipKeys(el(`<a data-tip-keys="" aria-keyshortcuts="Alt+ArrowUp">Pin</a>`), true)).toEqual([]);
		expect(tipKeys(el(`<a data-tip-keys="Control+K">Search</a>`), false)).toEqual([["Ctrl", "K"]]);
	});
});

describe("tipRepeatsName", () => {
	it("a tip that repeats the name (or is part of it) adds nothing", () => {
		expect(tipRepeatsName(el(`<button aria-label="Pause Song A">x</button>`), "Pause")).toBe(true);
		expect(tipRepeatsName(el(`<a href="/">  <span>Overview</span></a>`), "overview")).toBe(true);
		expect(tipRepeatsName(el(`<button aria-label="Repeat one track"></button>`), "Repeat")).toBe(true);
	});

	it("a tip that says more than the name describes the element", () => {
		expect(tipRepeatsName(el(`<button aria-label="Show lyrics later"></button>`), "Lyrics running ahead? Show them later")).toBe(false);
		expect(tipRepeatsName(el(`<button aria-label="Full screen" aria-pressed="true"></button>`), "Exit full screen")).toBe(false);
		expect(tipRepeatsName(el(`<span>E</span>`), "Explicit")).toBe(false);
	});
});

describe("placeTip", () => {
	const view = { width: 1000, height: 800 };
	const size = { width: 120, height: 30 };
	const at = (left: number, top: number, w = 40, h = 40) => ({ left, top, right: left + w, bottom: top + h, width: w, height: h });

	it("goes above, centred, with the arrow at the element's centre", () => {
		expect(placeTip(at(480, 400), size, view)).toEqual({ side: "top", left: 440, top: 362, arrow: 60 });
	});

	it("flips below when there's no room above, and shifts inside the window at its edges", () => {
		const p = placeTip(at(2, 4), size, view);
		expect(p.side).toBe("bottom");
		expect(p.left).toBe(8);
		// Still pointing at the element, not at the tip's middle.
		expect(p.arrow).toBe(14);
		expect(placeTip(at(990, 400, 10), size, view).left).toBe(872);
	});

	it("goes beside when asked, and to the other side when that one doesn't fit", () => {
		expect(placeTip(at(10, 400), size, view, "right")).toMatchObject({ side: "right", left: 58 });
		expect(placeTip(at(950, 400), size, view, "right")).toMatchObject({ side: "left", left: 822 });
	});

	it("keeps a tip taller than the room on either side inside the window", () => {
		const tall = { width: 200, height: 500 };
		const p = placeTip(at(100, 300, 40, 200), tall, { width: 300, height: 600 });
		expect(p.top).toBeGreaterThanOrEqual(8);
		expect(p.top + tall.height).toBeLessThanOrEqual(600 - 8);
	});
});
