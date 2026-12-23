import { act, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { usePlayer } from "../../player/store";
import { enterDemo, signOut } from "../../spotify/auth";
import { resetDemoPlayer } from "../../spotify/demo/api";
import { getPlaybackState } from "../../spotify/endpoints";
import type { PlaybackState } from "../../spotify/types";
import { renderWithProviders } from "../testUtils";
import { UpNext } from "./UpNext";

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
});
