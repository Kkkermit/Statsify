import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { usePlayer } from "../../player/store";
import { SpotifyError } from "../../spotify/client";
import { renderWithProviders } from "../testUtils";
import { NowPlayingCard } from "./NowPlayingCard";

const { refresh } = usePlayer.getState();
beforeEach(() => usePlayer.setState({ state: null, loaded: true, error: null }));
afterEach(() => usePlayer.setState({ state: null, loaded: false, error: null, refresh }));

it("doesn't claim nothing is playing when Spotify couldn't be asked, and asks again on Try again", async () => {
	const again = vi.fn(async () => undefined);
	usePlayer.setState({ error: new SpotifyError("Failed to fetch", 0, "network"), refresh: again });
	renderWithProviders(<NowPlayingCard />);
	expect(screen.getByText("Couldn't check your player")).toBeInTheDocument();
	expect(screen.queryByText("Nothing playing right now")).not.toBeInTheDocument();
	expect(screen.getByText(/Can't reach Spotify/)).toBeInTheDocument();
	await userEvent.setup().click(screen.getByRole("button", { name: "Try again" }));
	expect(again).toHaveBeenCalledOnce();

	act(() => usePlayer.setState({ error: null }));
	expect(screen.getByText("Nothing playing right now")).toBeInTheDocument();
});
