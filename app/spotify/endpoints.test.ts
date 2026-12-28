import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSettings } from "../settings/store";
import { enterDemo, followStoredSession, signOut, useAuth } from "./auth";
import { SpotifyError } from "./client";
import {
	addPlaylistItems,
	createPlaylist,
	getAlbum,
	getArtistAlbums,
	getFollowedArtists,
	getPlaylistItems,
	getRecentlyPlayed,
	getTopArtists,
	getTopTracks,
	libraryContains,
	removeFromLibrary,
	saveToLibrary,
	search,
} from "./endpoints";

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const refused = (status: number, message: string) => json({ error: { status, message } }, status);

/** Answers each request by its path and query. */
function answer(by: (path: string) => unknown) {
	const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
		const url = new URL(String(input));
		return json(by(url.pathname.replace(/^\/v1/, "") + url.search));
	});
	vi.stubGlobal("fetch", fetchMock);
	return fetchMock;
}

interface Call {
	method: string;
	path: string;
	/** From the query string. */
	uris?: string[];
	body?: unknown;
}

function recordFetch(answerWith: (call: Call) => Response) {
	const calls: Call[] = [];
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
			const url = new URL(String(input));
			const call = {
				method: init?.method ?? "GET",
				path: url.pathname.replace(/^\/v1/, ""),
				uris: url.searchParams.get("uris")?.split(","),
				body: init?.body ? JSON.parse(String(init.body)) : undefined,
			};
			calls.push(call);
			return answerWith(call);
		}),
	);
	return calls;
}

const uris = (n: number) => Array.from({ length: n }, (_, i) => `spotify:track:t${i}`);

const playlistJson = (id: string, name: string) => ({
	id,
	name,
	description: "",
	public: false,
	collaborative: false,
	uri: `spotify:playlist:${id}`,
	images: [],
	owner: { id: "me", display_name: "Me" },
	items: { total: 0 },
});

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
					return refused(400, "Invalid limit");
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

describe("the library", () => {
	it("stops between batches once the session has ended, rather than saving the rest into the demo", async () => {
		const calls = recordFetch(() => {
			enterDemo();
			return new Response(null, { status: 200 });
		});
		await expect(saveToLibrary(uris(90))).rejects.toMatchObject({ code: "cancelled" });
		expect(calls).toHaveLength(1);
	});

	it("saves and removes by URI in the query string, 40 at a time, in order", async () => {
		let calls = recordFetch(() => new Response(null, { status: 200 }));
		await saveToLibrary(uris(90));
		expect(calls.map((c) => [c.method, c.path, c.uris?.length, c.body])).toEqual([
			["PUT", "/me/library", 40, undefined],
			["PUT", "/me/library", 40, undefined],
			["PUT", "/me/library", 10, undefined],
		]);
		expect(calls.flatMap((c) => c.uris)).toEqual(uris(90));

		calls = recordFetch(() => new Response(null, { status: 200 }));
		await removeFromLibrary(["spotify:track:abc"]);
		expect(calls).toEqual([{ method: "DELETE", path: "/me/library", uris: ["spotify:track:abc"] }]);
	});

	it("checks Liked Songs in batches and keeps the order", async () => {
		const calls = recordFetch(({ uris: asked = [] }) => json(asked.map((u) => Number(u.slice(15)) % 2 === 0)));
		const answer = await libraryContains(uris(45));
		expect(calls.map((c) => [c.method, c.path, c.uris?.length])).toEqual([
			["GET", "/me/library/contains", 40],
			["GET", "/me/library/contains", 5],
		]);
		expect(answer).toEqual(uris(45).map((_, i) => i % 2 === 0));
	});

	it("treats anything but true as not saved, and a malformed answer as no answer", async () => {
		recordFetch(() => json([true, "true", 1, null]));
		await expect(libraryContains(uris(4))).resolves.toEqual([true, false, false, false]);
		recordFetch(() => json({ saved: true }));
		await expect(libraryContains(uris(1))).rejects.toThrow(/unexpected answer/);
		recordFetch(() => json([true]));
		await expect(libraryContains(uris(2))).rejects.toThrow(/unexpected answer/);
	});

	it("passes Spotify's refusal on, so the UI can ask for the missing permission", async () => {
		recordFetch(() => refused(403, "Insufficient client scope"));
		const err = await saveToLibrary(uris(1)).catch((e: unknown) => e);
		expect(err).toBeInstanceOf(SpotifyError);
		expect(err).toMatchObject({ status: 403, message: "Insufficient client scope" });
	});
});

describe("saving playlists", () => {
	it("creates a private playlist at /me/playlists, falling back to the per-user path", async () => {
		let calls = recordFetch(() => json(playlistJson("p1", "Top songs · 2025"), 201));
		const made = await createPlaylist("Top songs · 2025", "From Statsify", "me");
		expect(made).toMatchObject({ id: "p1", name: "Top songs · 2025" });
		expect(calls).toEqual([{ method: "POST", path: "/me/playlists", body: { name: "Top songs · 2025", description: "From Statsify", public: false } }]);

		calls = recordFetch(({ path }) => (path === "/me/playlists" ? refused(404, "Not found") : json(playlistJson("p2", "X"), 201)));
		await createPlaylist("X", "", "user/1");
		expect(calls.map((c) => c.path)).toEqual(["/me/playlists", "/users/user%2F1/playlists"]);
	});

	it("adds songs 100 at a time, in order, using /tracks only when /items doesn't exist", async () => {
		const songs = uris(230);
		let calls = recordFetch(() => json({ snapshot_id: "s" }, 201));
		await addPlaylistItems("p1", songs);
		expect(calls.map((c) => [c.path, (c.body as { uris: string[] }).uris.length])).toEqual([
			["/playlists/p1/items", 100],
			["/playlists/p1/items", 100],
			["/playlists/p1/items", 30],
		]);
		expect(calls.flatMap((c) => (c.body as { uris: string[] }).uris)).toEqual(songs);

		calls = recordFetch(({ path }) => (path.endsWith("/items") ? refused(404, "Not found") : json({ snapshot_id: "s" }, 201)));
		await addPlaylistItems("p1", songs.slice(0, 150));
		expect(calls.map((c) => c.path)).toEqual(["/playlists/p1/items", "/playlists/p1/tracks", "/playlists/p1/tracks"]);
	});
});

describe("a session that ends between one request and the next", () => {
	/** In another tab, while the first request is out. */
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

	/** Switches accounts while it answers the first request, then answers whatever `by` says. */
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
		const songs = uris(41);
		const tokens = firstSwitches(
			() => json(songs.slice(0, 40).map(() => true)),
			() => [true],
		);
		await expect(libraryContains(songs)).rejects.toMatchObject({ code: "cancelled" });
		expect(tokens).toEqual(["Bearer a"]);
	});
});
