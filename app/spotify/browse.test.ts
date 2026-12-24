import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSettings } from "../settings/store";
import { followStoredSession, signOut, useAuth } from "./auth";
import {
	getAlbum,
	getArtistAlbums,
	getFollowedArtists,
	getPlaylistItems,
	getRecentlyPlayed,
	getTopArtists,
	getTopTracks,
	libraryContains,
	search,
} from "./endpoints";
import * as N from "./normalize";

const json = (body: unknown) =>
	new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

/** Answers each request by its path and query (relative to the API root). */
function answer(by: (path: string) => unknown) {
	const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
		const url = new URL(String(input));
		return json(by(url.pathname.replace(/^\/v1/, "") + url.search));
	});
	vi.stubGlobal("fetch", fetchMock);
	return fetchMock;
}

const rawTrack = (n: number) => ({
	id: `t${n}`,
	type: "track",
	name: `Track ${n}`,
	uri: `spotify:track:t${n}`,
	duration_ms: 1000,
	track_number: n,
	artists: [{ id: "a1", name: "Artist" }],
});

beforeEach(() => {
	useSettings.setState({ clientId: "0123456789abcdef0123456789abcdef" });
	useAuth.setState({
		status: "signed-in",
		tokens: { accessToken: "a", refreshToken: "r", expiresAt: Date.now() + 3_600_000, scope: "" },
		error: null,
	});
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
						tracks: {
							items: Array.from({ length: 50 }, (_, i) => rawTrack(i + 1)),
							next: "https://api.spotify.com/v1/albums/box/tracks?offset=50&limit=50",
							total: 80,
						},
					},
		);
		const album = await getAlbum("box");
		expect(album.tracks).toHaveLength(80);
		expect(album.tracks[79]).toMatchObject({
			name: "Track 80",
			trackNumber: 80,
			album: { id: "box", name: "Box set" },
		});
		expect(fetchMock).toHaveBeenCalledTimes(2);
	});

	it("asks for the rest in tens when Spotify refuses the page size of its own link", async () => {
		const asked: string[] = [];
		vi.stubGlobal(
			"fetch",
			vi.fn(async (input: RequestInfo | URL) => {
				const url = new URL(String(input));
				asked.push(url.search);
				if (url.pathname.endsWith("/tracks") && url.searchParams.get("limit") !== "10") {
					return new Response(JSON.stringify({ error: { status: 400, message: "Invalid limit" } }), { status: 400 });
				}
				if (url.pathname.endsWith("/tracks")) return json({ items: [rawTrack(51)], next: null });
				return json({
					id: "box",
					name: "Box set",
					tracks: {
						items: Array.from({ length: 50 }, (_, i) => rawTrack(i + 1)),
						next: "https://api.spotify.com/v1/albums/box/tracks?offset=50&limit=50",
					},
				});
			}),
		);
		expect((await getAlbum("box")).tracks).toHaveLength(51);
		expect(asked).toEqual(["", "?offset=50&limit=50", "?offset=50&limit=10"]);
	});
});

describe("lists Spotify sends with holes in them", () => {
	it("leaves out null entries and reads anything but a list as empty, in every list", async () => {
		const mangled = { items: [null, rawTrack(1), null] };
		answer((path) => {
			if (path.startsWith("/me/top/artists")) return { items: [null, { id: "a1", name: "One" }] };
			if (path.startsWith("/me/top/tracks")) return { items: "not a list" };
			if (path.startsWith("/me/player/recently-played"))
				return { items: [null, { track: rawTrack(1), played_at: "2026-01-01T00:00:00Z" }] };
			if (path.startsWith("/me/following"))
				return { artists: { items: [null, { id: "a2", name: "Two" }], next: null } };
			return { tracks: mangled, artists: { items: { 0: "x" } }, albums: null, playlists: { items: [null] } };
		});
		expect((await getTopArtists("short_term")).map((a) => a.name)).toEqual(["One"]);
		expect(await getTopTracks("short_term")).toEqual([]);
		expect(await getRecentlyPlayed()).toHaveLength(1);
		expect((await getFollowedArtists()).map((a) => a.name)).toEqual(["Two"]);
		expect(await search("x")).toMatchObject({ tracks: [{ id: "t1" }], artists: [], albums: [], playlists: [] });
	});

	it("cuts a pasted paragraph to the longest search Spotify takes, instead of being refused", async () => {
		const fetchMock = answer(() => ({}));
		await search("a long paragraph ".repeat(40));
		const asked = new URL(String(fetchMock.mock.calls[0][0])).searchParams.get("q");
		expect(asked).toHaveLength(250);
	});
});

