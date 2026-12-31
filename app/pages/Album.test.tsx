import { QueryClient } from "@tanstack/react-query";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "../components/testUtils";
import { enterDemo, signOut } from "../spotify/auth";
import * as endpoints from "../spotify/endpoints";
import { SpotifyError } from "../spotify/spotifyError";
import type { Album as AlbumData, Track } from "../spotify/types";
import Album from "./Album";
import Library from "./Library";

const album: AlbumData = {
	id: "a1",
	name: "Untitled",
	uri: "spotify:album:a1",
	images: [],
	artists: [],
	releaseYear: 2020,
	releaseDate: "2020-03-01",
	albumType: "album",
	label: null,
	tracks: [],
};

beforeEach(() => enterDemo());
afterEach(() => {
	signOut();
	vi.restoreAllMocks();
});

it("says a kept album may be out of date when Spotify can't be asked, and tries again", async () => {
	const song = {
		id: "s1",
		uri: "spotify:track:s1",
		kind: "track",
		name: "Kept song",
		durationMs: 200_000,
		artists: [],
		album: { ...album, tracks: undefined },
	} as unknown as Track;
	const getAlbum = vi.spyOn(endpoints, "getAlbum").mockRejectedValue(new SpotifyError("Failed to fetch", 0, "network"));
	const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	client.setQueryData(["demo", "album", "a1"], { ...album, tracks: [song] }, { updatedAt: 1 });
	renderWithProviders(<Album />, { route: "/album/a1", path: "/album/:id", client });
	expect(await screen.findByText(/may be out of date/)).toBeInTheDocument();
	expect(screen.getAllByText("Kept song").length).toBeGreaterThan(0);

	getAlbum.mockResolvedValue({ ...album, tracks: [{ ...song, name: "New song" }] });
	await userEvent.click(screen.getByRole("button", { name: "Try again" }));
	expect((await screen.findAllByText("New song")).length).toBeGreaterThan(0);
	expect(screen.queryByText(/may be out of date/)).toBeNull();
});

describe("an album Spotify names no artist for", () => {
	it("starts its facts with the release date, not a dot", async () => {
		vi.spyOn(endpoints, "getAlbum").mockResolvedValue(album);
		renderWithProviders(<Album />, { route: "/album/a1", path: "/album/:id" });
		const heading = await screen.findByRole("heading", { level: 1, name: "Untitled" });
		expect(heading.nextElementSibling?.textContent).toMatch(/^[^·\s]*Mar/);
	});

	it("shows only its year in the Library", async () => {
		vi.spyOn(endpoints, "getSavedAlbums").mockResolvedValue([{ album, addedAt: "2026-01-01T00:00:00Z" }]);
		renderWithProviders(<Library />, { route: "/library?tab=albums" });
		expect(await screen.findByText("2020")).toBeInTheDocument();
	});
});
