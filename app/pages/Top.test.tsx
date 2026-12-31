import { screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderWithProviders } from "../components/testUtils";
import { enterDemo, signOut } from "../spotify/auth";
import * as api from "../spotify/endpoints";
import Top from "./Top";

beforeEach(() => {
	enterDemo();
	vi.spyOn(api, "getTopTracks").mockResolvedValue([]);
	vi.spyOn(api, "getTopArtists").mockResolvedValue([]);
});
afterEach(() => {
	signOut();
	vi.restoreAllMocks();
});

it.each(["tracks", "artists", "albums", "genres"])(
	"suggests a longer range for empty top %s only while there is one",
	async (kind) => {
		const open = (range: string) =>
			renderWithProviders(<Top />, { route: `/top/${kind}?range=${range}`, path: "/top/:kind" });
		const { unmount } = open("short_term");
		expect(await screen.findByText(/Try a longer range\./)).toBeInTheDocument();
		unmount();
		open("long_term");
		expect(await screen.findByText(/Play some music and check back\./)).toBeInTheDocument();
		expect(screen.queryByText(/longer/)).toBeNull();
	},
);
