import { act, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePlayer } from "../../player/store";
import { enterDemo, signOut } from "../../spotify/auth";
import { SpotifyError } from "../../spotify/client";
import { resetDemoPlayer } from "../../spotify/demo/api";
import type * as Endpoints from "../../spotify/endpoints";
import type { PlaybackState } from "../../spotify/types";
import { renderWithProviders } from "../testUtils";
import { UpNext } from "./UpNext";

vi.mock("../../spotify/endpoints", async (original) => {
	const endpoints = await original<typeof Endpoints>();
	return { ...endpoints, getQueue: vi.fn(endpoints.getQueue) };
});
const { getPlaybackState, getQueue } = await import("../../spotify/endpoints");

beforeEach(() => {
	enterDemo();
	resetDemoPlayer();
	// A test's own answers (a failing queue) stay with that test.
	vi.mocked(getQueue).mockReset();
});
afterEach(() => {
	usePlayer.getState().resetAll();
	signOut();
	vi.useRealTimers();
	setVisibility("visible");
});

function setVisibility(state: "visible" | "hidden") {
	Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
	document.dispatchEvent(new Event("visibilitychange"));
}

describe("<UpNext />", () => {
	it("lists no queue that follows another song: each row's place would count skips from the wrong one", async () => {
		const playing = (await getPlaybackState()) as PlaybackState;
		// The player has moved on to another song; Spotify's queue still follows the one before.
		const other = { ...playing.item!, uri: "spotify:track:somethingelse", id: "somethingelse" };
		usePlayer.setState({ state: { ...playing, item: other } });
		renderWithProviders(<UpNext />);
		await new Promise((resolve) => setTimeout(resolve, 300));
		expect(screen.queryByRole("table", { name: "Up next" })).toBeNull();
		expect(screen.getByRole("status", { name: "Loading songs" })).toBeInTheDocument();

		act(() => usePlayer.setState({ state: playing }));
		expect(await screen.findByRole("table", { name: "Up next" })).toBeInTheDocument();
	});

	it("asks for a queue that failed again when the song changes, not every second", async () => {
		const playing = (await getPlaybackState()) as PlaybackState;
		usePlayer.setState({ state: playing });
		renderWithProviders(<UpNext />);
		expect(await screen.findByRole("table", { name: "Up next" })).toBeInTheDocument();
		vi.mocked(getQueue).mockRejectedValue(new SpotifyError("Service unavailable", 503, "server"));
		const asked = vi.mocked(getQueue).mock.calls.length;
		act(() =>
			usePlayer.setState({ state: { ...playing, item: { ...playing.item!, uri: "spotify:track:next", id: "next" } } }),
		);
		expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load the queue");
		await new Promise((resolve) => setTimeout(resolve, 2_500));
		expect(vi.mocked(getQueue).mock.calls.length - asked).toBe(1);
	});

	it("shows Spotify's list after a few answers for another song, and asks no more", async () => {
		const playing = (await getPlaybackState()) as PlaybackState;
		const other = { ...playing.item!, uri: "spotify:track:somethingelse", id: "somethingelse" };
		vi.useFakeTimers();
		usePlayer.setState({ state: { ...playing, item: other } });
		const before = vi.mocked(getQueue).mock.calls.length;
		renderWithProviders(<UpNext />);
		await act(() => vi.advanceTimersByTimeAsync(30_000));
		// Not a moment behind any more: Spotify names the song another way, or the player shown is
		// behind Spotify's. Its list is what Spotify skips through.
		expect(screen.getByRole("table", { name: "Up next" })).toBeInTheDocument();
		const asked = vi.mocked(getQueue).mock.calls.length;
		expect(asked - before).toBeLessThanOrEqual(6);
		await act(() => vi.advanceTimersByTimeAsync(30_000));
		expect(getQueue).toHaveBeenCalledTimes(asked);
	});

	it("asks nothing while the window is hidden, and asks again when it shows", async () => {
		const playing = (await getPlaybackState()) as PlaybackState;
		const other = { ...playing.item!, uri: "spotify:track:somethingelse", id: "somethingelse" };
		vi.useFakeTimers();
		usePlayer.setState({ state: { ...playing, item: other } });
		renderWithProviders(<UpNext />);
		await act(() => vi.advanceTimersByTimeAsync(100));
		act(() => setVisibility("hidden"));
		const before = vi.mocked(getQueue).mock.calls.length;
		// Hidden, the song changes and Spotify's queue is out of step: nothing is asked.
		act(() => usePlayer.setState({ state: playing }));
		await act(() => vi.advanceTimersByTimeAsync(10 * 60_000));
		expect(getQueue).toHaveBeenCalledTimes(before);
		act(() => setVisibility("visible"));
		await act(() => vi.advanceTimersByTimeAsync(100));
		expect(vi.mocked(getQueue).mock.calls.length).toBeGreaterThan(before);
	});

	it("takes a queue that names the song this one was relinked from as its own", async () => {
		const playing = (await getPlaybackState()) as PlaybackState;
		const relinked = {
			...playing.item!,
			uri: "spotify:track:relinked",
			id: "relinked",
			linkedFromUri: playing.item!.uri,
		};
		usePlayer.setState({ state: { ...playing, item: relinked } });
		const before = vi.mocked(getQueue).mock.calls.length;
		renderWithProviders(<UpNext />);
		expect(await screen.findByRole("table", { name: "Up next" })).toBeInTheDocument();
		await new Promise((resolve) => setTimeout(resolve, 1_200));
		expect(vi.mocked(getQueue).mock.calls.length - before).toBe(1);
	});
});