describe("normalisers against hostile JSON", () => {
	const junk: unknown[] = [
		null,
		undefined,
		0,
		-1,
		Number.NaN,
		"",
		"x".repeat(100_000),
		[],
		{},
		[null],
		{ length: 3 },
		true,
	];
	const nested = (v: unknown) => ({
		id: v,
		name: v,
		uri: v,
		type: v,
		images: [v, { url: v, width: v }],
		artists: [v, { id: v, name: v }],
		album: v,
		genres: [v, "rock", "rock"],
		tracks: { items: [v, {}], total: v },
		items: v,
		owner: v,
		show: v,
		release_date: v,
		duration_ms: v,
		followers: v,
		played_at: v,
		track: v,
		item: v,
	});

	it("never throws, and gives every field the type the UI expects", () => {
		for (const v of [...junk, ...junk.map(nested)]) {
			const t = N.track(v);
			if (t) {
				expect(typeof t.name).toBe("string");
				expect(t.artists.every((a) => typeof a.name === "string")).toBe(true);
				expect(t.album.images.every((img) => typeof img.url === "string")).toBe(true);
				expect(Number.isFinite(t.durationMs)).toBe(true);
			}
			const a = N.artist(v);
			expect(a.genres.every((g) => typeof g === "string" && g)).toBe(true);
			expect(new Set(a.genres).size).toBe(a.genres.length);
			const al = N.album(v);
			expect(al.tracks.every((x) => typeof x.id === "string")).toBe(true);
			expect(al.artists.every((x) => typeof x.name === "string")).toBe(true);
			expect(typeof N.playlist(v).name).toBe("string");
			expect(typeof N.user(v).displayName).toBe("string");
			N.playlistItem(v);
			N.recentPlay(v);
			N.device(v);
			N.playbackState(v);
			N.queue(v);
		}
	});

	it("leaves out a recent play whose time isn't a date", () => {
		const track = { id: "t", name: "T", artists: [{ id: "a", name: "A" }] };
		expect(N.recentPlay({ track, played_at: "2026-12-01T10:00:00Z" })?.playedAt).toBe("2026-12-01T10:00:00Z");
		expect(N.recentPlay({ track, played_at: "yesterday" })).toBeNull();
		expect(N.recentPlay({ track, played_at: "" })).toBeNull();
	});

	it("leaves out artists that are null instead of naming them Unknown artist", () => {
		expect(
			N.track({ id: "t", name: "T", artists: [null, { id: "a", name: "A" }] })?.artists.map((a) => a.name),
		).toEqual(["A"]);
	});
});

describe("a session that ends between one request and the next", () => {
	/** Another account signs in (in another tab) while the first request is out. */
	function switchAccounts() {
		localStorage.setItem(
			"ss.auth",
			JSON.stringify({
				accessToken: "b",
				refreshToken: "rb",
				expiresAt: Date.now() + 3_600_000,
				scope: "",
				login: "other",
			}),
		);
		followStoredSession();
	}

	/** Answers the first request (switching accounts as it does), then whatever `by` says. */
	function firstSwitches(first: () => Response, by: (path: string) => unknown = () => ({ items: [], next: null })) {
		const tokens: string[] = [];
		vi.stubGlobal(
			"fetch",
			vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
				tokens.push(String((init?.headers as Record<string, string>)?.Authorization));
				if (tokens.length === 1) {
					switchAccounts();
					return first();
				}
				const url = new URL(String(input));
				return json(by(url.pathname.replace(/^\/v1/, "") + url.search));
			}),
		);
		return tokens;
	}

	const refused = (status: number, message: string) =>
		new Response(JSON.stringify({ error: { status, message } }), { status });

	it("asks for no more of an album's tracks under the next account", async () => {
		const tokens = firstSwitches(() =>
			json({
				id: "box",
				name: "Box set",
				tracks: { items: [rawTrack(1)], next: "https://api.spotify.com/v1/albums/box/tracks?offset=1&limit=1" },
			}),
		);
		await expect(getAlbum("box")).rejects.toMatchObject({ code: "cancelled" });
		expect(tokens).toEqual(["Bearer a"]);
	});

	it("asks for no smaller page of an artist's albums under the next account", async () => {
		const tokens = firstSwitches(() => refused(400, "Invalid limit"));
		await expect(getArtistAlbums("a1")).rejects.toMatchObject({ code: "cancelled" });
		expect(tokens).toEqual(["Bearer a"]);
	});

	it("asks for no more followed artists under the next account", async () => {
		const tokens = firstSwitches(() =>
			json({
				artists: {
					items: [{ id: "a1", name: "One" }],
					next: "https://api.spotify.com/v1/me/following?type=artist&after=a1",
					cursors: { after: "a1" },
				},
			}),
		);
		await expect(getFollowedArtists()).rejects.toMatchObject({ code: "cancelled" });
		expect(tokens).toEqual(["Bearer a"]);
	});

	it("tries no legacy playlist path under the next account", async () => {
		const tokens = firstSwitches(() => refused(404, "Service not found"));
		await expect(getPlaylistItems("p1")).rejects.toMatchObject({ code: "cancelled" });
		expect(tokens).toEqual(["Bearer a"]);
	});

	it("checks no further batch of songs under the next account", async () => {
		const uris = Array.from({ length: 41 }, (_, i) => `spotify:track:t${i}`);
		const tokens = firstSwitches(
			() => json(uris.slice(0, 40).map(() => true)),
			() => [true],
		);
		await expect(libraryContains(uris)).rejects.toMatchObject({ code: "cancelled" });
		expect(tokens).toEqual(["Bearer a"]);
	});
});
