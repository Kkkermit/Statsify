import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { accountDataFiles } from "../../../e2e/fake-export";
import { partFile } from "../../accountData/files";
import { PartsReader } from "../../accountData/reader";
import type { AccountData, Parts, SavedSong } from "../../accountData/types";
import { emptyDataset, type Dataset, type SourceKind } from "../../history/dataset";
import { DatasetBuilder } from "../../history/datasetBuilder";
import { useAuth } from "../../spotify/auth";
import type * as Endpoints from "../../spotify/endpoints";
import type { Track } from "../../spotify/types";
import { renderWithProviders } from "../testUtils";
import { ExportInsights } from "./ExportInsights";

vi.mock("../../spotify/endpoints", async (original) => ({
	...(await original<typeof Endpoints>()),
	getTrack: vi.fn(async () => null),
	getMyPlaylists: vi.fn(async () => []),
}));

const NOW = new Date(2026, 5, 15, 12).getTime();
const link = (n: number) => `spotify:track:${String(n).padStart(22, "0")}`;
const song = (n: number): SavedSong => ({ name: `Song ${n}`, artist: "Mara Vale", album: null, uri: link(n) });

function history(kind: SourceKind, plays: [song: number, ts: number][]): Dataset {
	const b = new DatasetBuilder(emptyDataset("me"));
	for (const [n, ts] of plays)
		b.add({
			ts,
			ms: 200_000,
			track: `Song ${n}`,
			artist: "Mara Vale",
			album: "Tides",
			uri: link(n),
			flags: 0,
			platform: null,
			country: null,
		});
	return { ...b.finish(), sources: [{ kind, label: "test", plays: plays.length, importedAt: NOW }] };
}

function show(parts: Partial<Parts>, ds: Dataset | null = null) {
	const importedAt = Object.fromEntries(Object.keys(parts).map((id) => [id, NOW]));
	const data: AccountData = { version: 1, owner: "me", parts, importedAt };
	return renderWithProviders(<ExportInsights data={data} ds={ds} />);
}

const sections = () => screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
const library = (count: number): Parts["library"] => ({
	songs: Array.from({ length: count }, (_, n) => song(n)),
	albums: [],
	artists: [],
	shows: [],
	episodes: [],
	hiddenSongs: [],
	hiddenArtists: [],
});
const wrapped = (year: number, ms: number): Parts["recaps"]["wrapped"][number] => ({
	year,
	ms,
	topSongs: [],
	topArtists: [],
	topGenres: ["indie"],
	songs: null,
	artists: null,
	genres: null,
	topDay: null,
});

beforeEach(() => {
	vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
	useAuth.setState({
		status: "signed-in",
		tokens: { accessToken: "a", refreshToken: "r", expiresAt: NOW + 3_600_000, scope: "" },
	});
});
afterEach(() => {
	vi.useRealTimers();
	useAuth.setState({ status: "signed-out", tokens: null });
});

