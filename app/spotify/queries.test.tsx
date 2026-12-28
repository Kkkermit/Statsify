import { onlineManager, QueryClient, QueryClientProvider, QueryObserver } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { addToPlaylist } from "../library/addToPlaylist";
import { setLiked } from "../library/liked";
import { clearLibraryCache, closeLibraryCacheForTests, readList } from "../library/cache";
import { currentSession, enterDemo, signOut, useAuth } from "./auth";
import { SpotifyError } from "./client";
import { getArtistAlbums, getMyPlaylists, getTopArtists } from "./endpoints";
import { likedKey, queryClient, useArtist, useListedAlbum, useMe, usePlaylist, usePlaylistItems, useSavedTracks } from "./queries";
import type { Playlist } from "./types";

afterEach(() => signOut());

describe("queryClient", () => {
	it("doesn't retry what the client already gave up on, only a lost connection", () => {
		const retry = queryClient.getDefaultOptions().queries?.retry;
		if (typeof retry !== "function") throw new Error("expected a retry function");
		expect(retry(0, new SpotifyError("API rate limit exceeded", 429, "rate_limited"))).toBe(false);
		// The client asked three times already: another three would only double the wait for the error.
		expect(retry(0, new SpotifyError("Bad gateway", 502, "server"))).toBe(false);
		expect(retry(0, new SpotifyError("Invalid limit", 400, "bad_request"))).toBe(false);
		// A deadline that passed isn't retried by the client.
		expect(retry(0, new SpotifyError("Can't reach Spotify.", 0, "network"))).toBe(true);
		expect(retry(1, new SpotifyError("Can't reach Spotify.", 0, "network"))).toBe(false);
	});

	it("still asks while the browser says it's offline (the demo needs no network), and asks again when it's back", async () => {
		queryClient.mount();
		onlineManager.setOnline(false);
		const queryFn = vi.fn().mockRejectedValueOnce(new SpotifyError("Can't reach Spotify.", 0, "network")).mockResolvedValue("loaded");
		const observer = new QueryObserver(queryClient, { queryKey: ["test", "offline"], queryFn, retry: false });
		const unsubscribe = observer.subscribe(() => undefined);
		try {
			// An error with a Retry button, not a skeleton that waits for the network forever.
			await waitFor(() => expect(observer.getCurrentResult().status).toBe("error"));
			onlineManager.setOnline(true);
			await waitFor(() => expect(observer.getCurrentResult().data).toBe("loaded"));
		} finally {
			unsubscribe();
			onlineManager.setOnline(true);
			queryClient.unmount();
			queryClient.clear();
		}
	});
});

describe("a page opened from a list", () => {
	it("has its artist's or album's details at once, from the list, until Spotify answers", async () => {
		enterDemo();
		const client = new QueryClient();
		const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
		const [artist] = await client.fetchQuery({ queryKey: ["demo", "top-artists", "short_term"], queryFn: () => getTopArtists("short_term") });
		const [album] = await client.fetchQuery({ queryKey: ["demo", "artist-albums", artist.id], queryFn: () => getArtistAlbums(artist.id) });

		const page = renderHook(() => useArtist(artist.id), { wrapper });
		expect(page.result.current).toMatchObject({ data: artist, isPlaceholderData: true });
		await waitFor(() => expect(page.result.current.isPlaceholderData).toBe(false));
		expect(renderHook(() => useListedAlbum(album.id), { wrapper }).result.current).toEqual(album);
		expect(renderHook(() => useListedAlbum("elsewhere"), { wrapper }).result.current).toBeUndefined();
		client.clear();
	});
});

