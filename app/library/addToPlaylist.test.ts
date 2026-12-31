import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSettings } from "../settings/store";
import { enterDemo, PLAYLIST_SCOPE, PUBLIC_PLAYLIST_SCOPE, signOut, useAuth } from "../spotify/auth";
import { closeConsent, ensureScopes, isMissingScope, useConsent } from "../spotify/consent";
import { SpotifyError } from "../spotify/client";
import { resetDemoPlayer } from "../spotify/demo/api";
import { getMe, getMyPlaylists, getPlaylistItems, getSavedTracks } from "../spotify/endpoints";
import { queryClient } from "../spotify/queries";
import type { Playlist, PlaylistItem, Track } from "../spotify/types";
import {
	addablePlaylists,
	addToPlaylist,
	createPlaylistWith,
	knownToContain,
	PartlyCreatedError,
} from "./addToPlaylist";
import { canAddToPlaylist, closeAddToPlaylist, openAddToPlaylist, useAddToPlaylist } from "./addToPlaylistStore";
import { clearLibraryCache, readList, saveList } from "./cache";

const playlist = (id: string, owner: string, extra: Partial<Playlist> = {}): Playlist => ({
	id,
	name: id,
	description: "",
	images: [],
	owner: { id: owner, name: owner },
	public: true,
	collaborative: false,
	trackCount: 3,
	uri: `spotify:playlist:${id}`,
	snapshotId: `${id}-1`,
	...extra,
});

function signIn(scope: string) {
	useAuth.setState({
		status: "signed-in",
		tokens: { accessToken: "a", refreshToken: "r", expiresAt: Date.now() + 3_600_000, scope },
		error: null,
	});
}

beforeEach(() => useSettings.setState({ clientId: "0123456789abcdef0123456789abcdef" }));
afterEach(() => {
	vi.unstubAllGlobals();
	signOut();
	queryClient.clear();
	closeConsent();
	closeAddToPlaylist();
});

describe("which playlists a song can go in", () => {
	it("your own and collaborative ones, never someone else's", () => {
		const all = [
			playlist("mine", "me"),
			playlist("theirs", "friend"),
			playlist("shared", "friend", { collaborative: true }),
		];
		expect(addablePlaylists(all, { id: "me" }).map((p) => p.id)).toEqual(["mine", "shared"]);
		expect(addablePlaylists(all, undefined)).toEqual([]);
	});

	it("songs and episodes with a Spotify URI; not local files", async () => {
		enterDemo();
		const [track] = (await getSavedTracks({ max: 1 })).items.map((s) => s.track);
		expect(canAddToPlaylist(track)).toBe(true);
		expect(canAddToPlaylist({ ...track, kind: "episode", uri: "spotify:episode:e1" })).toBe(true);
		expect(canAddToPlaylist({ ...track, isLocal: true, uri: "spotify:local:a:b:c:1" })).toBe(false);
	});

	it("knows a playlist has the song only from songs already loaded", () => {
		enterDemo();
		expect(knownToContain("p1", "spotify:track:a")).toBeNull();
		const item = (uri: string) => ({ addedAt: null, track: { uri } }) as unknown as PlaylistItem;
		queryClient.setQueryData(["demo", "playlist-items", "p1"], [item("spotify:track:a")]);
		expect(knownToContain("p1", "spotify:track:a")).toBe(true);
		expect(knownToContain("p1", "spotify:track:b")).toBe(false);
	});
});

