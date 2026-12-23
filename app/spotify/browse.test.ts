import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSettings } from "../settings/store";
import { signOut, useAuth } from "./auth";
import { getAlbum } from "./endpoints";

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

/** Answers each request by its path and query (relative to the API root). */
function answer(by: (path: string) => unknown) {
	const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
		const url = new URL(String(input));
		return json(by(url.pathname.replace(/^\/v1/, "") + url.search));
	});
	vi.stubGlobal("fetch", fetchMock);
	return fetchMock;
}

const rawTrack = (n: number) => ({ id: `t${n}`, type: "track", name: `Track ${n}`, uri: `spotify:track:t${n}`, duration_ms: 1000, track_number: n, artists: [{ id: "a1", name: "Artist" }] });

beforeEach(() => {
	useSettings.setState({ clientId: "0123456789abcdef0123456789abcdef" });
	useAuth.setState({ status: "signed-in", tokens: { accessToken: "a", refreshToken: "r", expiresAt: Date.now() + 3_600_000, scope: "" }, error: null });
});
afterEach(() => {
	vi.unstubAllGlobals();
	signOut();
});

describe("albums", () => {
	it("pages the tracks of an album longer than the 50 its object carries", async () => {
		const fetchMock = answer((path) =>
			path.startsWith("/albums/box/tracks")
				? { items: Array.from({ length: 30 }, (_, i) => rawTrack(51 + i)), next: null, total: 80 }
				: {
						id: "box",
						name: "Box set",
						images: [],
						tracks: { items: Array.from({ length: 50 }, (_, i) => rawTrack(i + 1)), next: "https://api.spotify.com/v1/albums/box/tracks?offset=50&limit=50", total: 80 },
					},
		);
		const album = await getAlbum("box");
		expect(album.tracks).toHaveLength(80);
		expect(album.tracks[79]).toMatchObject({ name: "Track 80", trackNumber: 80, album: { id: "box", name: "Box set" } });
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});
});
