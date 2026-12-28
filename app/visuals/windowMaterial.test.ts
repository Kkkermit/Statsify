import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	createMaterialController,
	materialFor,
	FOCUS_SETTLE_MS,
	SETTLE_MS,
	type MaterialSettings,
	type MaterialWindow,
	type MaterialWindowEvents,
} from "./windowMaterial";

describe("materialFor", () => {
	it("is the chosen material while see-through without performance mode", () => {
		for (const material of ["none", "acrylic", "mica"] as const)
			for (const transparency of [false, true])
				for (const performance of [false, true])
					expect(materialFor({ material, transparency, performance })).toBe(transparency && !performance ? material : "none");
	});
});

/** A desktop window driven by the test: its state, its events, and every material request. */
function fakeWindow(initial: { minimized?: boolean } = {}) {
	const calls: string[] = [];
	const state = { minimized: false, ...initial };
	let handlers: MaterialWindowEvents | null = null;
	let failNext = 0;
	let inFlight = 0;
	let maxInFlight = 0;
	let requestMs = 0;
	const win: MaterialWindow = {
		async setMaterial(effect, reassert) {
			inFlight++;
			maxInFlight = Math.max(maxInFlight, inFlight);
			try {
				if (requestMs) await new Promise((r) => setTimeout(r, requestMs));
				if (failNext > 0) {
					failNext--;
					throw new Error("refused");
				}
				calls.push(reassert ? `reassert ${effect}` : effect);
			} finally {
				inFlight--;
			}
		},
		readState: async () => ({ ...state }),
		async listen(h) {
			handlers = h;
			return () => {
				handlers = null;
			};
		},
	};
	return {
		win,
		calls,
		state,
		listening: () => handlers !== null,
		focus: (on: boolean) => handlers?.focus(on),
		changed: (kind: "move" | "resize" | "scale") => handlers?.changed(kind),
		failNext: (n: number) => (failNext = n),
		slowRequests: (ms: number) => (requestMs = ms),
		maxInFlight: () => maxInFlight,
	};
}

const ACRYLIC: MaterialSettings = { material: "acrylic", transparency: true, performance: false };

async function started(settings: MaterialSettings = ACRYLIC, initial: { minimized?: boolean } = {}) {
	const fake = fakeWindow(initial);
	const controller = createMaterialController(fake.win);
	controller.update(settings);
	controller.start();
	await vi.advanceTimersByTimeAsync(0);
	return { ...fake, controller };
}

/** `count` events of `kind`, one per animation frame, like a drag or an edge being pulled. */
async function burst(fake: ReturnType<typeof fakeWindow>, kind: "move" | "resize" | "scale", count = 30) {
	for (let i = 0; i < count; i++) {
		fake.changed(kind);
		await vi.advanceTimersByTimeAsync(16);
	}
}

