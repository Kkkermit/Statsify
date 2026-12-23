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
});
afterEach(() => {
	usePlayer.getState().resetAll();
	signOut();
});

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
		act(() => usePlayer.setState({ state: { ...playing, item: { ...playing.item!, uri: "spotify:track:next", id: "next" } } }));
		expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't load the queue");
		await new Promise((resolve) => setTimeout(resolve, 2_500));
		expect(vi.mocked(getQueue).mock.calls.length - asked).toBe(1);
	});
});
