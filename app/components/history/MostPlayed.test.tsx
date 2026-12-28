import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { artistAlbums, findEntity } from "../../analytics/entities";
import { artistHistory } from "../../analytics/history";
import { emptyDataset } from "../../history/dataset";
import { DatasetBuilder } from "../../history/datasetBuilder";
import { useHistory } from "../../history/store";
import { clearArtCache } from "../../media/art";
import { usePlayer } from "../../player/store";
import { enterDemo, signOut } from "../../spotify/auth";
import * as api from "../../spotify/endpoints";
import type { AlbumRef } from "../../spotify/types";
import { renderWithProviders } from "../testUtils";
import { MostPlayedAlbums, MostPlayedSongs } from "./MostPlayed";
import { useEntitySheet } from "./sheetStore";

const T0 = Date.UTC(2024, 0, 10);
const COVER = "https://i.scdn.co/image/";
const id = (name: string) => name.replace(/\W/g, "").padEnd(22, "0");
const uri = (name: string) => `spotify:track:${id(name)}`;

/** [song, album, plays], all by Mara Vale; a song named "Local…" has no Spotify link. */
function historyOf(songs: [string, string, number][]) {
	const b = new DatasetBuilder(emptyDataset("me"));
	let ts = T0;
	for (const [track, album, plays] of songs)
		for (let i = 0; i < plays; i++)
			b.add({ ts: (ts += 600_000), ms: 200_000, track, artist: "Mara Vale", album, uri: track.startsWith("Local") ? null : uri(track), flags: 0, platform: null, country: null });
	const ds = b.finish();
	const ref = findEntity(ds, "artist", "Mara Vale");
	if (ref?.kind !== "artist") throw new Error("No artist");
	return { ds, songs: artistHistory(ds, "Mara Vale")!.tracks, albums: artistAlbums(ds, ref.artist, 4) };
}

const release = (name: string, over: Partial<AlbumRef> = {}): AlbumRef => ({
	id: id(name),
	uri: `spotify:album:${id(name)}`,
	name,
	images: [{ url: COVER + id(name), width: 300, height: 300 }],
	artists: [{ id: "mara", uri: "spotify:artist:mara", name: "Mara Vale" }],
	releaseYear: 2020,
	releaseDate: null,
	albumType: "album",
	...over,
});

const coverOf = (row: HTMLElement) => row.querySelector("img")?.getAttribute("src");
const rowsOf = (list: string) => within(screen.getByRole("list", { name: list })).getAllByRole("listitem");

beforeEach(() => {
	enterDemo();
	vi.spyOn(api, "getTrack").mockImplementation((trackId) =>
		Promise.resolve({ id: trackId, album: release("Out of print"), artists: [{ id: "mara", name: "Mara Vale" }] } as unknown as Awaited<ReturnType<typeof api.getTrack>>),
	);
});

afterEach(() => {
	clearArtCache();
	useEntitySheet.getState().close();
	useHistory.getState().reset();
	usePlayer.setState({ state: null });
	signOut();
	vi.restoreAllMocks();
});

describe("your most played songs by an artist", () => {
	const { ds, songs } = historyOf([
		["Harbour", "Tides", 5],
		["Local demo", "Tapes", 4],
		["Undertow", "Tides", 3],
		["Ember", "Old Flames", 2],
	]);

	it("take their covers from the artist's releases, and ask only for an album those don't list", async () => {
		useHistory.setState({ owner: "me", status: "ready", dataset: ds });
		const page = renderWithProviders(<MostPlayedSongs artist="Mara Vale" songs={songs} ds={ds} releases={undefined} />);
		expect(rowsOf("Your most played songs")).toHaveLength(4);
		// The releases are still coming: nothing is asked for meanwhile.
		await new Promise((resolve) => setTimeout(resolve, 50));
		expect(api.getTrack).not.toHaveBeenCalled();
		page.unmount();

		renderWithProviders(<MostPlayedSongs artist="Mara Vale" songs={songs} ds={ds} releases={[release("TIDES"), release("Tides", { uri: "spotify:album:single", images: [] })]} />);
		const [harbour, , undertow, ember] = rowsOf("Your most played songs");
		expect(coverOf(harbour)).toBe(COVER + id("TIDES"));
		expect(coverOf(undertow)).toBe(COVER + id("TIDES"));
		await waitFor(() => expect(coverOf(ember)).toBe(COVER + id("Out of print")));
		expect(vi.mocked(api.getTrack).mock.calls.map(([trackId]) => trackId)).toEqual([id("Ember")]);
	});

	it("play from the one pressed, and pause the one playing", async () => {
		const playUris = vi.fn(async () => undefined);
		const togglePlay = vi.fn(async () => undefined);
		usePlayer.setState({ playUris, togglePlay });
		const user = userEvent.setup();
		renderWithProviders(<MostPlayedSongs artist="Mara Vale" songs={songs} ds={ds} releases={[]} />);
		await user.click(screen.getByRole("button", { name: "Play Undertow" }));
		expect(playUris).toHaveBeenCalledWith([uri("Undertow"), uri("Ember")], "Undertow");
		// No Spotify link: nothing to play.
		expect(screen.queryByRole("button", { name: "Play Local demo" })).toBeNull();

		usePlayer.setState({ state: { isPlaying: true, item: { uri: uri("Undertow") } } as unknown as ReturnType<typeof usePlayer.getState>["state"] });
		await user.click(await screen.findByRole("button", { name: "Pause Undertow" }));
		expect(togglePlay).toHaveBeenCalledOnce();
		expect(playUris).toHaveBeenCalledOnce();
	});

	it("open your stats for the song", async () => {
		renderWithProviders(<MostPlayedSongs artist="Mara Vale" songs={songs} ds={ds} releases={[]} />);
		await userEvent.setup().click(screen.getByRole("button", { name: "Harbour. Show details" }));
		const [entry] = useEntitySheet.getState().stack;
		expect(entry.ref).toEqual(findEntity(ds, "track", "Harbour", "Mara Vale"));
	});
});

describe("your most played albums by an artist", () => {
	it("come most played first, with their covers, to play or to open", async () => {
		const { ds, albums } = historyOf([
			["Ember", "Old Flames", 2],
			["Harbour", "Tides", 5],
			["Undertow", "Tides", 3],
		]);
		const playContext = vi.fn(async () => undefined);
		usePlayer.setState({ playContext });
		const user = userEvent.setup();
		renderWithProviders(<MostPlayedAlbums albums={albums} releases={[release("Tides"), release("Old Flames")]} />);
		const [tides, flames] = rowsOf("Most played albums");
		expect(tides).toHaveTextContent("Tides8 plays2 songs");
		expect(coverOf(tides)).toBe(COVER + id("Tides"));
		expect(coverOf(flames)).toBe(COVER + id("Old Flames"));
		await user.click(within(flames).getByRole("button", { name: "Play Old Flames" }));
		expect(playContext).toHaveBeenCalledWith(`spotify:album:${id("Old Flames")}`);
		await user.click(within(tides).getByRole("button", { name: "Tides. Show details" }));
		expect(useEntitySheet.getState().stack[0].ref).toEqual(findEntity(ds, "album", "Tides", "Mara Vale"));
	});
});
