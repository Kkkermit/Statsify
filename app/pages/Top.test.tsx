import { screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderWithProviders } from "../components/testUtils";
import { enterDemo, signOut } from "../spotify/auth";
import * as api from "../spotify/endpoints";
import type { TimeRange } from "../spotify/types";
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

it("says what the top tracks' arrows compare with, under the title and at each arrow", async () => {
	vi.mocked(api.getTopTracks).mockRestore();
	const list = await api.getTopTracks("short_term");
	const [first, second, third, fourth] = list;
	const by: Record<TimeRange, typeof list> = {
		short_term: [first, second, third, fourth],
		medium_term: [second, first, third],
		long_term: [],
	};
	vi.spyOn(api, "getTopTracks").mockImplementation(async (range) => by[range]);
	renderWithProviders(<Top />, { route: "/top/tracks?range=short_term", path: "/top/:kind" });
	expect(await screen.findByText("Ranked by Spotify from your listening · last 4 weeks. Arrows compare with the last 6 months.")).toBeInTheDocument();
	await screen.findByText("NEW");
	const tips = (await screen.findAllByRole("row")).map(
		(row) => row.querySelector('[data-tip*="over the last 6 months"]')?.getAttribute("data-tip"),
	);
	expect(tips).toEqual([
		"1 place higher than over the last 6 months",
		"1 place lower than over the last 6 months",
		"The same place as over the last 6 months",
		"Not in your top tracks over the last 6 months",
	]);
	expect(within(screen.getAllByRole("row")[0]).getByText("place up")).toBeInTheDocument();
});

it("names the periods by the words they show", async () => {
	renderWithProviders(<Top />, { route: "/top/tracks?range=long_term", path: "/top/:kind" });
	expect(await screen.findByRole("radio", { name: "Last year" })).toHaveTextContent(/^Year$/);
	expect(screen.getByRole("radio", { name: "Last 6 months" })).toHaveTextContent(/^6 months$/);
});
