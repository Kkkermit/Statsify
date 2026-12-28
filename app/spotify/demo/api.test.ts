import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePlayer } from "../../player/store";
import { enterDemo, signOut } from "../auth";
import * as api from "../endpoints";
import { useHistory } from "../../history/store";
import { demoRequest, resetDemoPlayer } from "./api";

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
		// A Recently played request still answering when another tab signs in.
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
		// Repeat pressed twice in quick succession, to one track and then off; the first command
		// is the slower on its way.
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
