import { onlineManager, QueryClient, QueryClientProvider, QueryObserver } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { addToPlaylist } from "../library/addToPlaylist";
import { setLiked } from "../library/liked";
import { clearLibraryCache, closeLibraryCacheForTests, readList } from "../library/cache";
import { AuthError, currentSession, enterDemo, signOut, useAuth } from "./auth";
import { SpotifyError } from "./client";
import { getArtistAlbums, getMyPlaylists, getTopArtists } from "./endpoints";
import { askRecentlyPlayed, forgetAnswers, likedKey, queryClient, useAlbum, useArtist, useListedAlbum, useMe, usePlaylist, usePlaylistItems, useSavedAlbums, useSavedTracks, useTopArtists } from "./queries";
import { takeTurn } from "./pace";
import type { Playlist } from "./types";

afterEach(() => signOut());

describe("queryClient", () => {
	it("doesn't retry what the client already gave up on, only a lost connection", () => {
		const retry = queryClient.getDefaultOptions().queries?.retry;
		if (typeof retry !== "function") throw new Error("expected a retry function");
		expect(retry(0, new SpotifyError("API rate limit exceeded", 429, "rate_limited"))).toBe(false);
		// The client has already asked three times.
		expect(retry(0, new SpotifyError("Bad gateway", 502, "server"))).toBe(false);
		expect(retry(0, new SpotifyError("Invalid limit", 400, "bad_request"))).toBe(false);
		// The client doesn't retry a deadline that passed.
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

describe("forgetAnswers", () => {
	it("asks again for what is on screen as another account signs in, with nothing of the last one's left meanwhile", async () => {
		enterDemo();
		const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
		const top = renderHook(() => useTopArtists("short_term"), { wrapper }).result;
		const liked = renderHook(() => useSavedTracks(), { wrapper }).result;
		await waitFor(() => expect([top.current.isSuccess, liked.current.isSuccess]).toEqual([true, true]));
		const first = top.current.data;
		await queryClient.fetchQuery({ queryKey: ["demo", "elsewhere"], queryFn: () => "theirs" });

		act(() => {
			// A new session with the same status.
			enterDemo();
			forgetAnswers();
		});
		await waitFor(() => expect(top.current.data).toBeUndefined());
		expect(liked.current).toMatchObject({ data: undefined, progress: { loaded: 0, rows: [] } });
		expect(queryClient.getQueryData(["demo", "elsewhere"])).toBeUndefined();
		await waitFor(() => expect(top.current.data).toEqual(first));
		queryClient.clear();
	});

	it("still reaches what a page shows without asking for it, as an artist's page does with Liked Songs", () => {
		enterDemo();
		queryClient.setQueryData(["demo", "idle"], "theirs");
		const shown = new QueryObserver(queryClient, { queryKey: ["demo", "idle"], queryFn: () => "yours", enabled: false });
		const unsubscribe = shown.subscribe(() => undefined);
		forgetAnswers();
		expect(shown.getCurrentResult().data).toBeUndefined();
		queryClient.setQueryData(["demo", "idle"], "yours");
		expect(shown.getCurrentResult().data).toBe("yours");
		unsubscribe();
		queryClient.clear();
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

/** Playlist `p1`, with `songs` songs at `snapshot`, and Liked Songs. `hold` keeps answers to a path waiting. */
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

/** Nothing in memory, and the database opened afresh. */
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
		// Shown while Spotify is still being asked.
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
		// Never part of either while the new one downloads.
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
		// Liked in Spotify's app.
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
		// The check starts again after the like, and reads the kept copy with it.
		await waitFor(() => expect(spotify.asked).toEqual(["/me/tracks", "/me/tracks"]));
		spotify.release("/me/tracks");
		await waitFor(() => expect(view.result.current.isFetching).toBe(false));
		expect(view.result.current.data?.items).toHaveLength(131);
		expect(view.result.current.data?.items[0].track.id).toBe("t130");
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

		// Until Spotify says who signed in, nothing kept is read; then the previous account's lists go.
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
		// Spotify answers the details as they were when asked, but slowly.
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
		expect(view.result.current.data).toHaveLength(11);
		view.unmount();
	});

	it("leaves out a song unliked here while Liked Songs downloads the first time", async () => {
		signedInAs("me");
		const state = { snapshot: "s1", songs: 0, liked: 130 };
		fakeLibrary(state);
		// Only the first page answers at once, so the rest are read after the change.
		const inner = globalThis.fetch;
		let releasePages!: () => void;
		const pages = new Promise<void>((resolve) => (releasePages = resolve));
		vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = new URL(String(input));
			if (init?.method === "DELETE" && url.pathname === "/v1/me/library") {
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

	describe("of what hardly changes", () => {
		/** Answers the paths in `answers`; one that is null isn't there, "refused" is a long rate limit. A promise is waited for. */
		function fakeSpotify(answers: Record<string, unknown>) {
			const asked: string[] = [];
			vi.stubGlobal(
				"fetch",
				vi.fn(async (input: RequestInfo | URL) => {
					const path = new URL(String(input)).pathname.replace("/v1", "");
					asked.push(path);
					const answer = await answers[path];
					if (answer === "refused") return new Response("", { status: 429, headers: { "Retry-After": "3600" } });
					if (answer === null) return new Response(JSON.stringify({ error: { status: 404, message: "Not found" } }), { status: 404 });
					return new Response(JSON.stringify(answer), { status: 200 });
				}),
			);
			return asked;
		}
		const artist = (name: string) => ({ id: name, name, uri: `spotify:artist:${name}`, images: [], genres: [] });
		const topPath = "/me/top/artists";
		const kept = async (list: Parameters<typeof readList>[1]) => waitFor(async () => expect(await readList("me", list)).toBeDefined());
		/** As if it had been kept that long ago. */
		const ageBy = async (list: string, ms: number) => {
			const { openDB } = await import("idb");
			const d = await openDB("ss.library", 1);
			const index = (await d.get("index", ["me", list])) as { savedAt: number };
			await d.put("index", { ...index, savedAt: index.savedAt - ms }, ["me", list]);
			d.close();
		};
		const HOUR = 3_600_000;

		it("shows your top artists at the next start without asking for them again", async () => {
			signedInAs("me");
			const asked = fakeSpotify({ [topPath]: { items: [artist("Mara")] } });
			const first = renderHook(() => useTopArtists("short_term"), { wrapper });
			await waitFor(() => expect(first.result.current.data).toHaveLength(1));
			first.unmount();
			await kept("top-artists:short_term");

			await restart();
			asked.length = 0;
			const again = renderHook(() => useTopArtists("short_term"), { wrapper });
			await waitFor(() => expect(again.result.current.isFetched).toBe(true));
			expect(again.result.current.data?.[0].name).toBe("Mara");
			expect(asked).toEqual([]);
			// Another period is another list.
			const longer = renderHook(() => useTopArtists("long_term"), { wrapper });
			await waitFor(() => expect(longer.result.current.isSuccess).toBe(true));
			expect(asked).toEqual([topPath]);
		});

		it("shows an older copy while it asks for them, and takes the answer", async () => {
			signedInAs("me");
			const answers: Record<string, unknown> = { [topPath]: { items: [artist("Mara")] } };
			fakeSpotify(answers);
			renderHook(() => useTopArtists("short_term"), { wrapper }).unmount();
			await kept("top-artists:short_term");
			await ageBy("top-artists:short_term", 4 * HOUR);

			await restart();
			let answer: (body: unknown) => void = () => undefined;
			answers[topPath] = new Promise((resolve) => (answer = resolve));
			const again = renderHook(() => useTopArtists("short_term"), { wrapper });
			await waitFor(() => expect(again.result.current.data?.[0].name).toBe("Mara"));
			expect(again.result.current.isFetching).toBe(true);
			answer({ items: [artist("Old Pines"), artist("Mara")] });
			await waitFor(() => expect(again.result.current.data?.[0].name).toBe("Old Pines"));
		});

		it("still shows them, with the error, when Spotify can't be asked, unless they are weeks old", async () => {
			signedInAs("me");
			const answers: Record<string, unknown> = { "/me/albums": { items: [{ added_at: "2024-01-01T00:00:00Z", album: { id: "al", name: "Tides", images: [], artists: [] } }], total: 1, next: null } };
			fakeSpotify(answers);
			renderHook(() => useSavedAlbums(), { wrapper }).unmount();
			await kept("saved-albums");

			await restart();
			answers["/me/albums"] = "refused";
			const refused = renderHook(() => useSavedAlbums(), { wrapper });
			await waitFor(() => expect(refused.result.current.isError).toBe(true));
			expect(refused.result.current.data?.[0].album.name).toBe("Tides");
			refused.unmount();

			await ageBy("saved-albums", 15 * 24 * HOUR);
			await restart();
			const old = renderHook(() => useSavedAlbums(), { wrapper });
			await waitFor(() => expect(old.result.current.isError).toBe(true));
			expect(old.result.current.data).toBeUndefined();
		});

		it("forgets an album Spotify no longer has", async () => {
			signedInAs("me");
			const answers: Record<string, unknown> = { "/albums/al": { id: "al", name: "Tides", images: [], artists: [], tracks: { items: [], total: 0 } } };
			fakeSpotify(answers);
			renderHook(() => useAlbum("al"), { wrapper }).unmount();
			await kept("album:al");
			await ageBy("album:al", 8 * 24 * HOUR);
			await restart();
			answers["/albums/al"] = null;
			const gone = renderHook(() => useAlbum("al"), { wrapper });
			await waitFor(() => expect(gone.result.current.isError).toBe(true));
			await waitFor(async () => expect(await readList("me", "album:al")).toBeUndefined());
		});

		it("asks nothing for a session that ended while the kept copy was read", async () => {
			signedInAs("me");
			const asked = fakeSpotify({ [topPath]: { items: [artist("Mara")] } });
			const view = renderHook(() => useTopArtists("short_term"), { wrapper });
			view.unmount();
			signOut();
			signedInAs("someone else");
			await new Promise((r) => setTimeout(r, 50));
			expect(asked).toEqual([]);
		});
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

describe("recently played, which the page and the history sync both ask for as the app starts", () => {
	afterEach(() => vi.unstubAllGlobals());

	it("is asked for once by the two of them, and again by either later", async () => {
		signedInAs("me");
		const fetchMock = vi.fn(async () => new Response(JSON.stringify({ items: [] }), { status: 200 }));
		vi.stubGlobal("fetch", fetchMock);
		await Promise.all([askRecentlyPlayed("sync"), askRecentlyPlayed("page")]);
		expect(fetchMock).toHaveBeenCalledTimes(1);
		// "Save new plays now" gets new plays.
		await askRecentlyPlayed("sync");
		await askRecentlyPlayed("sync");
		expect(fetchMock).toHaveBeenCalledTimes(3);
	});

	it("isn't shared with the next session", async () => {
		signedInAs("me");
		const fetchMock = vi.fn(async () => new Response(JSON.stringify({ items: [] }), { status: 200 }));
		vi.stubGlobal("fetch", fetchMock);
		await askRecentlyPlayed("page");
		signOut();
		signedInAs("someone else");
		await askRecentlyPlayed("sync");
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});
});

describe("what couldn't be loaded", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		queryClient.clear();
	});

	it("loads by itself once Spotify accepts requests again, unless Spotify meant its refusal", async () => {
		signedInAs("me");
		const refusal = new SpotifyError("API rate limit exceeded", 429, "rate_limited", 0);
		const failing = [refusal, new SpotifyError("Can't reach Spotify.", 0, "network"), new SpotifyError("Bad gateway", 502, "server"), new AuthError("Can't reach Spotify.", "network"), new SpotifyError("Forbidden", 403, "forbidden")].map((error, i) => {
			const queryFn = vi.fn().mockRejectedValueOnce(error).mockResolvedValue("loaded");
			const observer = new QueryObserver(queryClient, { queryKey: ["user", "failing", i], queryFn, retry: false });
			return { observer, stop: observer.subscribe(() => undefined) };
		});
		const shown = () => failing.map(({ observer }) => observer.getCurrentResult().data ?? observer.getCurrentResult().status);
		await waitFor(() => expect(shown()).toEqual(["error", "error", "error", "error", "error"]));
		const refused = await takeTurn("now", currentSession());
		refused.refused(refusal);
		refused.over();
		const accepted = await takeTurn("now", currentSession());
		accepted.accepted();
		accepted.over();
		await waitFor(() => expect(shown()).toEqual(["loaded", "loaded", "loaded", "loaded", "error"]));
		failing.forEach(({ stop }) => stop());
	});
});
