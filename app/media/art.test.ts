import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as Endpoints from "../spotify/endpoints";
import type { AlbumRef, Artist, Track } from "../spotify/types";

vi.mock("../spotify/endpoints", async (original) => ({
	...(await original<typeof Endpoints>()),
	getTrack: vi.fn(async () => null),
	getArtist: vi.fn(async () => ({ images: [], genres: [] }) as unknown as Artist),
	getAlbumRef: vi.fn(async () => null),
	getTopTracks: vi.fn(async () => []),
	getTopArtists: vi.fn(async () => []),
}));

const api = await import("../spotify/endpoints");
const { currentSession, useAuth } = await import("../spotify/auth");
const { SpotifyError } = await import("../spotify/client");
const { takeTurn } = await import("../spotify/pace");
const { queryClient } = await import("../spotify/queries");
const { resetArtSession, trackIdOf, useArt, useArtistGenres, useKnownIds, useLinkNames } = await import("./art");

const TRACK = "4uLU6hMCjMI75M1A2tKUQC";

function seedCache(value: unknown) {
	localStorage.setItem("ss.art", typeof value === "string" ? value : JSON.stringify(value));
	resetArtSession();
}

beforeEach(() => {
	vi.clearAllMocks();
	useAuth.setState({
		status: "signed-in",
		tokens: { accessToken: "a", refreshToken: "r", expiresAt: Date.now() + 3_600_000, scope: "" },
	});
});
afterEach(() => {
	useAuth.setState({ status: "signed-out", tokens: null });
	resetArtSession();
	queryClient.clear();
	vi.unstubAllGlobals();
});

describe("trackIdOf", () => {
	it("takes track ids only from track links", () => {
		expect(trackIdOf("spotify:track:4uLU6hMCjMI75M1A2tKUQC")).toBe("4uLU6hMCjMI75M1A2tKUQC");
		expect(trackIdOf("spotify:episode:4uLU6hMCjMI75M1A2tKUQC")).toBeNull();
		expect(trackIdOf("spotify:track:../../me")).toBeNull();
		expect(trackIdOf(null)).toBeNull();
	});
});