describe("usePlaylistItems", () => {
	it("starts another playlist's progress from zero, not where the last one finished", async () => {
		enterDemo();
		const [first, second] = await getMyPlaylists();
		const client = new QueryClient();
		const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
		const { result, rerender } = renderHook(({ id }) => usePlaylistItems(id), { wrapper, initialProps: { id: first.id } });
		await waitFor(() => expect(result.current.isSuccess).toBe(true), { timeout: 5_000 });
		expect(result.current.progress.loaded).toBe(first.trackCount);

		rerender({ id: second.id });
		expect(result.current.isPending).toBe(true);
		expect(result.current.progress).toMatchObject({ loaded: 0, total: null });
		client.clear();
	});
});

/**
 * A fake of the playlist and library endpoints: playlist `p1` with `songs` songs at `snapshot`,
 * and Liked Songs. `hold` keeps answers to a path waiting until it is let go.
 */
function fakeLibrary(state: { snapshot: string; songs: number; liked: number; gone?: boolean; offline?: boolean; me?: string }) {
	const asked: string[] = [];
	const held = new Map<string, () => void>();
	const holding = new Set<string>();
	const track = (i: number) => ({ id: `t${i}`, type: "track", name: `Song ${i}`, uri: `spotify:track:t${i}`, duration_ms: 1000, artists: [{ id: "a", name: "A", uri: "spotify:artist:a" }], album: { id: "al", name: "Al", uri: "spotify:album:al", images: [] } });
	const page = (all: unknown[], url: URL, base: string) => {
		const limit = Number(url.searchParams.get("limit") ?? 20);
		const offset = Number(url.searchParams.get("offset") ?? 0);
		return { items: all.slice(offset, offset + limit), total: all.length, limit, offset, next: offset + limit < all.length ? `https://api.spotify.com/v1${base}?offset=${offset + limit}&limit=${limit}` : null };
	};
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: RequestInfo | URL) => {
			const url = new URL(String(input));
			const path = url.pathname.replace("/v1", "");
			asked.push(path);
			const hold = [...holding].find((h) => path.startsWith(h));
			if (hold) await new Promise<void>((resolve) => held.set(hold, resolve));
			if (state.offline) throw new TypeError("Failed to fetch");
			const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
			if (state.gone && path.startsWith("/playlists/p1")) return json({ error: { status: 404, message: "Not found" } }, 404);
			if (path === "/me") return json({ id: state.me ?? "me", display_name: "Me" });
			if (path === "/playlists/p1") return json({ id: "p1", name: "P1", owner: { id: "me" }, snapshot_id: state.snapshot, items: { total: state.songs } });
			if (path === "/playlists/p1/items") return json(page(Array.from({ length: state.songs }, (_, i) => ({ added_at: "2024-01-01T00:00:00Z", item: track(i) })), url, path));
			if (path === "/me/tracks") return json(page(Array.from({ length: state.liked }, (_, i) => ({ added_at: "2024-01-01T00:00:00Z", track: track(state.liked - 1 - i) })), url, path));
			return json({ error: { status: 404, message: "Not found" } }, 404);
		}),
	);
	return {
		asked,
		hold: (path: string) => holding.add(path),
		release: (path: string) => {
			holding.delete(path);
			held.get(path)?.();
		},
		reset: () => (asked.length = 0),
	};
}

function signedInAs(account: string) {
	useAuth.setState({ status: "signed-in", tokens: { accessToken: "a", refreshToken: "r", expiresAt: Date.now() + 3_600_000, scope: "", account }, error: null, session: currentSession() });
}

const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;

/** As after a restart: nothing in memory, the database opened afresh. */
async function restart() {
	queryClient.clear();
	await closeLibraryCacheForTests();
}

