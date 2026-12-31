import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePlayer } from "../../player/store";
import { enterDemo, signOut } from "../../spotify/auth";
import { queryClient } from "../../spotify/queries";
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
const { getAlbum, getPlaybackState, getQueue } = await import("../../spotify/endpoints");

beforeEach(() => {
	enterDemo();
	resetDemoPlayer();
	vi.mocked(getQueue).mockReset();
});
afterEach(() => {
	usePlayer.getState().resetAll();
	queryClient.clear();
	signOut();
	vi.useRealTimers();
	setVisibility("visible");
});

function setVisibility(state: "visible" | "hidden") {
	Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
	document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
}

describe("<UpNext />", () => {
	it("lists no queue that follows another song: each row's place would count skips from the wrong one", async () => {
		const playing = (await getPlaybackState()) as PlaybackState;
		// Spotify's queue still follows the song before.
		const other = { ...playing.item!, uri: "spotify:track:somethingelse", id: "somethingelse" };
		usePlayer.setState({ state: { ...playing, item: other } });
		renderWithProviders(<UpNext />);
		await new Promise((resolve) => setTimeout(resolve, 300));
		expect(screen.queryByRole("table", { name: "Up next" })).toBeNull();
		expect(screen.getByRole("status", { name: "Loading songs" })).toBeInTheDocument();

		act(() => usePlayer.setState({ state: playing }));
		expect(await screen.findByRole("table", { name: "Up next" })).toBeInTheDocument();
	});

	it("doesn't ask for the queue again and again for a song Spotify hasn't said it plays", async () => {
		const playing = (await getPlaybackState()) as PlaybackState;
		usePlayer.setState({ state: playing });
		renderWithProviders(<UpNext />, { client: queryClient });
		await screen.findByRole("table", { name: "Up next" });
		const { upcoming } = await vi.mocked(getQueue).mock.results[0].value;
		vi.useFakeTimers();
		vi.mocked(getQueue).mockClear();
		act(() => usePlayer.setState({ state: { ...playing, item: upcoming[0] }, starting: { by: "next", song: upcoming[0] } }));
		await act(() => vi.advanceTimersByTimeAsync(3_000));
		expect(getQueue).not.toHaveBeenCalled();
		act(() => usePlayer.setState({ starting: null }));
		await act(() => vi.advanceTimersByTimeAsync(2_000));
		expect(getQueue).toHaveBeenCalled();
	});

	it("stays on show as songs change, however far Spotify's queue lags: what follows the song is in it", async () => {
		const playing = (await getPlaybackState()) as PlaybackState;
		usePlayer.setState({ state: playing });
		renderWithProviders(<UpNext />, { client: queryClient });
		const list = await screen.findByRole("table", { name: "Up next" });
		const { upcoming } = await vi.mocked(getQueue).mock.results[0].value;
		vi.mocked(getQueue).mockReturnValue(new Promise(() => {}));
		act(() => usePlayer.setState({ state: { ...playing, item: upcoming[1] } }));
		expect(screen.getByRole("table", { name: "Up next" })).toBe(list);
		expect(screen.getAllByRole("row")[0]).toHaveTextContent(upcoming[2].name);
		expect(screen.getAllByRole("row")).toHaveLength(upcoming.length - 2);
	});

	it("keeps focus on its song when the list moves on, before Spotify has answered for the new one", async () => {
		const playing = (await getPlaybackState()) as PlaybackState;
		usePlayer.setState({ state: playing });
		renderWithProviders(<UpNext />);
		await screen.findByRole("table", { name: "Up next" });
		const { upcoming } = await vi.mocked(getQueue).mock.results[0].value;
		vi.mocked(getQueue).mockReturnValue(new Promise(() => {}));
		const name = `Play ${upcoming[3].name}`;
		act(() => screen.getByRole("button", { name }).focus());
		act(() => usePlayer.setState({ state: { ...playing, item: upcoming[0] } }));
		expect(document.activeElement).toHaveAccessibleName(name);
	});

	it("asks for the queue once for a press of Shuffle, and once for a new song", async () => {
		await usePlayer.getState().refresh();
		renderWithProviders(<UpNext />, { client: queryClient });
		await screen.findByRole("table", { name: "Up next" });
		const asks = () => vi.mocked(getQueue).mock.calls.length;
		const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 700)));
		let before = asks();
		await act(() => usePlayer.getState().toggleShuffle());
		await settle();
		expect(asks() - before).toBe(1);
		before = asks();
		await act(() => usePlayer.getState().next());
		await settle();
		expect(asks() - before).toBe(1);
	});

	it("ends where Spotify's answer goes round an album that was never opened here", async () => {
		const playing = (await getPlaybackState()) as PlaybackState;
		const { uri, id } = playing.item!.album;
		const { tracks } = await getAlbum(id);
		const last = tracks[tracks.length - 1];
		vi.mocked(getQueue).mockResolvedValue({
			currentUri: tracks[0].uri,
			upcoming: Array.from({ length: 20 }, (_, i) => tracks[(i + 1) % tracks.length]),
			full: true,
		});
		usePlayer.setState({ state: { ...playing, item: tracks[0], context: { type: "album", uri }, repeat: "off", shuffle: false } });
		renderWithProviders(<UpNext />);
		await waitFor(() => expect(screen.getAllByRole("row")).toHaveLength(tracks.length - 1));
		expect(screen.getAllByRole("row").at(-1)).toHaveTextContent(last.name);
	});

	it("says it can't show what's next, not that nothing is, when Spotify's first entry can't be read", async () => {
		usePlayer.setState({ state: (await getPlaybackState()) as PlaybackState });
		vi.mocked(getQueue).mockResolvedValue({ currentUri: null, upcoming: [], full: false, unread: true });
		renderWithProviders(<UpNext />);
		expect(await screen.findByText("Statsify can't show what Spotify plays next.")).toBeInTheDocument();
	});

	it("an open menu stays with its song when the list moves on", async () => {
		const playing = (await getPlaybackState()) as PlaybackState;
		usePlayer.setState({ state: playing });
		renderWithProviders(<UpNext />);
		await screen.findByRole("table", { name: "Up next" });
		const { upcoming } = await vi.mocked(getQueue).mock.results[0].value;
		const addToQueue = vi.fn(async () => {});
		usePlayer.setState({ addToQueue });
		fireEvent.click(screen.getByRole("button", { name: `More options for ${upcoming[3].name}` }));
		act(() => usePlayer.setState({ state: { ...playing, item: upcoming[0] } }));
		fireEvent.click(within(screen.getByRole("menu", { name: `More options for ${upcoming[3].name}` })).getByRole("menuitem", { name: "Add to queue" }));
		expect(addToQueue).toHaveBeenCalledWith(upcoming[3]);
	});

	it("Play in an open menu plays its song from where Spotify's new answer has it", async () => {
		usePlayer.setState({ state: (await getPlaybackState()) as PlaybackState });
		renderWithProviders(<UpNext />, { client: queryClient });
		const list = await screen.findByRole("table", { name: "Up next" });
		const queue = await vi.mocked(getQueue).mock.results[0].value;
		const playFromQueue = vi.fn(async () => {});
		usePlayer.setState({ playFromQueue });
		const [song, more] = [queue.upcoming[3], `More options for ${queue.upcoming[3].name}`];
		fireEvent.click(screen.getByRole("button", { name: more }));
		// Queued on a phone.
		vi.mocked(getQueue).mockResolvedValueOnce({ ...queue, upcoming: [structuredClone(queue.upcoming[8]), ...structuredClone(queue.upcoming)] });
		act(() => void queryClient.invalidateQueries());
		await waitFor(() => expect(list.querySelectorAll('[role="row"]')[4]).toHaveTextContent(song.name));
		fireEvent.click(within(screen.getByRole("menu", { name: more })).getByRole("menuitem", { name: "Play" }));
		expect(playFromQueue).toHaveBeenCalledWith(song, 4);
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

	it("keeps the list of the song playing, and focus in it, when a routine look at the queue fails", async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		usePlayer.setState({ state: { ...((await getPlaybackState()) as PlaybackState), isPlaying: true } });
		renderWithProviders(<UpNext />, { client: queryClient });
		const list = await screen.findByRole("table", { name: "Up next" });
		const button = within(list).getAllByRole("button", { name: /^Play / })[2];
		act(() => button.focus());
		const asked = vi.mocked(getQueue).mock.calls.length;
		vi.mocked(getQueue).mockRejectedValue(new SpotifyError("API rate limit exceeded", 429, "rate_limited", 3_600));
		await act(() => vi.advanceTimersByTimeAsync(31_000));
		expect(vi.mocked(getQueue).mock.calls.length).toBeGreaterThan(asked);
		expect(screen.getByRole("table", { name: "Up next" })).toBe(list);
		expect(button).toHaveFocus();
	});

	it("shows Spotify's list after a few answers for another song, and asks no more", async () => {
		const playing = (await getPlaybackState()) as PlaybackState;
		const other = { ...playing.item!, uri: "spotify:track:somethingelse", id: "somethingelse" };
		vi.useFakeTimers();
		usePlayer.setState({ state: { ...playing, item: other } });
		const before = vi.mocked(getQueue).mock.calls.length;
		renderWithProviders(<UpNext />);
		await act(() => vi.advanceTimersByTimeAsync(30_000));
		// Its list is what Spotify skips through, whatever it calls the song.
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