describe("the saved picture cache", () => {
	it("survives a cache whose tables are missing or not objects", async () => {
		for (const tables of [{ tracks: null, artists: null, names: null }, { tracks: "x", artists: 1, names: [] }, {}]) {
			seedCache({ v: 1, ...tables });
			const { result, unmount } = renderHook(() => [
				useArt({ kind: "track", uri: `spotify:track:${TRACK}` }),
				useArt({ kind: "artist", name: "Mara Vale", uri: null }),
				useKnownIds(`spotify:track:${TRACK}`, "Mara Vale"),
			]);
			expect(result.current).toEqual([undefined, undefined, { album: null, artist: null }]);
			await waitFor(() => expect(api.getTrack).toHaveBeenCalledWith(TRACK, "background"));
			unmount();
			vi.clearAllMocks();
		}
	});

	it("drops malformed entries and picture links that aren't https, keeping good ones", () => {
		const now = Date.now();
		seedCache({
			v: 1,
			tracks: {
				[TRACK]: {
					img: ["https://i.scdn.co/image/good"],
					artists: [
						["artist1", "Mara Vale"],
						[{}, 5],
					],
					album: "album1",
					at: now,
				},
				bad1aaaaaa: { img: ["javascript:alert(1)"], artists: [], at: now },
				bad2: { img: "https://i.scdn.co/image/x", artists: [], at: now },
				bad3: { img: [], artists: null, at: now },
			},
			artists: {
				artist1: { img: ["https://i.scdn.co/image/face"], genres: ["indie", 7], at: now },
				artist2: { img: [{ url: "x" }], at: "soon" },
			},
			names: { "mara vale": "artist1", other: { id: 1 } },
		});
		const { result } = renderHook(() => ({
			cover: useArt({ kind: "track", uri: `spotify:track:${TRACK}` }),
			face: useArt({ kind: "artist", name: "Mara Vale", uri: null }),
			ids: useKnownIds(`spotify:track:${TRACK}`, "Mara Vale"),
			bad: useArt({ kind: "track", uri: "spotify:track:bad1aaaaaa" }),
		}));
		expect(result.current.cover?.map((i) => i.url)).toEqual(["https://i.scdn.co/image/good"]);
		expect(result.current.face?.map((i) => i.url)).toEqual(["https://i.scdn.co/image/face"]);
		expect(result.current.ids).toEqual({ album: "album1", artist: "artist1" });
		expect(result.current.bad).toBeUndefined();
	});

	it("is read again for the next session, with nothing else to tell it the session changed", () => {
		seedCache({ v: 1, tracks: { [TRACK]: { img: ["https://i.scdn.co/image/good"], artists: [], at: Date.now() } }, artists: {}, names: {} });
		const { result } = renderHook(() => useArt({ kind: "track", uri: `spotify:track:${TRACK}` }));
		expect(result.current?.map((i) => i.url)).toEqual(["https://i.scdn.co/image/good"]);
		act(() => useAuth.setState({ status: "demo" }));
		expect(result.current).toBeUndefined();
	});

	it("treats artist names like constructor and __proto__ as names, not as Object's own members", async () => {
		seedCache({ v: 1, tracks: {}, artists: {}, names: {} });
		const { result } = renderHook(() => [
			useKnownIds(null, "Constructor"),
			useKnownIds(null, "__proto__"),
			useArt({ kind: "artist", name: "constructor", uri: null }),
		]);
		expect(result.current).toEqual([{ album: null, artist: null }, { album: null, artist: null }, undefined]);
		await new Promise((r) => setTimeout(r, 10));
		expect(api.getArtist).not.toHaveBeenCalled();
		expect(Object.prototype).not.toHaveProperty("img");
	});

	it("learns an artist called __proto__ from a track like any other", async () => {
		seedCache("not json");
		vi.mocked(api.getTrack).mockResolvedValueOnce({
			album: { id: "al", images: [] },
			artists: [{ id: "artistP", name: "__proto__" }],
		} as unknown as Track);
		const { result } = renderHook(() => useKnownIds(`spotify:track:${TRACK}`, "__proto__"));
		renderHook(() => useArt({ kind: "track", uri: `spotify:track:${TRACK}` }));
		await waitFor(() => expect(result.current.artist).toBe("artistP"));
		expect(({} as Record<string, unknown>).artistP).toBeUndefined();
	});
});

describe("songs that share an album's cover", () => {
	const OTHER = "1111111111111111111111";
	const album = { uri: `spotify:track:${OTHER}`, image: null };
	const withCover = (url: string) => ({ album: { id: "al", images: [{ url, width: 640, height: 640 }] }, artists: [] }) as unknown as Track;

	it("ask for it once, with the song that stands for the album", async () => {
		vi.mocked(api.getTrack).mockResolvedValue(withCover("https://i.scdn.co/image/album"));
		const songs = [TRACK, "2222222222222222222222", OTHER].map((id) => renderHook(() => useArt({ kind: "track", uri: `spotify:track:${id}`, album })));
		for (const s of songs) await waitFor(() => expect(s.result.current?.[0]?.url).toBe("https://i.scdn.co/image/album"));
		expect(vi.mocked(api.getTrack).mock.calls).toEqual([[OTHER, "background"]]);
	});

	it("keep a cover already known for the song itself, and ask for its own when the album's fails", async () => {
		seedCache({ v: 1, tracks: { [TRACK]: { img: ["https://i.scdn.co/image/own"], artists: [], at: Date.now() } }, artists: {}, names: {} });
		const known = renderHook(() => useArt({ kind: "track", uri: `spotify:track:${TRACK}`, album }));
		expect(known.result.current?.[0]?.url).toBe("https://i.scdn.co/image/own");
		expect(api.getTrack).not.toHaveBeenCalled();
		vi.mocked(api.getTrack).mockImplementation(async (id) => {
			if (id === OTHER) throw new Error("Something broke");
			return withCover("https://i.scdn.co/image/song");
		});
		const song = renderHook(() => useArt({ kind: "track", uri: "spotify:track:2222222222222222222222", album }));
		await waitFor(() => expect(song.result.current?.[0]?.url).toBe("https://i.scdn.co/image/song"));
	});
});

