import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useNow } from "./hooks";

function setVisibility(state: "visible" | "hidden") {
	Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
	document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
	vi.useRealTimers();
	setVisibility("visible");
});

it("ticks only while the page is visible, and catches up when it comes back", async () => {
	let renders = 0;
	let shown = 0;
	function Clock() {
		renders++;
		shown = useNow(500);
		return null;
	}
	/** Half-second steps: updates inside one act() come out as one render. */
	const wait = async (ms: number) => {
		for (let t = 0; t < ms; t += 500) await act(() => vi.advanceTimersByTimeAsync(500));
	};
	render(<Clock />);
	await wait(2_000);
	expect(renders).toBeGreaterThanOrEqual(4);

	act(() => setVisibility("hidden"));
	const hiddenAt = renders;
	await wait(60_000);
	// Hidden or in the tray, nobody sees it move.
	expect(renders).toBe(hiddenAt);

	act(() => setVisibility("visible"));
	await act(() => vi.advanceTimersByTimeAsync(0));
	expect(shown).toBe(Date.now());
	await wait(2_000);
	expect(renders).toBeGreaterThanOrEqual(hiddenAt + 4);
});
