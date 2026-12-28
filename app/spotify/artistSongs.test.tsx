import { QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearLibraryCache, saveList } from "../library/cache";
import { setLiked } from "../library/liked";
import { useArtistSongs, useLikedHere } from "./artistSongs";
import { currentSession, LIBRARY_SCOPE, signOut, useAuth } from "./auth";
import { track } from "./normalize";
import { queryClient } from "./queries";
import type { Track } from "./types";

const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;

const raw = (id: string, name: string, ...artists: string[]) => ({
	id,
	type: "track",
	name,
	uri: `spotify:track:${id}`,
	duration_ms: 200_000,
	artists: artists.map((a) => ({ id: a, name: a, uri: `spotify:artist:${a}` })),
	album: { id: "al", name: "LP", uri: "spotify:album:al", images: [] },
});
const song = (id: string, name: string, ...artists: string[]): Track => track(raw(id, name, ...artists))!;

const asked: URL[] = [];
let found: unknown[] = [];

beforeEach(() => {
	asked.length = 0;
	found = [];
	useAuth.setState({
		status: "signed-in",
		tokens: { accessToken: "a", refreshToken: "r", expiresAt: Date.now() + 3_600_000, scope: `user-library-read ${LIBRARY_SCOPE}`, account: "me" },
		error: null,
		session: currentSession(),
	});
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: RequestInfo | URL) => {
			asked.push(new URL(String(input)));
			return new Response(JSON.stringify({ tracks: { items: found } }), { status: 200 });
		}),
	);
});

afterEach(async () => {
	queryClient.clear();
	signOut();
	await clearLibraryCache();
	vi.unstubAllGlobals();
});

describe("an artist's songs from Spotify's search", () => {
	it("are asked for once wanted, and leave out namesakes' and a song's second release", async () => {
		found = [raw("1", "Harbour", "mara"), null, raw("2", "Harbour", "other"), raw("3", "HARBOUR", "mara"), raw("4", "Ember", "other", "mara")];
		const { result, rerender } = renderHook(({ wanted }) => useArtistSongs({ id: "mara", name: "Mara Vale" }, wanted), { wrapper, initialProps: { wanted: false } });
		await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
		expect(asked).toEqual([]);

		rerender({ wanted: true });
		await waitFor(() => expect(result.current.data?.map((t) => t.id)).toEqual(["1", "4"]));
		expect(asked).toHaveLength(1);
		expect(Object.fromEntries(asked[0].searchParams)).toEqual({ q: 'artist:"Mara Vale"', type: "track", limit: "10" });
	});

	it("are searched for by names with quotes in them, or longer than a search can be", async () => {
		for (const [name, q] of [
			['"Weird Al" Yankovic', 'artist:"Weird Al Yankovic"'],
			["A".repeat(400), `artist:"${"A".repeat(200)}"`],
		]) {
			asked.length = 0;
			const { result, unmount } = renderHook(() => useArtistSongs({ id: name, name }, true), { wrapper });
			await waitFor(() => expect(result.current.isSuccess).toBe(true));
			expect(asked[0].searchParams.get("q")).toBe(q);
			unmount();
		}
	});
});

describe("an artist's songs you've liked", () => {
	const liked = [song("1", "Harbour", "mara"), song("2", "Elsewhere", "other"), song("3", "Ember", "other", "mara")];

	it("come from the copy kept on this device, without asking Spotify, and follow a like", async () => {
		await saveList("me", "liked", { version: null, total: 3, items: liked.map((t) => ({ addedAt: "2024-01-01T00:00:00Z", track: t })), playlist: null });
		const { result } = renderHook(() => useLikedHere("mara"), { wrapper });
		expect(result.current).toEqual({ songs: [], ready: false });
		await waitFor(() => expect(result.current.songs.map((t) => t.id)).toEqual(["1", "3"]));
		expect(asked).toEqual([]);

		act(() => setLiked(liked[0], false));
		await waitFor(() => expect(result.current.songs.map((t) => t.id)).toEqual(["3"]));
	});

	it("aren't said to be none while the copy is read again, on another artist's page later on", async () => {
		await saveList("me", "liked", { version: null, total: 3, items: liked.map((t) => ({ addedAt: "2024-01-01T00:00:00Z", track: t })), playlist: null });
		queryClient.setQueryData(["user", "liked-here"], true, { updatedAt: Date.now() - 3_600_000 });
		const { result } = renderHook(() => useLikedHere("mara"), { wrapper });
		expect(result.current).toEqual({ songs: [], ready: false });
		await waitFor(() => expect(result.current.songs).toHaveLength(2));
	});

	it("are none, and known to be, where Liked Songs never loaded", async () => {
		const { result } = renderHook(() => useLikedHere("mara"), { wrapper });
		await waitFor(() => expect(result.current.ready).toBe(true));
		expect(result.current.songs).toEqual([]);
		expect(asked).toEqual([]);
	});
});
