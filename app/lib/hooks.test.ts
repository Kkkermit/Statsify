import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useDailyNow } from "./hooks";

afterEach(() => {
	vi.useRealTimers();
});

describe("useDailyNow", () => {
	it("stays put through the day and moves on once the date changes", () => {
		vi.useFakeTimers({ toFake: ["setTimeout", "setInterval", "Date"] });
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
});
