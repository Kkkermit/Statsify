import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatDuration } from "../../lib/format";
import { usePlayer } from "../../player/store";
import { enterDemo, signOut } from "../../spotify/auth";
import { getMyPlaylists, getPlaylistItems } from "../../spotify/endpoints";
import type { Track } from "../../spotify/types";
import { renderWithProviders } from "../testUtils";
import { ScrollContext } from "./scrollContext";
import { TrackList } from "./TrackList";
import type { Density } from "./TrackRow";

beforeEach(() => enterDemo());
afterEach(() => signOut());

async function demoTracks(min = 1): Promise<Track[]> {
	const playlists = await getMyPlaylists();
	const big = playlists.reduce((a, b) => ((a.trackCount ?? 0) > (b.trackCount ?? 0) ? a : b));
	const tracks = (await getPlaylistItems(big.id)).map((i) => i.track);
	expect(tracks.length).toBeGreaterThanOrEqual(min);
	return tracks;
}

describe("a song row's columns", () => {
	it("shows the album, an extra column (date added) and the length, each only when asked", async () => {
		const [track] = await demoTracks();
		const length = formatDuration(track.durationMs);
		const row = (props: { showAlbum: boolean; showDuration: boolean; added: boolean }) => {
			const view = renderWithProviders(
				<TrackList
					label="Songs"
					tracks={[track]}
					onPlay={() => undefined}
					showAlbum={props.showAlbum}
					showDuration={props.showDuration}
					extra={props.added ? () => "12 Mar 2024" : undefined}
				/>,
			);
			const cells = within(screen.getAllByRole("row")[0]).getAllByRole("cell");
			const texts = cells.map((c) => c.textContent);
			view.unmount();
			return texts;
		};
		const all = row({ showAlbum: true, showDuration: true, added: true });
		expect(all).toContain(track.album.name);
		expect(all).toContain("12 Mar 2024");
		expect(all.at(-1)).toContain(length);

		const none = row({ showAlbum: false, showDuration: false, added: false });
		expect(none).not.toContain(track.album.name);
		expect(none).not.toContain("12 Mar 2024");
		expect(none.at(-1)).not.toContain(length);
		// The number, the song and the ⋯ menu.
		expect(none).toHaveLength(3);
	});
});

describe("a local file, which Spotify only plays from its own list", () => {
	it("doesn't play on a double-click or from its menu, and has no preview", async () => {
		const [track] = await demoTracks();
		const onPlay = vi.fn();
		const view = renderWithProviders(<TrackList label="Songs" tracks={[{ ...track, isLocal: true }]} onPlay={onPlay} />);
		fireEvent.doubleClick(screen.getAllByRole("row")[0]);
		expect(onPlay).not.toHaveBeenCalled();
		fireEvent.click(screen.getByRole("button", { name: /^More options/ }));
		expect(await screen.findByRole("menuitem", { name: "Play 30-second preview" })).toBeDisabled();
		expect(screen.getByRole("menuitem", { name: "Play" })).toBeDisabled();
		view.unmount();
		renderWithProviders(<TrackList label="Songs" tracks={[track]} onPlay={onPlay} />);
		fireEvent.doubleClick(screen.getAllByRole("row")[0]);
		expect(onPlay).toHaveBeenCalledTimes(1);
	});
});

describe("Play in a song's menu", () => {
	const openMenu = () => fireEvent.click(screen.getByRole("button", { name: /^More options/ }));

	it("comes first and plays the song in its list, in Up next even a local file, which is skipped to", async () => {
		const [track] = await demoTracks();
		for (const [song, tapToPlay] of [[track, false], [track, true], [{ ...track, isLocal: true }, true]] as const) {
			const onPlay = vi.fn();
			const view = renderWithProviders(<TrackList label="Songs" tracks={[song]} tapToPlay={tapToPlay} onPlay={onPlay} />);
			openMenu();
			const [first] = await screen.findAllByRole("menuitem");
			expect(first).toHaveTextContent(/^Play$/);
			fireEvent.click(first);
			expect(onPlay.mock.calls).toEqual([[song]]);
			view.unmount();
		}
	});

	it("pauses and resumes the song that plays, as its row's button does", async () => {
		const [track] = await demoTracks();
		const [onPlay, togglePlay] = [vi.fn(), vi.fn(async () => {})];
		const was = usePlayer.getState().togglePlay;
		const state = { device: null, progressMs: 0, shuffle: false, repeat: "off", item: track, context: null, fetchedAt: Date.now() } as const;
		usePlayer.setState({ togglePlay, state: { ...state, isPlaying: true } });
		renderWithProviders(<TrackList label="Songs" tracks={[track]} onPlay={onPlay} />);
		openMenu();
		fireEvent.click(await screen.findByRole("menuitem", { name: "Pause" }));
		act(() => usePlayer.setState({ state: { ...state, isPlaying: false } }));
		openMenu();
		fireEvent.click(await screen.findByRole("menuitem", { name: "Play" }));
		expect(togglePlay).toHaveBeenCalledTimes(2);
		expect(onPlay).not.toHaveBeenCalled();
		usePlayer.getState().resetAll();
		usePlayer.setState({ togglePlay: was });
	});
});

it("numbers a list's songs only where their order means something", async () => {
	const tracks = (await demoTracks(2)).slice(0, 2);
	const first = () => screen.getAllByRole("row").map((row) => within(row).getAllByRole("cell")[0].textContent);
	const { unmount } = renderWithProviders(<TrackList label="Songs" tracks={tracks} onPlay={() => undefined} />);
	expect(first()).toEqual(["1", "2"]);
	unmount();
	renderWithProviders(<TrackList label="Songs" tracks={tracks} onPlay={() => undefined} ranked={false} />);
	expect(first()).toEqual(["", ""]);
	expect(screen.getByRole("button", { name: `Play ${tracks[0].name}` })).toBeInTheDocument();
});

/** A list in the main scroll pane, whose density the page can change. */
function Pane({ tracks }: { tracks: Track[] }) {
	const ref = useRef<HTMLElement>(null);
	const [density, setDensity] = useState<Density>("compact");
	return (
		<ScrollContext.Provider value={ref}>
			<button type="button" onClick={() => setDensity("comfortable")}>
				Comfortable
			</button>
			<main ref={ref}>
				<TrackList label="Songs" tracks={tracks} onPlay={() => undefined} density={density} />
			</main>
		</ScrollContext.Provider>
	);
}

describe("row heights", () => {
	it("places a long list's rows 48 px apart when compact and 64 px when comfortable, as the rows are drawn", async () => {
		const tracks = await demoTracks(81);
		renderWithProviders(<Pane tracks={tracks} />);
		// jsdom doesn't lay out the pane: give it a window's height before the virtualiser measures it.
		Object.defineProperty(screen.getByRole("main"), "clientHeight", { value: 768 });
		const list = screen.getByRole("table", { name: "Songs" });
		const body = await waitFor(() => {
			const el = list.querySelector<HTMLElement>("[role=rowgroup] > div[style]");
			expect(el).not.toBeNull();
			return el!;
		});
		expect(body.style.height).toBe(`${tracks.length * 48}px`);
		const first = screen.getAllByRole("row")[0];
		expect(first.parentElement!.style.height).toBe("48px");
		expect(first).toHaveClass("h-12");

		fireEvent.click(screen.getByRole("button", { name: "Comfortable" }));
		await waitFor(() => expect(body.style.height).toBe(`${tracks.length * 64}px`));
		const again = screen.getAllByRole("row")[0];
		expect(again.parentElement!.style.height).toBe("64px");
		expect(again).toHaveClass("h-16");
	});
});
