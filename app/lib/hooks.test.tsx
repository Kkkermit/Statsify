import { act, fireEvent, render, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useDailyNow, useNow, useScrollKeys } from "./hooks";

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

it("useDailyNow stays put through the day and moves on once the date changes", () => {
	const start = new Date(2026, 11, 23, 23, 50).getTime();
	vi.setSystemTime(start);
	const { result } = renderHook(() => useDailyNow());
	expect(result.current).toBe(start);

	act(() => vi.advanceTimersByTime(5 * 60_000));
	expect(result.current).toBe(start);

	act(() => vi.advanceTimersByTime(10 * 60_000));
	expect(new Date(result.current).getDate()).toBe(24);
	const nextDay = result.current;

	act(() => vi.advanceTimersByTime(60 * 60_000));
	expect(result.current).toBe(nextDay);
});

it("useDailyNow moves on when the device changes time zone, as every day then starts at another time", () => {
	vi.stubEnv("TZ", "Europe/London");
	vi.setSystemTime(Date.UTC(2026, 6, 1, 12));
	const { result } = renderHook(() => useDailyNow());
	const first = result.current;
	vi.stubEnv("TZ", "America/New_York");
	act(() => vi.advanceTimersByTime(60_000));
	vi.unstubAllEnvs();
	expect(result.current).toBe(first + 60_000);
});

it("the keys that scroll go to the page with nothing focused, unless a modal sheet covers it", () => {
	const { rerender } = render(
		<main id="main" tabIndex={-1}>
			<div role="dialog" aria-modal="true" />
		</main>,
	);
	renderHook(() => useScrollKeys());
	fireEvent.keyDown(document.body, { key: "PageDown" });
	expect(document.body).toHaveFocus();
	rerender(<main id="main" tabIndex={-1} />);
	fireEvent.keyDown(document.body, { key: "PageDown" });
	expect(document.getElementById("main")).toHaveFocus();
});