describe("lookups that fail", () => {
	const subject = { kind: "track", uri: `spotify:track:${TRACK}` } as const;

	it("ask again once the connection is back, not before", async () => {
		const { SpotifyError } = await import("../spotify/client");
		vi.mocked(api.getTrack).mockRejectedValueOnce(new SpotifyError("Can't reach Spotify.", 0, "network"));
		const { rerender } = renderHook(() => useArt(subject));
		await waitFor(() => expect(api.getTrack).toHaveBeenCalledTimes(1));
		rerender();
		expect(api.getTrack).toHaveBeenCalledTimes(1);
		window.dispatchEvent(new Event("online"));
		await waitFor(() => expect(api.getTrack).toHaveBeenCalledTimes(2));
	});

	it("stop counting as still being looked up", async () => {
		vi.mocked(api.getTrack).mockRejectedValueOnce(new Error("Something broke"));
		const artists = [{ name: "Mara Vale", uri: `spotify:track:${TRACK}` }];
		const { result } = renderHook(() => useArtistGenres(artists));
		expect(result.current.pending).toBe(1);
		await waitFor(() => expect(result.current.pending).toBe(0));
	});

	it("cut short by a new session, aren't counted against the next one", async () => {
		const { AuthError } = await import("../spotify/auth");
		vi.mocked(api.getTrack).mockRejectedValueOnce(new AuthError("Session changed", "cancelled"));
		const first = renderHook(() => useArt(subject));
		await waitFor(() => expect(api.getTrack).toHaveBeenCalledTimes(1));
		first.unmount();
		renderHook(() => useArt(subject));
		await waitFor(() => expect(api.getTrack).toHaveBeenCalledTimes(2));
	});
});

describe("lookups waiting their turn", () => {
	const ids = ["1111111111111111111111", "2222222222222222222222", "3333333333333333333333", "4444444444444444444444"];
	const row = (id: string) => renderHook(() => useArt({ kind: "track", uri: `spotify:track:${id}` }));

	/** Four rows on screen: three lookups out, the fourth waiting. */
	async function fourRows() {
		const answers: (() => void)[] = [];
		vi.mocked(api.getTrack).mockImplementation(() => new Promise<null>((resolve) => answers.push(() => resolve(null))));
		const rows = ids.map(row);
		await waitFor(() => expect(api.getTrack).toHaveBeenCalledTimes(3));
		return { rows, answer: () => answers.forEach((a) => a()) };
	}

	/** Another account signs in, and the last one's rows go. */
	async function switchAccounts(rows: { unmount: () => void }[]) {
		const { followStoredSession } = await import("../spotify/auth");
		for (const r of rows) r.unmount();
		localStorage.setItem("ss.auth", JSON.stringify({ accessToken: "b", refreshToken: "rb", expiresAt: Date.now() + 3_600_000, scope: "", login: "other" }));
		followStoredSession();
	}

	it("aren't asked for once their session has ended", async () => {
		const { rows, answer } = await fourRows();
		await switchAccounts(rows);
		answer();
		await new Promise((resolve) => setTimeout(resolve, 50));
		expect(api.getTrack).toHaveBeenCalledTimes(3);
	});

	it("don't keep the next session's lookups waiting behind the last session's", async () => {
		const { rows } = await fourRows();
		await switchAccounts(rows);
		resetArtSession();
		row(ids[3]);
		await waitFor(() => expect(api.getTrack).toHaveBeenCalledTimes(4));
		expect(api.getTrack).toHaveBeenLastCalledWith(ids[3], "background");
	});

	it("answered after their session ended, don't fill in the next session's pictures", async () => {
		const answers: ((track: Track) => void)[] = [];
		vi.mocked(api.getTrack).mockImplementation(() => new Promise<Track>((resolve) => answers.push(resolve)));
		const rows = ids.slice(0, 3).map(row);
		await waitFor(() => expect(api.getTrack).toHaveBeenCalledTimes(3));
		await switchAccounts(rows);
		resetArtSession();
		const next = row(ids[0]);
		await waitFor(() => expect(api.getTrack).toHaveBeenCalledTimes(4));
		const old = { album: { images: [{ url: "https://i.scdn.co/image/old", width: 640, height: 640 }] }, artists: [] };
		answers[0](old as unknown as Track);
		await new Promise((resolve) => setTimeout(resolve, 50));
		expect(next.result.current).toBeUndefined();
		answers[3]({ ...old, album: { images: [{ url: "https://i.scdn.co/image/new", width: 640, height: 640 }] } } as unknown as Track);
		await waitFor(() => expect(next.result.current?.[0]?.url).toBe("https://i.scdn.co/image/new"));
	});

	it("don't hold up the same picture for the next session's rows", async () => {
		const { rows, answer } = await fourRows();
		await switchAccounts(rows);
		resetArtSession();
		row(ids[3]);
		answer();
		await waitFor(() => expect(api.getTrack).toHaveBeenCalledTimes(4));
		expect(api.getTrack).toHaveBeenLastCalledWith(ids[3], "background");
	});
});

