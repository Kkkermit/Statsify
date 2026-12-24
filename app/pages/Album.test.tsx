import { screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "../components/testUtils";
import { enterDemo, signOut } from "../spotify/auth";
import * as endpoints from "../spotify/endpoints";
import type { Album as AlbumData } from "../spotify/types";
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
