import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { usePlayer } from "../../player/store";
import { SpotifyError } from "../../spotify/client";
import type { Track } from "../../spotify/types";
import { renderWithProviders } from "../testUtils";
import { NowPlayingCard } from "./NowPlayingCard";

const { refresh } = usePlayer.getState();
beforeEach(() => usePlayer.setState({ state: null, loaded: true, error: null }));
afterEach(() => usePlayer.setState({ state: null, loaded: false, error: null, refresh }));

it("says an ad is playing, and doesn't offer to play over it", () => {
	const top = [{ uri: "spotify:track:a" }] as Track[];
	usePlayer.setState({ state: { device: null, isPlaying: true, progressMs: 0, shuffle: false, repeat: "off", item: null, ad: true, context: null, fetchedAt: Date.now() } });
	renderWithProviders(<NowPlayingCard fallbackTracks={top} />);
	expect(screen.getByText("An ad is playing")).toBeInTheDocument();
	expect(screen.queryByRole("button", { name: "Play your top tracks" })).not.toBeInTheDocument();
	act(() => usePlayer.setState({ state: null }));
	expect(screen.getByRole("button", { name: "Play your top tracks" })).toBeInTheDocument();
});

it("doesn't claim nothing is playing when Spotify couldn't be asked, and asks again on Try again", async () => {
	const again = vi.fn(async () => undefined);
	usePlayer.setState({ error: new SpotifyError("Failed to fetch", 0, "network"), refresh: again });
	renderWithProviders(<NowPlayingCard />);
	expect(screen.getByText("Couldn't check your player")).toBeInTheDocument();
	expect(screen.queryByText("Nothing playing right now")).not.toBeInTheDocument();
	expect(screen.getByText(/You're offline\. Can't reach Spotify/)).toBeInTheDocument();
	await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
	expect(again).toHaveBeenCalledOnce();

	act(() => usePlayer.setState({ error: null }));
	expect(screen.getByText("Nothing playing right now")).toBeInTheDocument();
});