describe("names of links alone", () => {
	const ARTIST = "0TnOYISbd1XYRBk9myaseg";
	const links = [`spotify:track:${TRACK}`, `spotify:artist:${ARTIST}`, "spotify:episode:4uLU6hMCjMI75M1A2tKUQC"];

	it("are looked up once each and kept with the pictures, null for what can't have one", async () => {
		vi.mocked(api.getTrack).mockResolvedValue({
			name: "Undertow",
			artists: [{ id: ARTIST, name: "Mara Vale" }],
			album: { id: "album1", images: [] },
		} as unknown as Track);
		vi.mocked(api.getArtist).mockResolvedValue({ name: "Mara Vale", images: [], genres: [] } as unknown as Artist);
		const first = renderHook(() => useLinkNames(links));
		expect([...first.result.current]).toEqual([[links[2], null]]);
		await waitFor(() =>
			expect(Object.fromEntries(first.result.current)).toEqual({
				[links[0]]: { name: "Undertow", artist: "Mara Vale" },
				[links[1]]: { name: "Mara Vale", artist: null },
				[links[2]]: null,
			}),
		);
		first.unmount();
		const again = renderHook(() => useLinkNames(links));
		expect(again.result.current.size).toBe(3);
		expect(api.getTrack).toHaveBeenCalledTimes(1);
		expect(api.getArtist).toHaveBeenCalledTimes(1);
	});

	it("are asked for when only the picture was known, as in a cache from an older version", async () => {
		seedCache({ v: 1, tracks: { [TRACK]: { img: ["https://i.scdn.co/image/x"], artists: [], at: Date.now() } }, artists: {}, names: {} });
		vi.mocked(api.getTrack).mockResolvedValue({ name: "Undertow", artists: [], album: { id: "a", images: [] } } as unknown as Track);
		const { result } = renderHook(() => useLinkNames([links[0]]));
		await waitFor(() => expect(result.current.get(links[0])).toEqual({ name: "Undertow", artist: null }));
	});

	it("say Spotify has none once it answers so, rather than being looked up for ever", async () => {
		vi.mocked(api.getTrack).mockResolvedValue(null as unknown as Track);
		const { result } = renderHook(() => useLinkNames([links[0]]));
		await waitFor(() => expect(result.current.get(links[0])).toBeNull());
	});
});

const id = (name: string) => name.replace(/[^a-z0-9]/gi, "").padEnd(22, "0").slice(0, 22);
const cover = (name: string) => [{ url: `https://i.scdn.co/image/${id(name)}`, width: 640, height: 640 }];
const artistOf = (name: string, genres = ["indie"]) =>
	({ id: id(name), name, uri: `spotify:artist:${id(name)}`, images: cover(name), genres, followers: null }) as Artist;