describe("lists kept on this device", () => {
	afterEach(async () => {
		queryClient.clear();
		await clearLibraryCache();
		await closeLibraryCacheForTests();
		vi.unstubAllGlobals();
	});

	it("opens a kept playlist at once and, unchanged, downloads none of its songs", async () => {
		signedInAs("me");
		const spotify = fakeLibrary({ snapshot: "s1", songs: 120, liked: 0 });
		const first = renderHook(() => usePlaylistItems("p1"), { wrapper });
		await waitFor(() => expect(first.result.current.data).toHaveLength(120));
		expect(spotify.asked.filter((p) => p.endsWith("/items"))).toHaveLength(3);
		first.unmount();
		await waitFor(async () => expect((await readList("me", "playlist:p1"))?.version).toBe("s1"));

		await restart();
		spotify.reset();
		spotify.hold("/playlists/p1");
		const again = renderHook(() => usePlaylistItems("p1"), { wrapper });
		// The kept songs while Spotify is still being asked.
		await waitFor(() => expect(again.result.current.data).toHaveLength(120));
		expect(again.result.current.isFetching).toBe(true);
		spotify.release("/playlists/p1");
		await waitFor(() => expect(again.result.current.isFetching).toBe(false));
		expect(spotify.asked).toEqual(["/playlists/p1"]);
		again.unmount();
	});

	it("downloads a kept playlist again after a week, even unchanged", async () => {
		signedInAs("me");
		const spotify = fakeLibrary({ snapshot: "s1", songs: 10, liked: 0 });
		const first = renderHook(() => usePlaylistItems("p1"), { wrapper });
		await waitFor(() => expect(first.result.current.data).toHaveLength(10));
		first.unmount();
		await waitFor(async () => expect(await readList("me", "playlist:p1")).toBeDefined());
		await restart();
		const { openDB } = await import("idb");
		const d = await openDB("ss.library", 1);
		const index = await d.get("index", ["me", "playlist:p1"]);
		await d.put("index", { ...index, savedAt: Date.now() - 8 * 86_400_000 }, ["me", "playlist:p1"]);
		d.close();

		spotify.reset();
		const again = renderHook(() => usePlaylistItems("p1"), { wrapper });
		await waitFor(() => expect(spotify.asked).toContain("/playlists/p1/items"));
		await waitFor(() => expect(again.result.current.isFetching).toBe(false));
		await waitFor(async () => expect((await readList("me", "playlist:p1"))?.savedAt).toBeGreaterThan(Date.now() - 60_000));
		again.unmount();
	});

	it("swaps in a changed playlist whole, and keeps the new one", async () => {
		signedInAs("me");
		const state = { snapshot: "s1", songs: 60, liked: 0 };
		const spotify = fakeLibrary(state);
		const first = renderHook(() => usePlaylistItems("p1"), { wrapper });
		await waitFor(() => expect(first.result.current.data).toHaveLength(60));
		first.unmount();
		await waitFor(async () => expect(await readList("me", "playlist:p1")).toBeDefined());

		await restart();
		Object.assign(state, { snapshot: "s2", songs: 70 });
		spotify.hold("/playlists/p1/items");
		const seen: number[] = [];
		const again = renderHook(() => {
			const items = usePlaylistItems("p1");
			if (items.data) seen.push(items.data.length);
			return items;
		}, { wrapper });
		await waitFor(() => expect(again.result.current.data).toHaveLength(60));
		// The kept copy stays whole while the new one downloads: never part of either.
		expect(again.result.current.progress.rows).toEqual([]);
		spotify.release("/playlists/p1/items");
		await waitFor(() => expect(again.result.current.data).toHaveLength(70));
		expect(new Set(seen)).toEqual(new Set([60, 70]));
		await waitFor(async () => expect((await readList("me", "playlist:p1"))?.version).toBe("s2"));
		again.unmount();
	});

	it("drops the kept copy of a playlist Spotify no longer has", async () => {
		signedInAs("me");
		const state = { snapshot: "s1", songs: 10, liked: 0, gone: false };
		fakeLibrary(state);
		const first = renderHook(() => usePlaylistItems("p1"), { wrapper });
		await waitFor(() => expect(first.result.current.data).toHaveLength(10));
		first.unmount();
		await waitFor(async () => expect(await readList("me", "playlist:p1")).toBeDefined());

		await restart();
		state.gone = true;
		const again = renderHook(() => usePlaylist("p1"), { wrapper });
		await waitFor(() => expect(again.result.current.isError).toBe(true));
		await waitFor(async () => expect(await readList("me", "playlist:p1")).toBeUndefined());
		again.unmount();
	});

	it("keeps showing the kept copy when Spotify can't be reached, with the error", async () => {
		signedInAs("me");
		const state = { snapshot: "s1", songs: 10, liked: 0, offline: false };
		fakeLibrary(state);
		const first = renderHook(() => usePlaylistItems("p1"), { wrapper });
		await waitFor(() => expect(first.result.current.data).toHaveLength(10));
		first.unmount();
		await waitFor(async () => expect(await readList("me", "playlist:p1")).toBeDefined());

		await restart();
		state.offline = true;
		const again = renderHook(() => ({ items: usePlaylistItems("p1"), playlist: usePlaylist("p1") }), { wrapper });
		await waitFor(() => expect(again.result.current.items.isError).toBe(true), { timeout: 15_000 });
		expect(again.result.current.items.data).toHaveLength(10);
		expect(again.result.current.playlist.data?.name).toBe("P1");
		again.unmount();
	}, 20_000);

	it("keeps nothing for a session that ended while it downloaded", async () => {
		signedInAs("me");
		const spotify = fakeLibrary({ snapshot: "s1", songs: 10, liked: 0 });
		spotify.hold("/playlists/p1/items");
		const view = renderHook(() => usePlaylistItems("p1"), { wrapper });
		await waitFor(() => expect(spotify.asked).toContain("/playlists/p1/items"));
		signedInAs("someone-else");
		useAuth.setState({ session: currentSession() });
		signOut();
		signedInAs("me");
		spotify.release("/playlists/p1/items");
		await new Promise((r) => setTimeout(r, 50));
		expect(await readList("me", "playlist:p1")).toBeUndefined();
		view.unmount();
	});

	it("checks Liked Songs by its newest songs and count, and downloads it only when they changed", async () => {
		signedInAs("me");
		const state = { snapshot: "s1", songs: 0, liked: 130 };
		const spotify = fakeLibrary(state);
		const first = renderHook(() => useSavedTracks(), { wrapper });
		await waitFor(() => expect(first.result.current.data?.items).toHaveLength(130));
		first.unmount();
		await waitFor(async () => expect(await readList("me", "liked")).toBeDefined());

		await restart();
		spotify.reset();
		const same = renderHook(() => useSavedTracks(), { wrapper });
		await waitFor(() => expect(same.result.current.isFetching).toBe(false));
		expect(same.result.current.data?.items).toHaveLength(130);
		expect(spotify.asked).toEqual(["/me/tracks"]);
		same.unmount();

		await restart();
		spotify.reset();
		// A song liked in Spotify's app comes first.
		state.liked = 131;
		const changed = renderHook(() => useSavedTracks(), { wrapper });
		await waitFor(() => expect(changed.result.current.data?.items).toHaveLength(131));
		expect(changed.result.current.data?.items[0].track.id).toBe("t130");
		changed.unmount();
	});

	it("checks Liked Songs against a kept copy that already has a song liked here meanwhile", async () => {
		signedInAs("me");
		const state = { snapshot: "s1", songs: 0, liked: 130 };
		const spotify = fakeLibrary(state);
		const first = renderHook(() => useSavedTracks(), { wrapper });
		await waitFor(() => expect(first.result.current.data?.items).toHaveLength(130));
		const song = { ...first.result.current.data!.items[0].track, id: "t130", name: "Song 130", uri: "spotify:track:t130" };
		first.unmount();
		await waitFor(async () => expect(await readList("me", "liked")).toBeDefined());

		await restart();
		const inner = globalThis.fetch;
		vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
			if (init?.method !== "PUT") return inner(input, init);
			state.liked++;
			return new Response(null, { status: 200 });
		});
		spotify.reset();
		spotify.hold("/me/tracks");
		const view = renderHook(() => useSavedTracks(), { wrapper });
		await waitFor(() => expect(view.result.current.data?.items).toHaveLength(130));
		setLiked(song, true);
		// Liked, and the check under way started again: it reads the kept copy with the like in it.
		await waitFor(() => expect(spotify.asked).toEqual(["/me/tracks", "/me/tracks"]));
		spotify.release("/me/tracks");
		await waitFor(() => expect(view.result.current.isFetching).toBe(false));
		expect(view.result.current.data?.items).toHaveLength(131);
		expect(view.result.current.data?.items[0].track.id).toBe("t130");
		// Spotify's newest songs and count match it: nothing more to download.
		expect(spotify.asked).toEqual(["/me/tracks", "/me/tracks"]);
		view.unmount();
	});

	it("drops another account's lists as soon as Spotify says who is signed in", async () => {
		signedInAs("me");
		const state = { snapshot: "s1", songs: 10, liked: 0, me: "me" };
		fakeLibrary(state);
		const first = renderHook(() => usePlaylistItems("p1"), { wrapper });
		await waitFor(() => expect(first.result.current.data).toHaveLength(10));
		first.unmount();
		await waitFor(async () => expect(await readList("me", "playlist:p1")).toBeDefined());

		// Someone else signs in: until Spotify says who, nothing kept is read; then the first one's goes.
		await restart();
		signOut();
		useAuth.setState({ status: "signed-in", tokens: { accessToken: "b", refreshToken: "r", expiresAt: Date.now() + 3_600_000, scope: "" }, error: null });
		state.me = "someone-else";
		const me = renderHook(() => useMe(), { wrapper });
		await waitFor(() => expect(me.result.current.data?.id).toBe("someone-else"));
		me.unmount();
		await closeLibraryCacheForTests();
		const { openDB } = await import("idb");
		const d = await openDB("ss.library", 1);
		await waitFor(async () => expect(await d.getAllKeys("index")).toEqual([]));
		d.close();
	});

	it("keeps a song added here while Spotify is still asked whether the kept playlist changed", async () => {
		signedInAs("me");
		const state = { snapshot: "s1", songs: 10, liked: 0 };
		fakeLibrary(state);
		const first = renderHook(() => usePlaylistItems("p1"), { wrapper });
		await waitFor(() => expect(first.result.current.data).toHaveLength(10));
		first.unmount();
		await waitFor(async () => expect((await readList("me", "playlist:p1"))?.version).toBe("s1"));

		await restart();
		// Spotify answers the playlist's details as they are when asked, but slowly; adding a song
		// changes the playlist (and its snapshot) meanwhile.
		const inner = globalThis.fetch;
		let answerDetails!: () => void;
		const slow = new Promise<void>((resolve) => (answerDetails = resolve));
		vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
			const path = new URL(String(input)).pathname;
			if (init?.method === "POST" && path === "/v1/playlists/p1/items") {
				Object.assign(state, { songs: state.songs + 1, snapshot: "s2" });
				return new Response(JSON.stringify({ snapshot_id: "s2" }), { status: 201 });
			}
			const answer = inner(input, init);
			if (path === "/v1/playlists/p1") await slow;
			return answer;
		});
		const view = renderHook(() => usePlaylistItems("p1"), { wrapper });
		await waitFor(() => expect(view.result.current.data).toHaveLength(10));
		expect(view.result.current.isFetching).toBe(true);

		const song = view.result.current.data![3].track;
		const p1 = { id: "p1", name: "P1", description: "", images: [], owner: { id: "me", name: "Me" }, public: true, collaborative: false, trackCount: 10, uri: "spotify:playlist:p1", snapshotId: "s1" } satisfies Playlist;
		expect(await addToPlaylist(p1, song)).toBe(true);
		answerDetails();
		await waitFor(() => expect(view.result.current.isFetching).toBe(false));
		await new Promise((r) => setTimeout(r, 50));
		// The song just added stays on screen: the copy kept from before it isn't Spotify's playlist any more.
		expect(view.result.current.data).toHaveLength(11);
		view.unmount();
	});

	it("leaves out a song unliked here while Liked Songs downloads the first time", async () => {
		signedInAs("me");
		const state = { snapshot: "s1", songs: 0, liked: 130 };
		fakeLibrary(state);
		// The first page answers at once; the rest wait, so they're read after the change.
		const inner = globalThis.fetch;
		let releasePages!: () => void;
		const pages = new Promise<void>((resolve) => (releasePages = resolve));
		vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = new URL(String(input));
			if (init?.method === "DELETE" && url.pathname === "/v1/me/library") {
				// The newest song (t129) goes.
				state.liked -= 1;
				return new Response(null, { status: 200 });
			}
			if (url.pathname === "/v1/me/tracks" && url.searchParams.has("offset")) await pages;
			return inner(input, init);
		});
		const view = renderHook(() => useSavedTracks(), { wrapper });
		await waitFor(() => expect(view.result.current.progress.rows).toHaveLength(50));
		const newest = view.result.current.progress.rows[0].track;
		expect(newest.id).toBe("t129");
		setLiked(newest, false);
		await waitFor(() => expect(queryClient.getQueryData(likedKey("user", newest.uri))).toBe(false));
		await new Promise((r) => setTimeout(r, 20));
		releasePages();
		await waitFor(() => expect(view.result.current.data).toBeDefined());
		expect(view.result.current.data?.total).toBe(129);
		expect(view.result.current.data?.items.map((s) => s.track.id)).not.toContain("t129");
		expect(view.result.current.data?.items).toHaveLength(129);
		view.unmount();
	});

	it("keeps a song added here to a playlist downloading for the first time", async () => {
		signedInAs("me");
		const state = { snapshot: "s1", songs: 140, liked: 0 };
		fakeLibrary(state);
		// Its last page answers at once, the one before it only after the song is added.
		const inner = globalThis.fetch;
		let releasePage!: () => void;
		const page = new Promise<void>((resolve) => (releasePage = resolve));
		vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = new URL(String(input));
			if (init?.method === "POST" && url.pathname === "/v1/playlists/p1/items") {
				Object.assign(state, { songs: state.songs + 1, snapshot: "s2" });
				return new Response(JSON.stringify({ snapshot_id: "s2" }), { status: 201 });
			}
			if (url.pathname === "/v1/playlists/p1/items" && url.searchParams.get("offset") === "50") await page;
			return inner(input, init);
		});
		const view = renderHook(() => usePlaylistItems("p1"), { wrapper });
		await waitFor(() => expect(view.result.current.progress.rows).toHaveLength(50));
		await new Promise((r) => setTimeout(r, 20));
		const p1 = { id: "p1", name: "P1", description: "", images: [], owner: { id: "me", name: "Me" }, public: true, collaborative: false, trackCount: 140, uri: "spotify:playlist:p1", snapshotId: "s1" } satisfies Playlist;
		const song = { ...view.result.current.progress.rows[0].track, id: "t140", uri: "spotify:track:t140", name: "Song 140" };
		expect(await addToPlaylist(p1, song)).toBe(true);
		releasePage();
		await waitFor(() => expect(view.result.current.data).toBeDefined());
		expect(view.result.current.data).toHaveLength(141);
		expect(view.result.current.data?.at(-1)?.track.id).toBe("t140");
		view.unmount();
	});

	it("keeps nothing of the demo", async () => {
		enterDemo();
		const view = renderHook(() => useSavedTracks(), { wrapper });
		await waitFor(() => expect(view.result.current.data?.items.length).toBeGreaterThan(0), { timeout: 5_000 });
		view.unmount();
		const { openDB } = await import("idb");
		const d = await openDB("ss.library", 1, { upgrade: (db) => ["lists", "index"].forEach((s) => db.objectStoreNames.contains(s) || db.createObjectStore(s)) });
		expect(await d.count("lists")).toBe(0);
		d.close();
	});
});
