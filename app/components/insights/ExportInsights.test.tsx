import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { accountDataFiles, newerAccountDataFiles } from "../../../e2e/fake-export";
import { partFile } from "../../accountData/files";
import { PartsReader } from "../../accountData/reader";
import type { AccountData, Parts, SavedSong } from "../../accountData/types";
import { emptyDataset, FLAG, UNKNOWN, type Dataset, type SourceKind } from "../../history/dataset";
import { DatasetBuilder } from "../../history/datasetBuilder";
import { clearLibraryCache } from "../../library/cache";
import { useAuth } from "../../spotify/auth";
import type * as Endpoints from "../../spotify/endpoints";
import { queryClient } from "../../spotify/queries";
import type { AlbumRef, Artist, Track } from "../../spotify/types";
import { renderWithProviders } from "../testUtils";
import { ExportInsights } from "./ExportInsights";

vi.mock("../../spotify/endpoints", async (original) => ({
	...(await original<typeof Endpoints>()),
	getTrack: vi.fn(async () => null),
	getArtist: vi.fn(async () => null),
	getMyPlaylists: vi.fn(async () => []),
	getTopArtists: vi.fn(async () => []),
	getTopTracks: vi.fn(async () => []),
	getAlbumRef: vi.fn(),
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
	const importedAt = Object.fromEntries(Object.keys(parts).map((id) => [id, Date.now()]));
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
	topAlbums: [],
	topGenres: ["indie"],
	songs: null,
	artists: null,
	genres: null,
	topDay: null,
	more: null,
});
const recaps = (some: Partial<Parts["recaps"]>): Parts["recaps"] => ({
	wrapped: [],
	months: [],
	weeks: [],
	moments: [],
	...some,
});

/** What the reader finds in the files of an export. */
function partsOf(files: Record<string, unknown>): Partial<Parts> {
	const reader = new PartsReader();
	for (const [name, json] of Object.entries(files)) {
		const part = partFile(name);
		if (part) reader.read(part, name, json, 0);
	}
	return reader.finish();
}

beforeEach(() => {
	vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
	useAuth.setState({
		status: "signed-in",
		tokens: { accessToken: "a", refreshToken: "r", expiresAt: NOW + 3_600_000, scope: "" },
	});
});
afterEach(async () => {
	vi.useRealTimers();
	useAuth.setState((s) => ({ status: "signed-out", tokens: null, session: s.session + 1 }));
	// As the app does when a sign-in ends.
	queryClient.clear();
	await clearLibraryCache();
});

describe("the Spotify data tab", () => {
	it("shows only the sections whose part was kept", async () => {
		show({ interests: { interests: ["Cooking", "New headphones"], codes: 0 } });
		expect(await screen.findByText("New headphones")).toBeInTheDocument();
		expect(sections()).toEqual(["Ad interests"]);
		expect(screen.queryByRole("region", { name: "Your account" })).toBeNull();
	});

	it("shows what an export's own files held, in a section each", async () => {
		show(partsOf(accountDataFiles()), history("extended", [[1, NOW - 86_400_000]]));
		expect(await screen.findByRole("heading", { name: "Wrapped 2024" })).toBeInTheDocument();
		expect(sections()).toEqual([
			"Sound Capsule",
			"Wrapped 2024",
			"Saved but not played",
			"Your searches",
			"Your playlists",
			"How Spotify sees you",
			"Ad interests",
			"Also in your export",
		]);
		const wrapped = screen.getByRole("region", { name: "Wrapped 2024" });
		// Links alone in the file, named by the library that came with it.
		expect(within(wrapped).getByRole("list", { name: /^Top songs/ })).toHaveTextContent("Paper Lantern 0");
		expect(screen.getByRole("region", { name: "Ad interests" })).toHaveTextContent(/Concert goers.*Coffee Drinkers UK/);
		expect(screen.getByRole("region", { name: "Most searched" })).toHaveTextContent("paper lan");
		expect(document.body).not.toHaveTextContent(/NaN|Invalid|1970|null|undefined|never-to-be-seen/);
	});

	it("names the genres of a Wrapped that has only codes for them, by the year's artists", async () => {
		const { getArtist, getTopArtists } = await import("../../spotify/endpoints");
		const artist = (n: number, ...genres: string[]) =>
			({
				id: `ar${String(n).padStart(20, "0")}`,
				uri: `spotify:artist:ar${String(n).padStart(20, "0")}`,
				name: `The Example Band ${n}`,
				genres,
				images: [],
			}) as unknown as Artist;
		vi.mocked(getTopArtists).mockResolvedValue([artist(0, "dream pop"), artist(1, "dream pop", "shoegaze")]);
		vi.mocked(getArtist).mockImplementation(async (id) => artist(Number(id.slice(2)), "slowcore"));
		show(partsOf(newerAccountDataFiles()), history("extended", [[1, NOW]]));
		const genres = await screen.findByRole("region", { name: "Top genres" });
		await waitFor(() => expect(within(genres).getAllByRole("listitem")).toHaveLength(3));
		expect(genres).toHaveTextContent(/your top 7 artists of 2026.*slowcore.*5 artists/);
		expect(document.body).not.toHaveTextContent(/spotify:|concept|NaN|Invalid|1970|null|undefined|never-to-be-seen/);
	});

	it("says what Wrapped's longest streak counts", async () => {
		show({ recaps: partsOf(newerAccountDataFiles()).recaps });
		expect(await screen.findByText("Longest streak: 96 days")).toBeInTheDocument();
	});

	it("says so when Spotify has no genres for them either", async () => {
		const { getArtist, getTopArtists } = await import("../../spotify/endpoints");
		vi.mocked(getTopArtists).mockResolvedValue([]);
		vi.mocked(getArtist).mockResolvedValue({ genres: [], images: [] } as unknown as Artist);
		show({ recaps: partsOf(newerAccountDataFiles()).recaps });
		expect(await screen.findByText("No genre data")).toBeInTheDocument();
	});

	it("names an album that came as a link alone, and shows its cover", async () => {
		const { getAlbumRef } = await import("../../spotify/endpoints");
		vi.mocked(getAlbumRef).mockResolvedValue({
			name: "Low Tide",
			artists: [{ id: "a", name: "Mara Vale", uri: "" }],
			images: [{ url: "https://i.example/low-tide.jpg", width: 300, height: 300 }],
		} as unknown as AlbumRef);
		const [year] = partsOf(newerAccountDataFiles()).recaps!.wrapped;
		const unknown = { name: null, artist: null, uri: `spotify:album:${"9".repeat(22)}`, streams: null, ms: 60_000 };
		show({ recaps: recaps({ wrapped: [{ ...year, topAlbums: [unknown] }] }) });
		const albums = await screen.findByRole("list", { name: "Top albums" });
		expect(await within(albums).findByText("Low Tide")).toBeInTheDocument();
		expect(albums).toHaveTextContent("Mara Vale");
		expect(albums.querySelector("img")).toHaveAttribute("src", "https://i.example/low-tide.jpg");
	});

	it("shows Sound Capsule's weeks, its months and what it pointed out", async () => {
		vi.setSystemTime(new Date(2026, 11, 16, 12));
		show(partsOf(newerAccountDataFiles()), history("extended", [[1, NOW]]));
		const user = userEvent.setup({ advanceTimers: () => {} });
		const capsule = await screen.findByRole("region", { name: "Sound Capsule" });
		// The week the export was made in isn't over: the one before it shows first.
		const week = within(capsule).getByRole("combobox", { name: "Week" });
		expect(week).toHaveDisplayValue("Week of Dec 7, 2026");
		expect(within(week).getAllByRole("option")[0]).toHaveTextContent("Week of Dec 14, 2026, so far");
		expect(within(capsule).getByRole("list", { name: "Top songs" })).toHaveTextContent("Paper Lantern 1");
		const highlights = within(capsule).getByRole("list", { name: "Highlights" });
		expect(
			within(highlights)
				.getAllByRole("listitem")
				.map((li) => li.textContent),
		).toEqual([
			expect.stringContaining(
				"2 h 11 min of Quiet Streets 1Your longest played album that week, then Quiet Streets 2 (45 min)",
			),
			expect.stringContaining("Paper Lantern 3 on repeat19 streams that week"),
			expect.stringContaining("30 h in one weekMost of it The Example Band 0, The Example Band 1 and"),
			expect.stringContaining("Long drives42% of what you played that week"),
			expect.stringContaining("Early to Paper Lantern 9You were listener number 3,204 (United Kingdom)"),
			expect.stringContaining("The Example Band 2, 7 days in a row"),
		]);
		await user.click(within(capsule).getByRole("radio", { name: "Months" }));
		expect(within(capsule).getByText("November 2026")).toBeInTheDocument();
	});

	it("shows the weeks when the months chosen before are no longer kept", async () => {
		const user = userEvent.setup();
		const parts = partsOf(newerAccountDataFiles());
		const { unmount } = show(parts);
		await user.click(await screen.findByRole("radio", { name: "Months" }));
		expect(screen.getByText("Listening time per month")).toBeInTheDocument();
		unmount();
		show({ recaps: { ...parts.recaps!, months: [] } });
		expect(await screen.findByText("Listening time per week")).toBeInTheDocument();
	});

	it("says a week was still going when the export was made, though it was imported later", async () => {
		vi.setSystemTime(new Date(2026, 11, 28, 12));
		show(partsOf(newerAccountDataFiles()), history("extended", [[1, new Date(2026, 11, 16, 9).getTime()]]));
		const week = await screen.findByRole("combobox", { name: "Week" });
		expect(week).toHaveDisplayValue("Week of Dec 7, 2026");
		expect(within(week).getAllByRole("option")[0]).toHaveTextContent("Week of Dec 14, 2026, so far");
	});

	it.each([
		[0.07, "7%"],
		[0.14, "14%"],
		[0.003, "0.3%"],
		[0.0301, "4%"],
	])("rounds a fan's share up, and no further: %d", async (fanShare, words) => {
		const { recaps: found } = partsOf(newerAccountDataFiles());
		const [year] = found!.wrapped;
		show({ recaps: recaps({ wrapped: [{ ...year, more: { ...year.more!, fanShare } }] }) });
		expect(
			await screen.findByText(new RegExp(`^You were in the top ${words.replace(".", "\\.")} of`)),
		).toBeInTheDocument();
	});

	it("asks for the export again when an older version read its Wrapped", async () => {
		const { unmount } = show({ recaps: recaps({ wrapped: [wrapped(2025, 1)] }) });
		expect(await screen.findByText(/reads more of an export now/)).toBeInTheDocument();
		unmount();
		show(partsOf(newerAccountDataFiles()));
		await screen.findByRole("heading", { name: "Wrapped 2026" });
		expect(screen.queryByText(/reads more of an export now/)).toBeNull();
	});

	it("doesn't ask again for a Wrapped that never had more", async () => {
		show(partsOf({ "Wrapped2025.json": { topArtists: { topArtists: [{ artistName: "Mara Vale" }] } } }));
		await screen.findByRole("heading", { name: "Wrapped 2025" });
		expect(screen.queryByText(/reads more of an export now/)).toBeNull();
	});

	it("leaves out what a part holds nothing of, however it came", async () => {
		const nothing = {
			ms: null,
			topSongs: [],
			topArtists: [],
			topAlbums: [],
			topGenres: [],
			songs: null,
			artists: null,
			genres: null,
			topDay: null,
			more: null,
		};
		show({
			library: { ...library(0), shows: [{ name: "Harbour Stories", by: null, uri: null }] },
			playlists: {
				songs: [],
				lists: [{ name: "New Playlist", changedAt: null, followers: null, songs: [], others: 0 }],
			},
			searches: { searches: [{ at: NOW, query: "a", opened: [] }] },
			profile: { joinedAt: null, followers: null, following: null, blocked: 2 },
			recaps: recaps({
				wrapped: [{ year: 2025, ...nothing }],
				months: [{ month: "2026-04", streams: null, ...nothing, ms: 3_600_000 }],
			}),
			taste: { notes: [{ text: "Warm guitars.", at: null }], audiences: [] },
			interests: { interests: [], codes: null },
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

	it("doesn't say never played when months between two imports are missing", async () => {
		const day = (y: number, m: number) => new Date(y, m, 10).getTime();
		const ds = history("extended", [
			[0, day(2023, 2)],
			[1, day(2024, 8)],
			[2, day(2025, 6)],
			[2, day(2026, 5)],
		]);
		// The later two came with Account data, which has no devices.
		ds.platform.set([0, 0, UNKNOWN, UNKNOWN]);
		show({ library: library(4) }, ds);
		const missing = await screen.findByRole("region", { name: "Not in your history" });
		expect(missing).toHaveTextContent("Song 3");
		expect(
			screen.getByText(/ since March 2023\. You may have played some of these in the months your imports leave out\.$/),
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
		show({ recaps: recaps({ wrapped: [wrapped(2025, 180_000), wrapped(2024, 180_000)] }) }, ds);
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
			recaps: recaps({ wrapped: [{ ...wrapped(2025, 180_000), topDay: { day: `2025-${month}-02`, ms: null } }] }),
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

	it("says so too when the import ended before the year, whose plays are only those Statsify saved", async () => {
		const ds = history("extended", [
			[1, new Date(2024, 5, 10).getTime()],
			[1, new Date(2025, 5, 10).getTime()],
		]);
		ds.flags[1] = FLAG.estimated;
		show({ recaps: recaps({ wrapped: [wrapped(2025, 180_000)] }) }, ds);
		expect(
			await screen.findByText("Your listening history has 3 minutes for 2025: it was imported up to June 2024."),
		).toBeInTheDocument();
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
			{ recaps: recaps({ wrapped: [{ ...wrapped(2026, 1), topSongs: [entry(1), entry(2)] }] }) },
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
		show({ recaps: recaps({ wrapped: [{ ...wrapped(2025, 1), topSongs, topArtists }] }) });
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