describe("window material controller", () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it("applies the material once at start, after reading the state the window starts in", async () => {
		const w = await started();
		expect(w.calls).toEqual(["acrylic"]);
		expect(w.listening()).toBe(true);
		await vi.advanceTimersByTimeAsync(5_000);
		expect(w.calls).toEqual(["acrylic"]);
	});

	it("sends nothing when focus leaves (the shell keeps the material drawn) and re-asserts once it's back", async () => {
		const w = await started();
		w.focus(false);
		await vi.advanceTimersByTimeAsync(5_000);
		expect(w.calls).toEqual(["acrylic"]);
		w.focus(true);
		await vi.advanceTimersByTimeAsync(FOCUS_SETTLE_MS - 1);
		expect(w.calls).toEqual(["acrylic"]);
		await vi.advanceTimersByTimeAsync(1);
		expect(w.calls).toEqual(["acrylic", "reassert acrylic"]);
	});

	it("rapid focus toggling ends in one re-assert, never another material", async () => {
		const w = await started();
		for (let i = 0; i < 20; i++) {
			w.focus(i % 2 === 1);
			await vi.advanceTimersByTimeAsync(30);
		}
		expect(w.calls).toEqual(["acrylic"]);
		await vi.advanceTimersByTimeAsync(FOCUS_SETTLE_MS);
		expect(w.calls).toEqual(["acrylic", "reassert acrylic"]);
	});

	it("maximising: nothing while the window resizes, one re-assert once it settles", async () => {
		const w = await started();
		await burst(w, "resize", 12);
		expect(w.calls).toEqual(["acrylic"]);
		await vi.advanceTimersByTimeAsync(SETTLE_MS);
		expect(w.calls).toEqual(["acrylic", "reassert acrylic"]);
	});

	it("F11 in and out while another monitor has focus keeps the material, re-asserting after each", async () => {
		const w = await started();
		w.focus(false);
		await burst(w, "resize", 5);
		await vi.advanceTimersByTimeAsync(SETTLE_MS);
		expect(w.calls).toEqual(["acrylic", "reassert acrylic"]);
		await burst(w, "resize", 5);
		await vi.advanceTimersByTimeAsync(SETTLE_MS);
		// Never cleared and set again, which would flash.
		expect(w.calls).toEqual(["acrylic", "reassert acrylic", "reassert acrylic"]);
	});

	it("a drag sends nothing until it stops, then one re-assert", async () => {
		const w = await started();
		await burst(w, "move", 60);
		expect(w.calls).toEqual(["acrylic"]);
		await vi.advanceTimersByTimeAsync(SETTLE_MS - 20);
		expect(w.calls).toEqual(["acrylic"]);
		await vi.advanceTimersByTimeAsync(20);
		expect(w.calls).toEqual(["acrylic", "reassert acrylic"]);
	});

	it("a material chosen while the window is being resized is applied once it settles, alone", async () => {
		const w = await started();
		w.changed("resize");
		w.controller.update({ ...ACRYLIC, material: "mica" });
		await burst(w, "resize", 10);
		expect(w.calls).toEqual(["acrylic"]);
		await vi.advanceTimersByTimeAsync(SETTLE_MS);
		expect(w.calls).toEqual(["acrylic", "mica"]);
	});

	it("moving to a monitor with another scale re-asserts once", async () => {
		const w = await started();
		await burst(w, "move", 20);
		w.changed("scale");
		await burst(w, "resize", 3);
		await burst(w, "move", 5);
		await vi.advanceTimersByTimeAsync(SETTLE_MS);
		expect(w.calls).toEqual(["acrylic", "reassert acrylic"]);
	});

	it("minimised: nothing is sent; restoring re-asserts once", async () => {
		const w = await started();
		w.state.minimized = true;
		w.changed("resize");
		w.focus(false);
		await vi.advanceTimersByTimeAsync(SETTLE_MS + 1_000);
		expect(w.calls).toEqual(["acrylic"]);
		w.state.minimized = false;
		w.changed("resize");
		w.focus(true);
		await vi.advanceTimersByTimeAsync(SETTLE_MS);
		expect(w.calls).toEqual(["acrylic", "reassert acrylic"]);
	});

	it("a window that starts minimised gets its material when it's restored", async () => {
		const w = await started(ACRYLIC, { minimized: true });
		expect(w.calls).toEqual([]);
		w.state.minimized = false;
		w.changed("resize");
		await vi.advanceTimersByTimeAsync(SETTLE_MS);
		expect(w.calls).toEqual(["acrylic"]);
	});

	it("performance mode and turning see-through off remove the material; nothing to re-assert then", async () => {
		const w = await started();
		w.controller.update({ ...ACRYLIC, performance: true });
		await vi.advanceTimersByTimeAsync(0);
		expect(w.calls).toEqual(["acrylic", "none"]);
		w.focus(true);
		await burst(w, "move", 5);
		await vi.advanceTimersByTimeAsync(SETTLE_MS);
		expect(w.calls).toEqual(["acrylic", "none"]);
		w.controller.update(ACRYLIC);
		await vi.advanceTimersByTimeAsync(0);
		w.controller.update({ ...ACRYLIC, transparency: false });
		await vi.advanceTimersByTimeAsync(0);
		expect(w.calls).toEqual(["acrylic", "none", "acrylic", "none"]);
	});

	it("Clear is applied once and never re-asserted", async () => {
		const w = await started({ material: "none", transparency: true, performance: false });
		w.focus(true);
		await burst(w, "resize", 5);
		await vi.advanceTimersByTimeAsync(SETTLE_MS);
		expect(w.calls).toEqual(["none"]);
	});

	it("changes in the same tick are sent as one, and a change back to what's applied sends nothing", async () => {
		const w = await started();
		w.controller.update({ ...ACRYLIC, material: "mica" });
		w.controller.update(ACRYLIC);
		await vi.advanceTimersByTimeAsync(0);
		expect(w.calls).toEqual(["acrylic"]);
		w.controller.update({ ...ACRYLIC, material: "mica" });
		w.controller.update({ ...ACRYLIC, material: "none" });
		await vi.advanceTimersByTimeAsync(0);
		expect(w.calls).toEqual(["acrylic", "none"]);
	});

	it("a refused request is sent afresh at the next chance, not assumed applied", async () => {
		const fake = fakeWindow();
		fake.failNext(1);
		const controller = createMaterialController(fake.win);
		controller.update(ACRYLIC);
		controller.start();
		await vi.advanceTimersByTimeAsync(0);
		expect(fake.calls).toEqual([]);
		fake.focus(true);
		await vi.advanceTimersByTimeAsync(FOCUS_SETTLE_MS);
		expect(fake.calls).toEqual(["acrylic"]);
	});

	it("requests go one at a time, in order", async () => {
		const w = await started();
		w.slowRequests(100);
		w.controller.update({ ...ACRYLIC, material: "mica" });
		await vi.advanceTimersByTimeAsync(10);
		w.controller.update(ACRYLIC);
		await vi.advanceTimersByTimeAsync(10);
		w.controller.update({ ...ACRYLIC, material: "none" });
		await vi.advanceTimersByTimeAsync(1_000);
		expect(w.calls).toEqual(["acrylic", "mica", "acrylic", "none"]);
		expect(w.maxInFlight()).toBe(1);
	});

	it("events that arrive while the state is being read hold the change until they stop too", async () => {
		const fake = fakeWindow();
		let release: (() => void) | undefined;
		const read = fake.win.readState;
		fake.win.readState = () => new Promise((resolve) => (release = () => void read().then(resolve)));
		const controller = createMaterialController(fake.win);
		controller.update(ACRYLIC);
		controller.start();
		await vi.advanceTimersByTimeAsync(0);
		fake.changed("move");
		release?.();
		await vi.advanceTimersByTimeAsync(0);
		expect(fake.calls).toEqual([]);
		fake.win.readState = read;
		await vi.advanceTimersByTimeAsync(SETTLE_MS);
		expect(fake.calls).toEqual(["acrylic"]);
	});

	it("after dispose nothing more is sent and the listeners are removed", async () => {
		const w = await started();
		w.changed("resize");
		w.controller.dispose();
		expect(w.listening()).toBe(false);
		w.focus(true);
		w.controller.update({ ...ACRYLIC, material: "mica" });
		await vi.advanceTimersByTimeAsync(5_000);
		expect(w.calls).toEqual(["acrylic"]);
	});
});
