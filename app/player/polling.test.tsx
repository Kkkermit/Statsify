import { act, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PlaybackState, Track } from "../spotify/types";
import { usePlaybackPolling } from "./polling";
import { usePlayer } from "./store";

const track = { id: "a", uri: "spotify:track:a", name: "A", durationMs: 200_000 } as unknown as Track;
const snapshot = (progressMs: number): PlaybackState => ({
	device: null,
	isPlaying: true,
	progressMs,
	shuffle: false,
	repeat: "off",
	item: track,
	context: null,
	fetchedAt: Date.now(),
});

const { poll, refresh } = usePlayer.getState();
afterEach(() => {
	usePlayer.setState({ state: null, poll, refresh });
	vi.useRealTimers();
});

describe("usePlaybackPolling", () => {
	it("doesn't re-render the app shell for each poll's new snapshot", () => {
		usePlayer.setState({ poll: vi.fn(async () => undefined), state: snapshot(0) });
		let renders = 0;
		function Shell() {
			renders += 1;
			usePlaybackPolling();
			return null;
		}
		render(<Shell />);
		const before = renders;
		for (let i = 1; i <= 5; i++) act(() => usePlayer.setState({ state: snapshot(i * 5_000) }));
		expect(renders).toBe(before);
	});

	it("looks now on the way into the tray and back, even with a routine look still out", () => {
		const polled = vi.fn(async () => undefined);
		const refreshed = vi.fn(async () => undefined);
		usePlayer.setState({ poll: polled, refresh: refreshed, state: snapshot(0) });
		render(<Shell />);
		expect(polled).toHaveBeenCalledTimes(1);
		for (const state of ["hidden", "visible"]) {
			Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
			act(() => void document.dispatchEvent(new Event("visibilitychange")));
		}
		expect(refreshed).toHaveBeenCalledTimes(2);
		expect(polled).toHaveBeenCalledTimes(1);

		function Shell() {
			usePlaybackPolling();
			return null;
		}
	});

	it("looks as soon as the connection is back, rather than when the slowed polls get to it", () => {
		const refreshed = vi.fn(async () => undefined);
		usePlayer.setState({ poll: vi.fn(async () => undefined), refresh: refreshed, state: snapshot(0) });
		const { unmount } = render(<Shell />);
		act(() => void window.dispatchEvent(new Event("online")));
		expect(refreshed).toHaveBeenCalledTimes(1);
		unmount();
		window.dispatchEvent(new Event("online"));
		expect(refreshed).toHaveBeenCalledTimes(1);

		function Shell() {
			usePlaybackPolling();
			return null;
		}
	});

	it("looks again right when the song should end", () => {
		vi.useFakeTimers();
		const refreshed = vi.fn(async () => undefined);
		usePlayer.setState({ poll: vi.fn(async () => undefined), refresh: refreshed, state: snapshot(190_000) });
		render(<Shell />);
		vi.advanceTimersByTime(10_500);
		expect(refreshed).not.toHaveBeenCalled();
		vi.advanceTimersByTime(200);
		expect(refreshed).toHaveBeenCalledTimes(1);

		function Shell() {
			usePlaybackPolling();
			return null;
		}
	});
});