const albumOf = (name: string) =>
	({
		id: id(name),
		name,
		uri: `spotify:album:${id(name)}`,
		images: cover(name),
		albumType: "album",
		releaseDate: null,
		releaseYear: null,
		artists: [{ id: id("Mara Vale"), name: "Mara Vale", uri: `spotify:artist:${id("Mara Vale")}` }],
	}) as AlbumRef;
const songOf = (name: string, album = "Tides") =>
	({ id: id(name), name, uri: `spotify:track:${id(name)}`, album: albumOf(album), artists: albumOf(album).artists }) as unknown as Track;
const asked = () => [api.getTrack, api.getArtist, api.getAlbumRef, api.getTopTracks, api.getTopArtists].reduce((n, f) => n + vi.mocked(f as () => unknown).mock.calls.length, 0);

describe("album links", () => {
	const uri = `spotify:album:${id("Tides")}`;
	const useAlbumLink = () => ({ name: useLinkNames([uri]).get(uri), cover: useArt({ kind: "album", uri })?.map((i) => i.url), ids: useKnownIds(uri) });

	it("have their name, artist and cover from one look-up, kept for the next start", async () => {
		seedCache({ v: 1, tracks: {}, artists: {}, names: {} });
		vi.mocked(api.getAlbumRef).mockResolvedValue(albumOf("Tides"));
		const { result, unmount } = renderHook(useAlbumLink);
		await waitFor(() => expect(result.current.name).toEqual({ name: "Tides", artist: "Mara Vale" }));
		expect(result.current.cover).toEqual([cover("Tides")[0].url]);
		expect(result.current.ids).toEqual({ album: id("Tides"), artist: id("Mara Vale") });
		expect(vi.mocked(api.getAlbumRef).mock.calls).toEqual([[id("Tides"), "bulk"]]);
		await waitFor(() => expect(localStorage.getItem("ss.art")).toContain("Tides"), { timeout: 3_000 });
		unmount();
		resetArtSession();
		expect(renderHook(useAlbumLink).result.current.name).toEqual({ name: "Tides", artist: "Mara Vale" });
		expect(api.getAlbumRef).toHaveBeenCalledTimes(1);
	});

	it("aren't believed from storage when malformed", () => {
		const good = { img: [cover("Tides")[0].url], name: "Tides", artists: [], at: Date.now() };
		for (const wrong of [{ ...good, img: ["http://evil.example/x.png"] }, { ...good, name: 7 }, { ...good, artists: "Mara" }, { ...good, at: "now" }, "Tides", null]) {
			seedCache({ v: 1, tracks: {}, artists: {}, names: {}, albums: { [id("Tides")]: wrong } });
			const { result, unmount } = renderHook(useAlbumLink);
			expect(result.current).toMatchObject({ name: undefined, cover: undefined });
			unmount();
		}
	});
});

