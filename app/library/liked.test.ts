import { QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useToasts } from "../lib/notify";
import { useSettings } from "../settings/store";
import { LIBRARY_SCOPE, signOut, useAuth } from "../spotify/auth";
import { closeConsent, useConsent } from "../spotify/consent";
import { likedKey, queryClient } from "../spotify/queries";
import type { SavedTrack, Track } from "../spotify/types";
import { clearLibraryCache, readList, saveList } from "./cache";
import { canLike, setLiked, useLiked } from "./liked";

const song = (id: string, extra: Partial<Track> = {}): Track => ({
	id,
	kind: "track",
	name: `Song ${id}`,
	uri: `spotify:track:${id}`,
	durationMs: 200_000,
	explicit: false,
	popularity: null,
	previewUrl: null,
	artists: [{ id: "a1", name: "Artist", uri: "spotify:artist:a1" }],
	album: {
		id: "al1",
		name: "Album",
		uri: "spotify:album:al1",
		images: [],
		albumType: "album",
		releaseDate: null,
		releaseYear: null,
		artists: [],
	},
	trackNumber: 1,
	isLocal: false,
	url: `https://open.spotify.com/track/${id}`,
	...extra,
});

function signIn(scope = `user-library-read ${LIBRARY_SCOPE}`) {
	useAuth.setState({
		status: "signed-in",
		tokens: { accessToken: "a", refreshToken: "r", expiresAt: Date.now() + 3_600_000, scope },
		error: null,
	});
}

/** Library writes the test answers one by one. */
function controlledFetch() {
	const requests: { method: string; uris: string[]; answer: (r: Response) => void }[] = [];
	vi.stubGlobal(
		"fetch",
		vi.fn(
			(input: RequestInfo | URL, init?: RequestInit) =>
				new Promise<Response>((answer) => {
					const url = new URL(String(input));
					requests.push({
						method: init?.method ?? "GET",
						uris: url.searchParams.get("uris")?.split(",") ?? [],
						answer,
					});
				}),
		),
	);
	return requests;
}

const ok = () => new Response(null, { status: 200 });
const fail = (status: number, message: string) =>
	new Response(JSON.stringify({ error: { status, message } }), {
		status,
		headers: { "Content-Type": "application/json" },
	});
const flush = () => new Promise((r) => setTimeout(r, 0));
const cached = (uri: string) => queryClient.getQueryData<boolean>(likedKey("user", uri));
const toasts = () => useToasts.getState().toasts.map((t) => `${t.tone}: ${t.title}`);

beforeEach(() => {
	useSettings.setState({ clientId: "0123456789abcdef0123456789abcdef" });
	signIn();
});
afterEach(() => {
	vi.unstubAllGlobals();
	signOut();
	queryClient.clear();
	closeConsent();
	useToasts.setState({ toasts: [] });
});