describe("asking for the permission first", () => {
	it("opens the dialog only with both playlist permissions", async () => {
		enterDemo();
		const [track] = (await getSavedTracks({ max: 1 })).items.map((s) => s.track);
		signIn(`user-top-read ${PLAYLIST_SCOPE}`);
		openAddToPlaylist(track);
		expect(useAddToPlaylist.getState().track).toBeNull();
		expect(useConsent.getState().feature).toBe("add");

		closeConsent();
		signIn(`${PLAYLIST_SCOPE} ${PUBLIC_PLAYLIST_SCOPE}`);
		openAddToPlaylist(track);
		expect(useAddToPlaylist.getState().track).toBe(track);
		expect(useConsent.getState().feature).toBeNull();
	});

	it("a new session closes both dialogs", () => {
		enterDemo();
		useAddToPlaylist.setState({ track: {} as Track });
		ensureScopes(["no-such-scope"], "like");
		signIn("");
		expect(useAddToPlaylist.getState().track).toBeNull();
		expect(useConsent.getState().feature).toBeNull();
	});

	it("recognises Spotify's refusal for a missing permission", () => {
		expect(isMissingScope(new SpotifyError("Insufficient client scope", 403, "forbidden"))).toBe(true);
		expect(isMissingScope(new SpotifyError("Forbidden", 403, "forbidden"))).toBe(false);
		expect(isMissingScope(new Error("Insufficient client scope"))).toBe(false);
	});
});

describe("adding (demo)", () => {
	beforeEach(() => {
		enterDemo();
		resetDemoPlayer();
	});

	it("appends the song and updates what's cached, without reloading", async () => {
		const me = await getMe();
		const target = addablePlaylists(await getMyPlaylists(), me).find((p) => (p.trackCount ?? 0) < 200)!;
		const items = await getPlaylistItems(target.id);
		const [track] = (await getSavedTracks({ max: 1 })).items.map((s) => s.track);
		queryClient.setQueryData(["demo", "playlists"], [target]);
		queryClient.setQueryData(["demo", "playlist", target.id], target);
		queryClient.setQueryData(["demo", "playlist-items", target.id], items);

		await expect(addToPlaylist(target, track)).resolves.toBe(true);
		const after = await getPlaylistItems(target.id);
		expect(after.at(-1)?.track.uri).toBe(track.uri);
		expect(after.slice(0, -1)).toEqual(items);
		expect(queryClient.getQueryData<PlaylistItem[]>(["demo", "playlist-items", target.id])?.at(-1)?.track.uri).toBe(
			track.uri,
		);
		expect(queryClient.getQueryData<Playlist>(["demo", "playlist", target.id])?.trackCount).toBe(
			(target.trackCount ?? 0) + 1,
		);
		expect(queryClient.getQueryData<Playlist[]>(["demo", "playlists"])?.[0].trackCount).toBe(
			(target.trackCount ?? 0) + 1,
		);
		expect(knownToContain(target.id, track.uri)).toBe(true);
	});

	it("makes a new private playlist that starts with the song", async () => {
		const [track] = (await getSavedTracks({ max: 1 })).items.map((s) => s.track);
		const made = await createPlaylistWith("  Road trip  ", track, "demo-listener");
		expect(made).toMatchObject({ name: "Road trip", public: false, trackCount: 1 });
		expect((await getPlaylistItems(made!.id)).map((i) => i.track.uri)).toEqual([track.uri]);
		expect((await getMyPlaylists())[0].id).toBe(made!.id);
	});
});