describe("the Spotify data tab", () => {
	it("shows only the sections whose part was kept", async () => {
		show({ interests: { interests: ["Cooking", "New headphones"] } });
		expect(await screen.findByText("New headphones")).toBeInTheDocument();
		expect(sections()).toEqual(["Ad interests"]);
		expect(screen.queryByRole("region", { name: "Your account" })).toBeNull();
	});

	it("shows what an export's own files held, in a section each", async () => {
		const reader = new PartsReader();
		for (const [name, json] of Object.entries(accountDataFiles())) {
			const part = partFile(name);
			if (part) reader.read(part, name, json, 0);
		}
		show(reader.finish(), history("extended", [[1, NOW - 86_400_000]]));
		expect(await screen.findByRole("heading", { name: "Wrapped 2024" })).toBeInTheDocument();
		expect(sections()).toEqual([
			"Wrapped 2024",
			"Sound Capsule",
			"Saved but not played",
			"Your playlists",
			"Your searches",
			"How Spotify sees you",
			"Also in your export",
			"Ad interests",
		]);
		const wrapped = screen.getByRole("region", { name: "Wrapped 2024" });
		// Links alone in the file, named by the library that came with it.
		expect(within(wrapped).getByRole("list", { name: /^Top songs/ })).toHaveTextContent("Paper Lantern 0");
		expect(screen.getByRole("list", { name: "Ad interests" })).toHaveTextContent(/Coffee Drinkers UK.*Concert goers/);
		expect(screen.getByRole("region", { name: "Most searched" })).toHaveTextContent("paper lan");
		expect(document.body).not.toHaveTextContent(/NaN|Invalid|1970|null|undefined|never-to-be-seen/);
	});

	it("leaves out what a part holds nothing of, however it came", async () => {
		const nothing = {
			ms: null,
			topSongs: [],
			topArtists: [],
			topGenres: [],
			songs: null,
			artists: null,
			genres: null,
			topDay: null,
		};
		show({
			library: { ...library(0), shows: [{ name: "Harbour Stories", by: null, uri: null }] },
			playlists: {
				songs: [],
				lists: [{ name: "New Playlist", changedAt: null, followers: null, songs: [], others: 0 }],
			},
			searches: { searches: [{ at: NOW, query: "a", opened: [] }] },
			profile: { joinedAt: null, followers: null, following: null, blocked: 2 },
			recaps: {
				wrapped: [{ year: 2025, ...nothing }],
				months: [{ month: "2026-04", streams: null, ...nothing, ms: 3_600_000 }],
			},
			taste: { notes: [{ text: "Warm guitars.", at: null }], audiences: [] },
			interests: { interests: [] },
			requests: { requests: [] },
			podcasts: { ratings: [], comments: [] },
		});
		expect(await screen.findByText("Warm guitars.")).toBeInTheDocument();
		expect(sections()).toEqual(["Sound Capsule", "Your searches", "How Spotify sees you"]);
		expect(screen.queryByText("Top of the month")).toBeNull();
		expect(screen.queryByText("Most searched")).toBeNull();
		expect(screen.getByRole("region", { name: "Your account" })).toHaveTextContent(/^Saved podcasts1Playlists1/);
		expect(document.body).not.toHaveTextContent(/NaN|Invalid|1970|null|undefined/);
	});

	it("asks for the listening history before it calls a saved song never played", async () => {
		show({ library: library(2) });
		expect(await screen.findByRole("link", { name: /Import/ })).toHaveAttribute("href", "/import");
		expect(sections()).toEqual(["Saved but not played"]);
		expect(screen.queryByText("Never played")).toBeNull();
	});

	it("says never only when the history goes back all the way, and since when if it doesn't", async () => {
		const plays: [number, number][] = [
			[0, new Date(2025, 7, 1).getTime()],
			[0, new Date(2026, 5, 1).getTime()],
		];
		const { unmount } = show({ library: library(3) }, history("extended", plays));
		expect(await screen.findByRole("region", { name: "Never played" })).toHaveTextContent("2 of 3 songs");
		unmount();

		show({ library: library(3) }, history("account", plays));
		expect(await screen.findByRole("region", { name: "Not played since August 2025" })).toHaveTextContent(
			"2 of 3 songs",
		);
		expect(screen.getByText(/You may have played some of these before\.$/)).toBeInTheDocument();
		expect(screen.queryByText("Never played")).toBeNull();
	});

	it("measures the past year from where the imported history ends, and says so", async () => {
		const plays: [number, number][] = [
			[0, new Date(2023, 2, 10).getTime()],
			[1, new Date(2024, 8, 10).getTime()],
			[2, new Date(2025, 1, 10).getTime()],
		];
		show({ library: library(4) }, history("extended", plays));
		const lapsed = await screen.findByRole("region", { name: "Not in the year to February 2025" });
		// Song 1 was played in that year. What came of it since, the history can't say.
		expect(within(lapsed).getAllByRole("listitem")).toHaveLength(1);
		expect(lapsed).toHaveTextContent("Song 0");
		expect(
			screen.getByText(/ from March 2023 to February 2025\. You may have played some of these since\.$/),
		).toBeInTheDocument();
	});

	it("puts Wrapped's minutes next to the history's for the year picked, and says why they differ", async () => {
		const day = (y: number, m: number) => new Date(y, m, 10).getTime();
		const ds = history("extended", [
			[1, day(2024, 3)],
			[1, day(2024, 11)],
			[1, day(2025, 0)],
			[1, day(2025, 11)],
		]);
		show({ recaps: { wrapped: [wrapped(2025, 180_000), wrapped(2024, 180_000)], months: [] } }, ds);
		expect(
			await screen.findByText(
				"Your listening history has 7 minutes for 2025. Wrapped stops counting weeks before the year ends.",
			),
		).toBeInTheDocument();
		await userEvent.setup({ advanceTimers: () => {} }).click(screen.getByRole("radio", { name: "2024" }));
		expect(screen.getByRole("heading", { name: "Wrapped 2024" })).toBeInTheDocument();
		expect(screen.getByText("Your listening history has 7 minutes for 2024: it starts in April.")).toBeInTheDocument();
	});

	it("says that the history was imported before the year was over, and links only to a day it knows", async () => {
		const ds = history("extended", [
			[1, new Date(2025, 0, 10).getTime()],
			[1, new Date(2025, 5, 10).getTime()],
		]);
		const recap = (month: string) => ({
			recaps: { wrapped: [{ ...wrapped(2025, 180_000), topDay: { day: `2025-${month}-02`, ms: null } }], months: [] },
		});
		const { unmount } = show(recap("03"), ds);
		expect(
			await screen.findByText("Your listening history has 7 minutes for 2025: it was imported up to June."),
		).toBeInTheDocument();
		expect(screen.getByRole("link", { name: /Mar 2/ })).toHaveAttribute("href", expect.stringContaining("2025-03-02"));
		unmount();
		show(recap("08"), ds);
		expect(await screen.findByText("Aug 2")).toBeInTheDocument();
		expect(screen.queryByRole("link", { name: /Aug 2/ })).toBeNull();
	});

	it("names a top song that came as a link alone: from the history, or by asking Spotify", async () => {
		const { getTrack } = await import("../../spotify/endpoints");
		vi.mocked(getTrack).mockImplementation(
			async (id) =>
				({
					id,
					name: "Harbour",
					artists: [{ id: "a1", name: "Noor Quinn" }],
					album: { id: "b1", name: "B", images: [] },
				}) as unknown as Track,
		);
		const entry = (n: number) => ({ name: null, artist: null, uri: link(n), streams: null, ms: null });
		show(
			{ recaps: { wrapped: [{ ...wrapped(2026, 1), topSongs: [entry(1), entry(2)] }], months: [] } },
			history("extended", [[1, NOW]]),
		);
		const top = await screen.findByRole("list", { name: /^Top songs/ });
		expect(within(top).getByText("Song 1")).toBeInTheDocument();
		await waitFor(() => expect(within(top).getByText("Harbour")).toBeInTheDocument());
		expect(within(top).getByText("Noor Quinn")).toBeInTheDocument();
	});

	it("counts a playlist's podcasts and local files wherever it says how much is in it", async () => {
		const list = { name: "Commute", changedAt: NOW, followers: null, songs: [], others: 50 };
		show({ playlists: { songs: [], lists: [list] } });
		for (const card of ["Unchanged the longest", "Biggest"])
			expect(await screen.findByRole("region", { name: card })).toHaveTextContent("50 items");
	});

	it("draws a recap's bars against its most played, wherever in the list that is", async () => {
		const entry = (name: string, streams: number) => ({ name, artist: null, uri: null, streams, ms: null });
		const topSongs = [entry("First by minutes", 10), entry("Most played", 40)];
		const topArtists = [entry("Nobody", 0), entry("Nothing", 0)];
		show({ recaps: { wrapped: [{ ...wrapped(2025, 1), topSongs, topArtists }], months: [] } });
		const bars = (name: string) =>
			[...screen.getByRole("list", { name }).querySelectorAll<HTMLElement>("[style]")].map((b) => b.style.width);
		await screen.findByText("Most played");
		expect(bars("Top songs")).toEqual(["25%", "100%"]);
		expect(bars("Top artists")).toEqual(["1.5%", "1.5%"]);
	});

	it("shows long lists a part at a time, moving focus to the first of the new rows", async () => {
		show({ library: library(12) }, history("extended", [[99, NOW]]));
		const never = await screen.findByRole("region", { name: "Never played" });
		expect(within(never).getAllByRole("listitem")).toHaveLength(8);
		await userEvent.setup({ advanceTimers: () => {} }).click(within(never).getByRole("button", { name: /^Show more/ }));
		const rows = within(never).getAllByRole("listitem");
		expect(rows).toHaveLength(12);
		expect(within(rows[8]).getByRole("button")).toHaveFocus();
		expect(within(never).queryByRole("button", { name: /^Show more/ })).toBeNull();
	});
});