describe("liking songs", () => {
	it("only songs can be liked: not episodes or local files", () => {
		expect(canLike(song("x1"))).toBe(true);
		expect(canLike(song("x1", { kind: "episode", uri: "spotify:episode:x1" }))).toBe(false);
		expect(canLike(song("x1", { isLocal: true, uri: "spotify:local:a:b:c:1" }))).toBe(false);
		expect(canLike(null)).toBe(false);
	});

	it("shows the heart at once, then tells Spotify and confirms", async () => {
		const requests = controlledFetch();
		const track = song("s1");
		queryClient.setQueryData(likedKey("user", track.uri), false);
		setLiked(track, true);
		expect(cached(track.uri)).toBe(true);
		await flush();
		expect(requests.map((r) => [r.method, r.uris])).toEqual([["PUT", [track.uri]]]);
		requests[0].answer(ok());
		await vi.waitFor(() => expect(toasts()).toEqual(["success: Saved to Liked Songs"]));
		expect(cached(track.uri)).toBe(true);
	});

	it("a check still on its way when the heart is pressed doesn't undo it", async () => {
		const requests = controlledFetch();
		const track = song("s10");
		const { result } = renderHook(() => useLiked(track), {
			wrapper: ({ children }) => createElement(QueryClientProvider, { client: queryClient }, children),
		});
		await flush();
		act(() => result.current.toggle());
		await flush();
		expect(requests.map((r) => r.method)).toEqual(["GET", "PUT"]);
		await act(async () => {
			requests[0].answer(new Response("[false]", { status: 200 }));
			await flush();
		});
		expect(result.current.liked).toBe(true);
		requests[1].answer(ok());
		await vi.waitFor(() => expect(toasts()).toEqual(["success: Saved to Liked Songs"]));
		expect(result.current.liked).toBe(true);
	});

	it("shows what is known without asking, and a like at once, for a song only expected to play", async () => {
		const requests = controlledFetch();
		const [known, unknown] = [song("s11"), song("s12")];
		queryClient.setQueryData(likedKey("user", known.uri), true);
		const { result, rerender } = renderHook(({ track }) => useLiked(track, { ask: false }), {
			initialProps: { track: known },
			wrapper: ({ children }) => createElement(QueryClientProvider, { client: queryClient }, children),
		});
		expect(result.current).toMatchObject({ liked: true, checking: false });
		rerender({ track: unknown });
		await flush();
		expect(requests).toEqual([]);
		await act(async () => {
			result.current.toggle();
			await flush();
		});
		expect(result.current.liked).toBe(true);
		expect(requests.map((r) => r.method)).toEqual(["PUT"]);
		requests[0].answer(ok());
		await vi.waitFor(() => expect(toasts()).toEqual(["success: Saved to Liked Songs"]));
	});

	it("quick clicks each count, though they come before the heart is drawn again", async () => {
		const requests = controlledFetch();
		const track = song("s9");
		queryClient.setQueryData(likedKey("user", track.uri), true);
		const { result } = renderHook(() => useLiked(track), {
			wrapper: ({ children }) => createElement(QueryClientProvider, { client: queryClient }, children),
		});
		act(() => {
			for (let i = 0; i < 4; i++) result.current.toggle();
		});
		await flush();
		requests[0].answer(ok());
		await vi.waitFor(() => expect(requests.map((r) => r.method)).toEqual(["DELETE", "PUT"]));
		requests[1].answer(ok());
		await vi.waitFor(() => expect(result.current.liked).toBe(true));
	});

	it("sends one change at a time, and only what's still wanted", async () => {
		const requests = controlledFetch();
		const track = song("s2");
		queryClient.setQueryData(likedKey("user", track.uri), false);
		setLiked(track, true);
		setLiked(track, false);
		await flush();
		expect(requests).toHaveLength(1);
		requests[0].answer(ok());
		await vi.waitFor(() => expect(requests).toHaveLength(2));
		expect(requests[1].method).toBe("DELETE");
		setLiked(track, true);
		requests[1].answer(ok());
		await vi.waitFor(() => expect(requests).toHaveLength(3));
		expect(requests[2].method).toBe("PUT");
		requests[2].answer(ok());
		await vi.waitFor(() => expect(toasts()).toEqual(["success: Saved to Liked Songs"]));
		expect(cached(track.uri)).toBe(true);

		const other = song("s3");
		queryClient.setQueryData(likedKey("user", other.uri), false);
		setLiked(other, true);
		setLiked(other, false);
		setLiked(other, true);
		await flush();
		requests[3].answer(ok());
		await vi.waitFor(() => expect(toasts()).toHaveLength(2));
		expect(requests).toHaveLength(4);
	});

	it("goes back to what Spotify has when it refuses, and says why", async () => {
		const requests = controlledFetch();
		const track = song("s4");
		queryClient.setQueryData(likedKey("user", track.uri), true);
		setLiked(track, false);
		expect(cached(track.uri)).toBe(false);
		await flush();
		requests[0].answer(fail(500, "Something broke"));
		await vi.waitFor(() => expect(cached(track.uri)).toBe(true));
		expect(toasts()).toEqual(["error: Couldn't remove from Liked Songs"]);

		// Dismissed, or the same message again would only restart the one showing.
		useToasts.getState().dismiss(useToasts.getState().toasts[0].id);
		setLiked(track, false);
		setLiked(track, true);
		await flush();
		requests[1].answer(fail(500, "Something broke"));
		await vi.waitFor(() => expect(toasts()).toHaveLength(1));
		expect(toasts()[0]).toBe("error: Couldn't remove from Liked Songs");
		expect(cached(track.uri)).toBe(true);
	});

	it("asks to sign in again instead of trying without the permission", async () => {
		const requests = controlledFetch();
		signIn("user-library-read user-top-read");
		setLiked(song("s5"), true);
		await flush();
		expect(requests).toHaveLength(0);
		expect(useConsent.getState().feature).toBe("like");
		expect(cached("spotify:track:s5")).toBeUndefined();
	});

	it("asks too when Spotify answers that the permission is missing, and undoes the heart", async () => {
		const requests = controlledFetch();
		signIn("");
		const track = song("s6");
		queryClient.setQueryData(likedKey("user", track.uri), false);
		setLiked(track, true);
		await flush();
		requests[0].answer(fail(403, "Insufficient client scope"));
		await vi.waitFor(() => expect(useConsent.getState().feature).toBe("like"));
		expect(cached(track.uri)).toBe(false);
		expect(toasts()).toEqual([]);
	});

	it("keeps a loaded Liked Songs list and its count in step", async () => {
		const requests = controlledFetch();
		const kept = song("k1");
		const track = song("s7");
		const list = (items: SavedTrack[]) => ({ items, total: items.length });
		// An hour old, so still for the Library to check with Spotify.
		const anHourAgo = Date.now() - 3_600_000;
		queryClient.setQueryData(["user", "saved-tracks"], list([{ addedAt: "2024-01-01T00:00:00Z", track: kept }]), { updatedAt: anHourAgo });
		setLiked(track, true);
		await flush();
		requests[0].answer(ok());
		await vi.waitFor(() =>
			expect(queryClient.getQueryData<{ total: number }>(["user", "saved-tracks"])?.total).toBe(2),
		);
		expect(queryClient.getQueryState(["user", "saved-tracks"])?.dataUpdatedAt).toBe(anHourAgo);
		const after = queryClient.getQueryData<{ items: SavedTrack[] }>(["user", "saved-tracks"])!;
		expect(after.items.map((s) => s.track.id)).toEqual(["s7", "k1"]);

		setLiked(kept, false);
		await flush();
		requests[1].answer(ok());
		await vi.waitFor(() =>
			expect(queryClient.getQueryData<{ total: number }>(["user", "saved-tracks"])?.total).toBe(1),
		);
		expect(
			queryClient.getQueryData<{ items: SavedTrack[] }>(["user", "saved-tracks"])!.items.map((s) => s.track.id),
		).toEqual(["s7"]);
	});

	it("keeps the copy of Liked Songs kept on this device in step, so it still matches Spotify's", async () => {
		useAuth.setState({ tokens: { ...useAuth.getState().tokens!, account: "me" } });
		const requests = controlledFetch();
		const kept = song("k1");
		await saveList("me", "liked", { version: null, total: 1, items: [{ addedAt: "2024-01-01T00:00:00Z", track: kept }], playlist: null });
		const track = song("s9");
		setLiked(track, true);
		await flush();
		requests[0].answer(ok());
		await vi.waitFor(async () => expect((await readList("me", "liked"))?.items.map((i) => i.track.id)).toEqual(["s9", "k1"]));
		expect((await readList("me", "liked"))?.total).toBe(2);
		setLiked(kept, false);
		await flush();
		requests[1].answer(ok());
		await vi.waitFor(async () => expect((await readList("me", "liked"))?.items.map((i) => i.track.id)).toEqual(["s9"]));
		expect((await readList("me", "liked"))?.total).toBe(1);
		await clearLibraryCache();
	});

	it("drops an answer that arrives after the session changed", async () => {
		const requests = controlledFetch();
		const track = song("s8");
		setLiked(track, true);
		await flush();
		signOut();
		queryClient.clear();
		signIn();
		requests[0].answer(ok());
		await flush();
		await flush();
		expect(cached(track.uri)).toBeUndefined();
		expect(toasts()).toEqual([]);
	});
});
