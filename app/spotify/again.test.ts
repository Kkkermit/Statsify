import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { answeredAgain, onAnsweredAgain } from "./again";

beforeEach(() => {
	vi.useFakeTimers();
});

afterEach(() => {
	vi.useRealTimers();
});

it("loads what failed again at once, then at most once a minute however often Spotify comes and goes", async () => {
	const load = vi.fn();
	onAnsweredAgain(load);
	answeredAgain();
	expect(load).toHaveBeenCalledTimes(1);
	for (let s = 0; s < 59; s++) {
		answeredAgain();
		await vi.advanceTimersByTimeAsync(1_000);
	}
	expect(load).toHaveBeenCalledTimes(1);
	await vi.advanceTimersByTimeAsync(1_000);
	expect(load).toHaveBeenCalledTimes(2);
	await vi.advanceTimersByTimeAsync(600_000);
	expect(load).toHaveBeenCalledTimes(2);
});

it("also when the browser says it's back online, until it's stopped", () => {
	const load = vi.fn();
	const stop = onAnsweredAgain(load);
	window.dispatchEvent(new Event("online"));
	expect(load).toHaveBeenCalledTimes(1);
	stop();
	window.dispatchEvent(new Event("online"));
	expect(load).toHaveBeenCalledTimes(1);
});
