import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "../components/testUtils";
import { clearLibraryCache, closeLibraryCacheForTests, saveList } from "../library/cache";
import { useShelfStore } from "../library/shelf";
import { currentSession, enterDemo, signOut, useAuth } from "../spotify/auth";
import { getMyPlaylists, getPlaylistItems } from "../spotify/endpoints";
import Playlist from "./Playlist";

beforeEach(() => enterDemo());
afterEach(() => signOut());

describe("Playlist", () => {
	it("starts each playlist afresh: a search in one doesn't filter the next", { timeout: 15_000 }, async () => {
		const [first, second] = await getMyPlaylists();
		const user = userEvent.setup();
		renderWithProviders(
			<>
				<Playlist />
				<Link to={`/playlist/${second.id}`}>Next playlist</Link>
			</>,
			{ route: `/playlist/${first.id}`, path: "/playlist/:id" },
		);
		expect(await screen.findByRole("heading", { level: 1, name: first.name })).toBeInTheDocument();
		await user.type(screen.getByRole("searchbox", { name: "Search this playlist" }), "zzzz");
		await user.click(screen.getByRole("button", { name: "Playlist stats" }));

		await user.click(screen.getByRole("link", { name: "Next playlist" }));
		expect(await screen.findByRole("heading", { level: 1, name: second.name })).toBeInTheDocument();
		expect(screen.getByRole("searchbox", { name: "Search this playlist" })).toHaveValue("");
		expect(screen.getByRole("button", { name: "Playlist stats" })).toHaveAttribute("aria-expanded", "false");
	});

	it("leaves a pin its newer name while a rate limit has only the kept copy to show", async () => {
		const [playlist] = await getMyPlaylists();
		const items = (await getPlaylistItems(playlist.id)).slice(0, 2);
		useAuth.setState({
			status: "signed-in",
			tokens: { accessToken: "a", refreshToken: "r", expiresAt: Date.now() + 3_600_000, scope: "", account: "me" },
			error: null,
			session: currentSession(),
		});
		vi.stubGlobal("fetch", async () => new Response("", { status: 429, headers: { "Retry-After": "3600" } }));
		// The limit is known by now, so the page's own requests are refused before the copy has been read.
		await expect(getMyPlaylists()).rejects.toMatchObject({ status: 429 });
		await saveList("me", "playlist:p1", { version: "s1", total: 2, items, playlist: { ...playlist, id: "p1", name: "Old name", trackCount: 2 } });
		useShelfStore.getState().togglePin("user:me", { kind: "playlist", id: "p1" }, { name: "New name", image: undefined });
		try {
			renderWithProviders(<Playlist />, { route: "/playlist/p1", path: "/playlist/:id" });
			expect(await screen.findByRole("heading", { level: 1, name: "Old name" })).toBeInTheDocument();
			expect(await screen.findByText(/may be out of date/)).toBeInTheDocument();
			expect(useShelfStore.getState().byAccount["user:me"].labels.p1.name).toBe("New name");
		} finally {
			useShelfStore.setState({ byAccount: {} });
			await clearLibraryCache();
			await closeLibraryCacheForTests();
			vi.unstubAllGlobals();
		}
	});
});
