import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { usePlayer } from "../../player/store";
import type { Device, PlaybackState, Track } from "../../spotify/types";
import { PlayerBar } from "./PlayerBar";

const artwork = vi.hoisted(() => ({ renders: 0 }));
vi.mock("../media/Artwork", () => ({
	Artwork: () => {
		artwork.renders += 1;
		return null;
	},
	Equalizer: () => null,
}));

const track = {
	id: "a",
	uri: "spotify:track:a",
	name: "Song A",
	durationMs: 200_000,
	kind: "track",
	artists: [{ id: "x", name: "Artist", uri: "spotify:artist:x" }],
	album: { id: "al", name: "Album", images: [] },
} as unknown as Track;
const device: Device = {
	id: "d",
	name: "Desk",
	type: "Computer",
	isActive: true,
	isRestricted: false,
	volumePercent: 50,
	supportsVolume: true,
};
const playing = (over: Partial<PlaybackState> = {}): PlaybackState => ({
	device,
	isPlaying: true,
	progressMs: 30_000,
	shuffle: false,
	repeat: "off",
	item: track,
	context: null,
	fetchedAt: Date.now(),
	...over,
});

function renderBar() {
	render(
		<QueryClientProvider client={new QueryClient()}>
			<MemoryRouter>
				<PlayerBar />
			</MemoryRouter>
		</QueryClientProvider>,
	);
}

afterEach(() => {
	usePlayer.setState({ state: null, loaded: false, error: null });
	vi.useRealTimers();
});

describe("PlayerBar", () => {
	it("leaves the song's details alone while the time moves on", () => {
		vi.useFakeTimers();
		usePlayer.setState({ state: playing() });
		renderBar();
		const first = artwork.renders;
		for (let i = 0; i < 11; i++) act(() => void vi.advanceTimersByTime(500));
		expect(artwork.renders).toBe(first);
		expect(screen.getByRole("slider", { name: "Seek" })).toHaveAttribute("aria-valuetext", "0:35 of 3:20");
	});

	it("leaves them alone for a poll that only moves the position on", () => {
		const first = playing();
		usePlayer.setState({ state: first });
		renderBar();
		const renders = artwork.renders;
		for (let i = 1; i <= 3; i++)
			act(() => usePlayer.setState({ state: { ...first, progressMs: 30_000 + i * 5_000, fetchedAt: Date.now() } }));
		expect(artwork.renders).toBe(renders);
	});

	it("doesn't say nothing is playing before Spotify has said, nor when it wouldn't tell", () => {
		usePlayer.setState({ state: null, loaded: false });
		renderBar();
		expect(screen.queryByText(/Nothing playing/)).not.toBeInTheDocument();
		expect(screen.getAllByText(/Checking your player/)).toHaveLength(2);
		act(() => usePlayer.setState({ loaded: true, error: new Error("Forbidden") }));
		expect(screen.queryByText(/Nothing playing/)).not.toBeInTheDocument();
		// Laid out twice: for phones and for wider windows.
		expect(screen.getAllByText(/Couldn't check your player/)).toHaveLength(2);
		act(() => usePlayer.setState({ error: null }));
		expect(screen.getAllByText(/Nothing playing/)).toHaveLength(2);
	});

	it("says an ad is playing, not nothing, and shows no time for it", () => {
		usePlayer.setState({ state: playing({ item: null, ad: true, progressMs: 12_000 }) });
		renderBar();
		expect(screen.getAllByText(/An ad is playing/)).toHaveLength(2);
		expect(screen.queryByText(/Nothing playing|Pick /)).not.toBeInTheDocument();
		expect(screen.getByRole("slider", { name: "Seek" })).toHaveAttribute("aria-valuetext", "0:00 of 0:00");
		act(() => usePlayer.setState({ state: playing({ item: null, ad: true, isPlaying: false }) }));
		expect(screen.getAllByText(/An ad is paused/)).toHaveLength(2);
		act(() => usePlayer.setState({ state: playing({ item: null }) }));
		expect(screen.getAllByText(/Playing something Spotify doesn't name/)).toHaveLength(2);
	});

	it("says why nothing can be controlled on a restricted device, and offers another", () => {
		usePlayer.setState({ state: playing({ device: { ...device, name: "Hotel TV", isRestricted: true } }) });
		renderBar();
		expect(screen.getByRole("status")).toHaveTextContent("Spotify doesn't let apps control Hotel TV.");
		expect(screen.getByRole("button", { name: "Choose a device" })).toBeEnabled();
		act(() => screen.getByRole("button", { name: "Dismiss" }).click());
		expect(screen.queryByText(/doesn't let apps control/)).toBeNull();
	});
});
