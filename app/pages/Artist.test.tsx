import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "../components/testUtils";
import { emptyDataset } from "../history/dataset";
import { DatasetBuilder } from "../history/datasetBuilder";
import { useHistory } from "../history/store";
import { clearLibraryCache } from "../library/cache";
import { setSections } from "../settings/pageOptions";
import { currentSession, enterDemo, signOut, useAuth } from "../spotify/auth";
import { SpotifyError } from "../spotify/client";
import { demoCatalog } from "../spotify/demo/data";
import * as api from "../spotify/endpoints";
import Artist from "./Artist";

const artist = demoCatalog().artists[0] as { id: string; name: string };
const open = () => renderWithProviders(<Artist />, { route: `/artist/${artist.id}`, path: "/artist/:id" });
const loaded = () => screen.findByRole("heading", { level: 1, name: artist.name });

beforeEach(() => enterDemo());
afterEach(async () => {
	useHistory.getState().reset();
	signOut();
	// As the app does when a sign-in ends.
	await clearLibraryCache();
	setSections("artist", null);
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe("your listening on an artist's page", () => {
	it("suggests an import only once the history has opened and is empty", async () => {
		useHistory.setState({ owner: "demo", status: "loading", dataset: null });
		const page = open();
		await loaded();
		expect(screen.getByRole("status", { name: "Loading your history with this artist" })).toBeInTheDocument();
		expect(screen.queryByRole("link", { name: "Import history" })).toBeNull();
		page.unmount();

		useHistory.setState({ status: "ready" });
		open();
		await loaded();
		expect(screen.getByRole("link", { name: "Import history" })).toBeInTheDocument();
	});

	it("says when the history couldn't be opened, rather than suggesting an import", async () => {
		useHistory.setState({ owner: "demo", status: "ready", dataset: null, storageError: "The database is locked." });
		open();
		await loaded();
		expect(screen.getByRole("alert")).toHaveTextContent("The database is locked.");
		expect(screen.queryByRole("link", { name: "Import history" })).toBeNull();
	});
});

describe("your most played songs on an artist's page", () => {
	it("have their covers looked up one by one when the artist's albums won't load", async () => {
		vi.spyOn(api, "getArtistAlbums").mockRejectedValue(new SpotifyError("Forbidden", 403, "forbidden"));
		const lookUp = vi.spyOn(api, "getTrack");
		const plays = new DatasetBuilder(emptyDataset("demo"));
		plays.add({ ts: Date.UTC(2024, 0, 10), ms: 200_000, track: "Harbour", artist: artist.name, album: "Tides", uri: `spotify:track:${"a".repeat(22)}`, flags: 0, platform: null, country: null });
		useHistory.setState({ owner: "demo", status: "ready", dataset: plays.finish() });
		open();
		await loaded();
		await waitFor(() => expect(lookUp).toHaveBeenCalled());
	});
});

describe("songs you've liked on an artist's page", () => {
	it("show the latest five, and all of them when asked", async () => {
		const { id, name } = demoCatalog().artists.find((x) => x.name === "The Distant Pines") as typeof artist;
		renderWithProviders(<Artist />, { route: `/artist/${id}`, path: "/artist/:id" });
		const table = await screen.findByRole("table", { name: `Songs you've liked by ${name}` });
		expect(within(table).getAllByRole("row")).toHaveLength(5);
		const more = screen.getByRole("button", { name: /^Show all \d+$/ });
		const count = Number(/\d+/.exec(more.textContent ?? "")?.[0]);
		await userEvent.setup().click(more);
		expect(within(table).getAllByRole("row")).toHaveLength(count);
		expect(screen.getByRole("button", { name: "Show fewer" })).toHaveAttribute("aria-expanded", "true");
	});
});

describe("songs from Spotify's search on an artist's page", () => {
	const song = (n: number) => ({
		id: `song${n}`,
		type: "track",
		name: `Song ${n}`,
		uri: `spotify:track:song${n}`,
		duration_ms: 200_000,
		artists: [{ id: "mara", name: "Mara Vale", uri: "spotify:artist:mara" }],
		album: { id: "lp", name: "LP", uri: "spotify:album:lp", images: [] },
	});

	/** Signed in, with `top` of the artist's songs in your top tracks. Returns the paths asked for. */
	function signedIn(top: number): string[] {
		const asked: string[] = [];
		useAuth.setState({ status: "signed-in", tokens: { accessToken: "a", refreshToken: "r", expiresAt: Date.now() + 3_600_000, scope: "", account: "me" }, error: null, session: currentSession() });
		useHistory.setState({ owner: "me", status: "ready", dataset: null, storageError: null });
		vi.stubGlobal(
			"fetch",
			vi.fn(async (input: RequestInfo | URL) => {
				const path = new URL(String(input)).pathname.replace("/v1", "");
				asked.push(path);
				const songs = (count: number) => Array.from({ length: count }, (_, i) => song(i));
				const body: Record<string, unknown> = {
					"/me": { id: "me", display_name: "Me" },
					"/artists/mara": { id: "mara", name: "Mara Vale", uri: "spotify:artist:mara", images: [] },
					"/me/top/tracks": { items: songs(top) },
					"/search": { tracks: { items: songs(10) } },
				};
				return new Response(JSON.stringify(body[path] ?? { items: [], total: 0, next: null }), { status: 200 });
			}),
		);
		return asked;
	}
	const openMara = async () => {
		renderWithProviders(<Artist />, { route: "/artist/mara", path: "/artist/:id" });
		await screen.findByRole("heading", { level: 1, name: "Mara Vale" });
		await screen.findByText("No albums found");
	};
	const sectionTitles = () => screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);

	it("come for an artist you have none by, in their place in a layout saved before they existed", async () => {
		const asked = signedIn(0);
		setSections("artist", { order: ["albums", "ranking", "history", "in-top"], hidden: [] });
		await openMara();
		const songs = await screen.findByRole("table", { name: "Songs by Mara Vale" });
		expect(within(songs).getAllByRole("row")).toHaveLength(10);
		expect(asked.filter((path) => path === "/search")).toHaveLength(1);
		expect(sectionTitles()).toEqual(["Albums and singles", "Songs"]);
		expect(screen.getByRole("region", { name: "Your ranking" })).toHaveTextContent("Not ranked. None of their songs are in your top 50");
	});

	it("aren't asked for with enough songs of theirs in your own music", async () => {
		const known = signedIn(5);
		await openMara();
		await waitFor(() => expect(sectionTitles()).toEqual(["In your top tracks", "Albums and singles"]));
		expect(known).not.toContain("/search");
	});

	it("aren't asked for when the section is hidden", async () => {
		const asked = signedIn(0);
		setSections("artist", { order: [], hidden: ["songs"] });
		await openMara();
		await waitFor(() => expect(screen.getByRole("region", { name: "Your ranking" })).toHaveTextContent("Not ranked."));
		await new Promise((resolve) => setTimeout(resolve, 50));
		expect(asked).not.toContain("/search");
	});
});
