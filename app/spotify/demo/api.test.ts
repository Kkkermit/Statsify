import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePlayer } from "../../player/store";
import { useHistory } from "../../history/store";
import { enterDemo, signOut } from "../auth";
import { spotify } from "../client";
import * as api from "../endpoints";
import { demoRequest, resetDemoPlayer } from "./api";
import { demoCatalog } from "./data";

beforeEach(() => {
	enterDemo();
	resetDemoPlayer();
	usePlayer.getState().resetAll();
});
afterEach(() => signOut());

describe("demo mode (mock Spotify API)", () => {
	it("serves top items, playlists and the new playlist item shape", async () => {
		const [tracks, artists, playlists] = await Promise.all([api.getTopTracks("short_term"), api.getTopArtists("long_term"), api.getMyPlaylists()]);
		expect(tracks).toHaveLength(50);
		expect(artists.length).toBeGreaterThan(10);
		expect(playlists.length).toBeGreaterThan(10);
		const big = playlists.reduce((a, b) => ((a.trackCount ?? 0) > (b.trackCount ?? 0) ? a : b));
		const items = await api.getPlaylistItems(big.id);
		expect(items.length).toBe(big.trackCount);
	});

	it("never makes the demo history the store's once the demo has ended", async () => {
		useHistory.getState().reset();
		// Still answering when another tab signs in.
		const answer = demoRequest<{ items: unknown[] }>("/me/player/recently-played?limit=50", "GET");
		signOut();
		expect((await answer).items.length).toBeGreaterThan(0);
		expect(useHistory.getState().dataset?.owner).not.toBe("demo");
	});

	it("drives the player: play, next, shuffle, repeat, seek", async () => {
		const p = usePlayer.getState();
		await p.refresh();
		const first = usePlayer.getState().state!;
		expect(first.isPlaying).toBe(false);

		await p.togglePlay();
		await usePlayer.getState().refresh();
		expect(usePlayer.getState().state!.isPlaying).toBe(true);

		await p.next();
		await usePlayer.getState().refresh();
		expect(usePlayer.getState().state!.item!.id).not.toBe(first.item!.id);

		await p.toggleShuffle();
		await p.cycleRepeat();
		await usePlayer.getState().refresh();
		expect(usePlayer.getState().state).toMatchObject({ shuffle: true, repeat: "context" });

		await p.seek(30_000);
		await usePlayer.getState().refresh();
		expect(usePlayer.getState().state!.progressMs).toBeGreaterThanOrEqual(30_000);
	});

	it("carries out commands in the order they were sent, however long each takes to arrive", async () => {
		// The first command is the slower on its way.
		vi.spyOn(Math, "random").mockReturnValueOnce(1).mockReturnValueOnce(0);
		await Promise.all([demoRequest("/me/player/repeat?state=track", "PUT"), demoRequest("/me/player/repeat?state=off", "PUT")]);
		vi.restoreAllMocks();
		expect((await api.getPlaybackState())?.repeat).toBe("off");
	});

	it("plays a whole playlist context from a chosen track", async () => {
		const playlists = await api.getMyPlaylists();
		const items = await api.getPlaylistItems(playlists[1].id);
		const target = items[3].track;
		await usePlayer.getState().playContext(playlists[1].uri, { offsetUri: target.uri });
		await usePlayer.getState().refresh();
		expect(usePlayer.getState().state!.item!.uri).toBe(target.uri);
		expect(usePlayer.getState().state!.context?.uri).toBe(playlists[1].uri);
	});

	it("searches the catalogue", async () => {
		const top = await api.getTopTracks("short_term");
		const res = await api.search(top[0].artists[0].name);
		expect(res.tracks.length + res.artists.length).toBeGreaterThan(0);
	});
});

const uris = (n: number) => Array.from({ length: n }, (_, i) => `spotify:track:t${i}`);

describe("the demo's library and playlists", () => {
	it("likes and unlikes songs, and Liked Songs follows, newest first", async () => {
		// Each page takes a simulated network delay: only one read needs them all.
		const firstPage = { max: 50 };
		const before = await api.getSavedTracks(firstPage);
		const liked = before.items[0].track.uri;
		const cat = demoCatalog();
		const notLiked = cat.tracks.find((t) => !cat.saved.some((s) => s.trackId === t.id))?.uri as string;
		expect(notLiked).toMatch(/^spotify:track:/);

		await expect(api.libraryContains([liked, notLiked])).resolves.toEqual([true, false]);
		await api.saveToLibrary([notLiked]);
		await api.removeFromLibrary([liked]);
		await expect(api.libraryContains([liked, notLiked])).resolves.toEqual([false, true]);
		const after = await api.getSavedTracks();
		expect(after.total).toBe(before.total);
		expect(after.items[0].track.uri).toBe(notLiked);
		expect(after.items.some((s) => s.track.uri === liked)).toBe(false);

		// Saving twice keeps one copy; unknown and malformed URIs are ignored, as on Spotify.
		await api.saveToLibrary([notLiked, "spotify:track:doesnotexist", "not a uri"]);
		expect((await api.getSavedTracks(firstPage)).total).toBe(before.total);
		await api.removeFromLibrary([notLiked]);
		await api.saveToLibrary([liked]);
	}, 15_000);

	it("holds requests to Spotify's limits", async () => {
		await expect(api.libraryContains(uris(41).slice(0, 40))).resolves.toHaveLength(40);
		await expect(spotify("/me/library", { method: "PUT", query: { uris: uris(41).join(",") } })).rejects.toMatchObject({
			status: 400,
		});
		await expect(spotify("/me/library/contains")).rejects.toMatchObject({ status: 400 });
	});

	it("adds songs only to playlists you own or collaborate on", async () => {
		const me = await api.getMe();
		const playlists = await api.getMyPlaylists();
		const others = playlists.find((p) => p.owner.id !== me.id && !p.collaborative);
		const shared =
			playlists.find((p) => p.owner.id !== me.id && p.collaborative) ?? playlists.find((p) => p.collaborative);
		expect(others).toBeDefined();
		expect(shared).toBeDefined();
		await expect(api.addPlaylistItems(others!.id, uris(1))).rejects.toMatchObject({ status: 403 });
		const song = (await api.getSavedTracks()).items[0].track.uri;
		const count = shared!.trackCount ?? 0;
		await api.addPlaylistItems(shared!.id, [song]);
		expect((await api.getMyPlaylists()).find((p) => p.id === shared!.id)?.trackCount).toBe(count + 1);
	});

	it("puts a new playlist first in the library, with its songs", async () => {
		const before = await api.getMyPlaylists();
		const firstSongs = await api.getPlaylistItems(before[0].id);
		const uris = firstSongs.slice(0, 3).map((i) => i.track.uri);
		const made = await api.createPlaylist("Forgotten favourites", "From Statsify", "demo-listener");
		await api.addPlaylistItems(made.id, [...uris, "spotify:track:doesnotexist", "not a uri"]);
		const after = await api.getMyPlaylists();
		expect(after[0]).toMatchObject({ id: made.id, name: "Forgotten favourites", public: false, trackCount: 3 });
		expect((await api.getPlaylistItems(made.id)).map((i) => i.track.uri)).toEqual(uris);
	});
});
