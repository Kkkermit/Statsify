import { fireEvent, screen, waitFor } from "@testing-library/react";
import { useRef, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { enterDemo, signOut } from "../../spotify/auth";
import { getMyPlaylists, getPlaylistItems } from "../../spotify/endpoints";
import type { Track } from "../../spotify/types";
import { renderWithProviders } from "../testUtils";
import { ScrollContext } from "./scroll";
import { TrackList } from "./TrackList";

beforeEach(() => enterDemo());
afterEach(() => {
	vi.unstubAllGlobals();
	signOut();
});

/** Like the app: the scroll pane is there before any page with a list opens in it. */
function Pane({ tracks }: { tracks: Track[] }) {
	const ref = useRef<HTMLElement>(null);
	const [open, setOpen] = useState(false);
	return (
		<ScrollContext.Provider value={ref}>
			<button type="button" onClick={() => setOpen(true)}>
				Open page
			</button>
			<main ref={ref}>
				<div data-testid="page">{open ? <TrackList label="Tracks" tracks={tracks} onPlay={() => undefined} /> : null}</div>
			</main>
		</ScrollContext.Provider>
	);
}

describe("<TrackList />", () => {
	it("virtualises long lists and re-measures where they start when the page above them changes", async () => {
		const observed: Element[] = [];
		vi.stubGlobal(
			"ResizeObserver",
			class {
				observe(el: Element) {
					observed.push(el);
				}
				unobserve() {}
				disconnect() {}
			},
		);
		const playlists = await getMyPlaylists();
		const big = playlists.reduce((a, b) => ((a.trackCount ?? 0) > (b.trackCount ?? 0) ? a : b));
		const tracks = (await getPlaylistItems(big.id)).map((i) => i.track);
		expect(tracks.length).toBeGreaterThan(80);

		renderWithProviders(<Pane tracks={tracks} />);
		fireEvent.click(screen.getByRole("button", { name: "Open page" }));
		expect(screen.getByRole("table", { name: "Tracks" })).toHaveAttribute("aria-rowcount", String(tracks.length));
		// The virtualiser's code arrives with the first long list.
		await waitFor(() => expect(observed).toContain(screen.getByTestId("page")));
	});

	it("plays a row on a tap or double-click, but not for one in its open menu, which is drawn elsewhere", async () => {
		const playlists = await getMyPlaylists();
		const tracks = (await getPlaylistItems(playlists[0].id)).map((i) => i.track).slice(0, 3);
		for (const tapToPlay of [true, false]) {
			const onPlay = vi.fn();
			const { unmount } = renderWithProviders(<TrackList label="Songs" tracks={tracks} onPlay={onPlay} tapToPlay={tapToPlay} />);
			fireEvent.click(screen.getByRole("button", { name: `More options for ${tracks[1].name}` }));
			// The menu's edge, around its items: in the page, the row's handlers still hear it.
			fireEvent.click(screen.getByRole("menu"));
			fireEvent.doubleClick(screen.getByRole("menu"));
			expect(onPlay).not.toHaveBeenCalled();
			const title = screen.getAllByRole("row")[1].querySelector("[role='cell']:nth-child(2)")!;
			if (tapToPlay) fireEvent.click(title);
			else fireEvent.doubleClick(title);
			expect(onPlay).toHaveBeenCalledExactlyOnceWith(tracks[1]);
			unmount();
		}
	});
});