describe("adding (signed in)", () => {
	it("says when the playlist was made but the song couldn't go in", async () => {
		signIn("");
		const created = {
			id: "p9",
			name: "Road trip",
			public: false,
			collaborative: false,
			owner: { id: "me" },
			items: { total: 0 },
		};
		vi.stubGlobal(
			"fetch",
			vi.fn(async (input: RequestInfo | URL) =>
				String(input).endsWith("/me/playlists")
					? new Response(JSON.stringify(created), { status: 201 })
					: new Response(JSON.stringify({ error: { status: 500, message: "Something broke" } }), { status: 500 }),
			),
		);
		const track = { uri: "spotify:track:t1" } as Track;
		const err = await createPlaylistWith("Road trip", track, "me").catch((e: unknown) => e);
		expect(err).toBeInstanceOf(PartlyCreatedError);
		expect((err as PartlyCreatedError).playlist).toMatchObject({ id: "p9", name: "Road trip" });
		expect((err as PartlyCreatedError).reason).toMatchObject({ status: 500 });
	});

	it("adds the song to the copy kept on this device, to be checked again on the next visit", async () => {
		signIn("");
		useAuth.setState({ tokens: { ...useAuth.getState().tokens!, account: "me" } });
		vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ snapshot_id: "s2" }), { status: 201 })));
		const target = playlist("p1", "me");
		const song = (id: string): Track => ({
			id,
			kind: "track",
			name: id,
			uri: `spotify:track:${id}`,
			durationMs: 1,
			explicit: false,
			popularity: null,
			previewUrl: null,
			artists: [],
			album: { id: "", name: "", uri: "", images: [], albumType: "album", releaseDate: null, releaseYear: null, artists: [] },
			trackNumber: null,
			isLocal: false,
			url: "",
		});
		await saveList("me", "playlist:p1", { version: "p1-1", total: 1, items: [{ addedAt: null, track: song("t0") }], playlist: target });
		await saveList("me", "playlists", { version: null, total: 1, items: [target], playlist: null });
		await expect(addToPlaylist(target, song("t1"))).resolves.toBe(true);
		await vi.waitFor(async () => expect((await readList("me", "playlist:p1"))?.items.map((i) => i.track.uri)).toEqual(["spotify:track:t0", "spotify:track:t1"]));
		const kept = await readList("me", "playlist:p1");
		expect(kept?.version).toBeNull();
		expect(kept?.playlist?.trackCount).toBe(4);
		expect((await readList("me", "playlists"))?.items[0].trackCount).toBe(4);
		await clearLibraryCache();
	});

	it("asked again before Spotify has answered, sends the song and makes the playlist once", async () => {
		signIn("");
		const sent: string[] = [];
		vi.stubGlobal(
			"fetch",
			vi.fn(async (input: RequestInfo | URL) => {
				const path = new URL(String(input)).pathname;
				sent.push(path);
				await new Promise((r) => setTimeout(r, 5));
				return new Response(JSON.stringify(path.endsWith("/me/playlists") ? { id: "p9", name: "Road trip", owner: { id: "me" } } : { snapshot_id: "s" }), { status: 201 });
			}),
		);
		const track = { uri: "spotify:track:t1" } as Track;
		const target = playlist("p1", "me");
		await expect(Promise.all([addToPlaylist(target, track), addToPlaylist(target, track)])).resolves.toEqual([true, true]);
		expect(sent).toEqual(["/v1/playlists/p1/items"]);
		// Its songs aren't loaded.
		expect(knownToContain("p1", track.uri)).toBe(true);
		expect(knownToContain("p1", "spotify:track:t2")).toBeNull();

		sent.length = 0;
		await Promise.all([createPlaylistWith("Road trip", track, "me"), createPlaylistWith("Road trip ", track, "me")]);
		expect(sent).toEqual(["/v1/me/playlists", "/v1/playlists/p9/items"]);

		signOut();
		signIn("");
		expect(knownToContain("p1", track.uri)).toBeNull();
	});

	it("doesn't send a new playlist's song as the account that signed in while it was made", async () => {
		signIn("");
		const sent: string[] = [];
		vi.stubGlobal(
			"fetch",
			vi.fn(async (input: RequestInfo | URL) => {
				sent.push(new URL(String(input)).pathname);
				signOut();
				signIn("");
				return new Response(JSON.stringify({ id: "p9", name: "Road trip", owner: { id: "me" } }), { status: 201 });
			}),
		);
		await expect(createPlaylistWith("Road trip", { uri: "spotify:track:t1" } as Track, "me")).resolves.toBeNull();
		expect(sent).toEqual(["/v1/me/playlists"]);
	});

	it("drops the result when the session changed while adding", async () => {
		signIn("");
		let answer: (r: Response) => void = () => undefined;
		vi.stubGlobal(
			"fetch",
			vi.fn(() => new Promise<Response>((r) => (answer = r))),
		);
		const target = playlist("p1", "me");
		queryClient.setQueryData(["user", "playlist-items", "p1"], []);
		const adding = addToPlaylist(target, { uri: "spotify:track:t1" } as Track);
		await new Promise((r) => setTimeout(r, 0));
		signOut();
		signIn("");
		answer(new Response(JSON.stringify({ snapshot_id: "s" }), { status: 201 }));
		await expect(adding).resolves.toBe(false);
		expect(queryClient.getQueryData(["user", "playlist-items", "p1"])).toEqual([]);
	});
});
