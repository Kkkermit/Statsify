import { act, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useLayout } from "../../settings/layout";
import { enterDemo, signOut } from "../../spotify/auth";
import * as endpoints from "../../spotify/endpoints";
import { renderWithProviders, testWidget as widget } from "../testUtils";
import { PlaylistWidget } from "./PlaylistWidget";
import { widgetLabel } from "./widgetMenu";

describe("the Playlist widget", () => {
	beforeEach(() => enterDemo());
	afterEach(() => signOut());

	it("is called by the playlist's name on Spotify after a rename there, for its frame too", async () => {
		const [playlist] = await endpoints.getMyPlaylists();
		const chosen = widget("playlist", { playlistId: playlist.id, playlistName: "Its old name", rows: 10 });
		act(() => useLayout.setState({ overview: [chosen] }));
		renderWithProviders(<PlaylistWidget widget={chosen} options={chosen.options} day={0} />);
		expect(await screen.findByRole("heading", { name: playlist.name })).toBeInTheDocument();
		const [kept] = useLayout.getState().overview;
		expect(widgetLabel(kept)).toBe(playlist.name);
		expect(kept.options.rows).toBe(10);
	});
});