describe("what Spotify's answers already here hold", () => {
	it("isn't asked for again: photos, genres, covers and names", async () => {
		queryClient.setQueryData(["user", "top-artists", "long_term"], [artistOf("Mara Vale")]);
		queryClient.setQueryData(["user", "saved-tracks"], { items: [{ addedAt: "", track: songOf("Harbour") }], total: 1 });
		queryClient.setQueryData(["user", "artist-albums", id("Old Pines")], [albumOf("Embers")]);
		const uris = [`spotify:track:${id("Harbour")}`, `spotify:album:${id("Embers")}`, `spotify:album:${id("Tides")}`];
		const { result } = renderHook(() => ({
			photo: useArt({ kind: "artist", name: "MARA VALE", uri: `spotify:track:${id("Some song")}` }),
			genres: useArtistGenres([{ name: "Mara Vale", uri: null }]).known.get("Mara Vale"),
			cover: useArt({ kind: "track", uri: uris[0] }),
			names: useLinkNames(uris),
		}));
		await waitFor(() => expect(result.current.names.size).toBe(3));
		expect([...result.current.names.values()].map((n) => n?.name)).toEqual(["Harbour", "Embers", "Tides"]);
		expect(result.current.photo?.[0].url).toBe(cover("Mara Vale")[0].url);
		expect(result.current.genres).toEqual(["indie"]);
		expect(result.current.cover?.[0].url).toBe(cover("Tides")[0].url);
		expect(asked()).toBe(0);
	});

	it("gives the photo of an artist known only by name, also when it arrives later", async () => {
		const { result } = renderHook(() => useArt({ kind: "artist", name: "Mara Vale", uri: null }));
		await new Promise((r) => setTimeout(r, 10));
		expect(result.current).toBeUndefined();
		act(() => void queryClient.setQueryData(["user", "top-artists", "long_term"], [artistOf("Mara Vale")]));
		await waitFor(() => expect(result.current?.[0].url).toBe(cover("Mara Vale")[0].url));
		expect(asked()).toBe(0);
	});

	it("belongs to its session: the demo's answers say nothing about an account's", async () => {
		queryClient.setQueryData(["demo", "top-artists", "long_term"], [artistOf("Mara Vale")]);
		renderHook(() => useArt({ kind: "artist", name: "Mara Vale", uri: `spotify:artist:${id("Mara Vale")}` }));
		await waitFor(() => expect(api.getArtist).toHaveBeenCalledTimes(1));
	});

	it("is asked for first when a list is long: two requests instead of one for each row", async () => {
		const names = Array.from({ length: 30 }, (_, i) => `Artist ${i}`);
		vi.mocked(api.getTopArtists).mockResolvedValue(names.slice(0, 28).map((n) => artistOf(n)));
		const { result } = renderHook(() => useArtistGenres(names.map((name) => ({ name, uri: `spotify:artist:${id(name)}` }))));
		await waitFor(() => expect(result.current.pending).toBe(0));
		expect(api.getTopArtists).toHaveBeenCalledTimes(1);
		expect(api.getTopTracks).toHaveBeenCalledTimes(1);
		expect(vi.mocked(api.getArtist).mock.calls.map(([artist]) => artist)).toEqual([id("Artist 28"), id("Artist 29")]);
	});

	it("comes from the page's own request while that is out, not from a second", async () => {
		let answer: (artist: Artist) => void = () => undefined;
		void queryClient.fetchQuery({ queryKey: ["user", "artist", id("Mara Vale")], queryFn: () => new Promise<Artist>((resolve) => (answer = resolve)) });
		const { result } = renderHook(() => useArt({ kind: "artist", name: "Mara Vale", uri: `spotify:artist:${id("Mara Vale")}` }));
		await new Promise((r) => setTimeout(r, 10));
		answer(artistOf("Mara Vale"));
		await waitFor(() => expect(result.current?.[0].url).toBe(cover("Mara Vale")[0].url));
		expect(api.getArtist).not.toHaveBeenCalled();
	});
});

describe("look-ups Spotify's rate limit refused", () => {
	it("are made again once it accepts requests, without a new visit", async () => {
		vi.mocked(api.getTrack).mockRejectedValueOnce(new SpotifyError("API rate limit exceeded", 429, "rate_limited", 0));
		const { result } = renderHook(() => useArt({ kind: "track", uri: `spotify:track:${id("Harbour")}` }));
		await waitFor(() => expect(api.getTrack).toHaveBeenCalledTimes(1));
		await new Promise((r) => setTimeout(r, 20));
		expect(api.getTrack).toHaveBeenCalledTimes(1);
		vi.mocked(api.getTrack).mockResolvedValue(songOf("Harbour"));
		const refused = await takeTurn("now", currentSession());
		refused.refused(new SpotifyError("API rate limit exceeded", 429, "rate_limited", 0));
		refused.over();
		const accepted = await takeTurn("now", currentSession());
		act(() => accepted.accepted());
		accepted.over();
		await waitFor(() => expect(result.current?.[0].url).toBe(cover("Tides")[0].url));
	});
});
