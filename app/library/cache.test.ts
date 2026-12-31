import { openDB } from "idb";
import { afterEach, describe, expect, it, vi } from "vitest";
import { enterDemo, signOut } from "../spotify/auth";
import { getMyPlaylists, getPlaylistItems } from "../spotify/endpoints";
import type { AlbumRef, Artist, Playlist, PlaylistItem, Track } from "../spotify/types";
import {
	clearLibraryCache,
	closeLibraryCacheForTests,
	forgetList,
	LIMITS,
	readList,
	saveList,
	updateList,
} from "./cache";
import { keptPlaylistArtists } from "./keptArtists";

const album: AlbumRef = {
	id: "al1",
	name: "Album",
	uri: "spotify:album:al1",
	images: [
		{ url: "https://i.scdn.co/image/a-640", width: 640, height: 640 },
		{ url: "https://i.scdn.co/image/a-64", width: null, height: null },
	],
	albumType: "album",
	releaseDate: "1999-03-04",
	releaseYear: 1999,
	artists: [{ id: "a1", name: "Artist", uri: "spotify:artist:a1" }],
};

const song = (id: string, extra: Partial<Track> = {}): Track => ({
	id,
	kind: "track",
	name: `Song ${id}`,
	uri: `spotify:track:${id}`,
	durationMs: 180_000,
	explicit: false,
	popularity: null,
	previewUrl: null,
	artists: [{ id: "a1", name: "Artist", uri: "spotify:artist:a1" }],
	album,
	trackNumber: 3,
	isLocal: false,
	url: `https://open.spotify.com/track/${id}`,
	...extra,
});

const items: PlaylistItem[] = [
	{ addedAt: "2024-01-01T00:00:00Z", track: song("t1", { explicit: true, popularity: 71 }) },
	{ addedAt: null, track: song("t2", { artists: [], previewUrl: "https://p.scdn.co/mp3-preview/x" }) },
	// A local file: no Spotify id, a URI of its own, no album.
	{
		addedAt: "2024-01-02T00:00:00Z",
		track: song("local:spotify:local:A:B:Song:180", {
			uri: "spotify:local:A:B:Song:180",
			url: "",
			isLocal: true,
			album: { ...album, id: "", uri: "", images: [], artists: [], releaseDate: null, releaseYear: null },
		}),
	},
	{
		addedAt: "2024-01-03T00:00:00Z",
		track: song("e1", {
			kind: "episode",
			uri: "spotify:episode:e1",
			url: "https://open.spotify.com/episode/e1",
			trackNumber: null,
			album: { ...album, albumType: "show" },
		}),
	},
	// A relinked song, whose URI isn't the one its id would give.
	{ addedAt: "2024-01-04T00:00:00Z", track: song("t3", { uri: "spotify:track:other" }) },
];

const playlist: Playlist = {
	id: "p1",
	name: "Road trip",
	description: "",
	images: [],
	owner: { id: "me", name: "Me" },
	public: false,
	collaborative: false,
	trackCount: items.length,
	uri: "spotify:playlist:p1",
	snapshotId: "snap-1",
};

async function raw() {
	const d = await openDB("ss.library", 1);
	return { d, close: () => d.close() };
}

afterEach(async () => {
	LIMITS.lists = 25;
	LIMITS.answers = 60;
	LIMITS.size = 20_000_000;
	await clearLibraryCache();
	await closeLibraryCacheForTests();
	signOut();
});

describe("the library cache", () => {
	it("gives back exactly the songs and playlist it kept", async () => {
		await saveList("me", "playlist:p1", { version: "snap-1", total: 5, items, playlist });
		const kept = await readList("me", "playlist:p1");
		expect(kept).toMatchObject({ version: "snap-1", total: 5, playlist });
		expect(kept?.items).toEqual(items);
		expect(kept?.savedAt).toBeGreaterThan(Date.now() - 5_000);
	});

	it("keeps the playlist list, and nothing of a list it never kept", async () => {
		await saveList("me", "playlists", { version: null, total: 1, items: [playlist], playlist: null });
		expect((await readList("me", "playlists"))?.items).toEqual([playlist]);
		expect(await readList("me", "liked")).toBeUndefined();
	});

	it("stores a long playlist compactly: each artist and album once, usual links left out", async () => {
		enterDemo();
		const [big] = (await getMyPlaylists()).sort((a, b) => (b.trackCount ?? 0) - (a.trackCount ?? 0));
		const songs = await getPlaylistItems(big.id);
		await saveList("me", `playlist:${big.id}`, { version: "s", total: songs.length, items: songs, playlist: big });
		const { d, close } = await raw();
		const index = await d.get("index", ["me", `playlist:${big.id}`]);
		close();
		const perSong = index.size / songs.length;
		expect(perSong).toBeLessThan(JSON.stringify(songs).length / songs.length / 2);
		expect((await readList("me", `playlist:${big.id}`))?.items).toEqual(songs);
	});

	it("drops anything malformed instead of using it, and never throws", async () => {
		await saveList("me", "playlist:p1", { version: "snap-1", total: 5, items, playlist });
		const { d, close } = await raw();
		const record = await d.get("lists", ["me", "playlist:p1"]);
		const index = await d.get("index", ["me", "playlist:p1"]);
		const packed = JSON.parse(record.rows);
		const damaged: unknown[] = [
			"not json",
			JSON.stringify(null),
			JSON.stringify({ ...packed, t: [[0, "t1"]] }),
			JSON.stringify({ ...packed, t: packed.t.map((row: unknown[]) => row.map((v, i) => (i === 10 ? 99 : v))) }),
			JSON.stringify({ ...packed, a: [["a1", 5, "x"]] }),
			JSON.stringify({ ...packed, b: [[...packed.b[0].slice(0, 6), [["x"]], []]] }),
			JSON.stringify({ ...packed, t: packed.t.map((row: unknown[]) => row.map((v, i) => (i === 5 ? -1 : v))) }),
		];
		const records: unknown[] = [
			...damaged.map((rows) => ({ ...record, rows })),
			{ ...record, v: 2 },
			{ ...record, playlist: { id: 1 } },
			"garbage",
			null,
		];
		for (const bad of records) {
			await d.put("lists", bad, ["me", "playlist:p1"]);
			await d.put("index", index, ["me", "playlist:p1"]);
			await expect(readList("me", "playlist:p1")).resolves.toBeUndefined();
			expect(await d.get("lists", ["me", "playlist:p1"])).toBeUndefined();
		}
		for (const bad of [{ ...index, size: -1 }, { ...index, version: 5 }, "garbage"]) {
			await d.put("lists", record, ["me", "playlist:p1"]);
			await d.put("index", bad, ["me", "playlist:p1"]);
			await expect(readList("me", "playlist:p1")).resolves.toBeUndefined();
			expect(await d.get("index", ["me", "playlist:p1"])).toBeUndefined();
		}
		close();
	});

	it("drops a list whose artwork isn't an https link (storage changed behind its back)", async () => {
		await saveList("me", "playlist:p1", { version: "snap-1", total: 5, items, playlist });
		await saveList("me", "playlists", { version: null, total: 1, items: [playlist], playlist: null });
		const { d, close } = await raw();
		const record = await d.get("lists", ["me", "playlist:p1"]);
		const index = await d.get("index", ["me", "playlist:p1"]);
		const packed = JSON.parse(record.rows);
		const hostile = { url: "javascript:alert(1)", width: null, height: null };
		const [first, ...rest] = packed.b;
		const tampered: { list: "playlist:p1" | "playlists"; record: unknown }[] = [
			{
				list: "playlist:p1",
				record: {
					...record,
					rows: JSON.stringify({
						...packed,
						b: [[...first.slice(0, 6), [["javascript:alert(1)", 640, 640]], first[7]], ...rest],
					}),
				},
			},
			{ list: "playlist:p1", record: { ...record, playlist: { ...playlist, images: [hostile] } } },
			{
				list: "playlists",
				record: { v: 1, rows: JSON.stringify([{ ...playlist, images: [hostile] }]), playlist: null },
			},
		];
		for (const { list, record: bad } of tampered) {
			await d.put("lists", bad, ["me", list]);
			await d.put("index", index, ["me", list]);
			await expect(readList("me", list)).resolves.toBeUndefined();
			expect(await d.get("lists", ["me", list])).toBeUndefined();
		}
		close();
	});

	it("keeps the most recently opened lists within the count", async () => {
		LIMITS.lists = 3;
		for (const id of ["a", "b", "c"])
			await saveList("me", `playlist:${id}`, { version: id, total: 1, items: items.slice(0, 1), playlist: null });
		await vi.waitFor(async () => expect(await readList("me", "playlist:a")).toBeDefined());
		await new Promise((r) => setTimeout(r, 5));
		await saveList("me", "playlist:d", { version: "d", total: 1, items: items.slice(0, 1), playlist: null });
		expect(await readList("me", "playlist:b")).toBeUndefined();
		for (const id of ["a", "c", "d"]) expect(await readList("me", `playlist:${id}`), id).toBeDefined();
	});

	it("keeps top lists, albums and artists as they were, and drops them when malformed", async () => {
		const artist: Artist = { id: "a1", name: "Artist", uri: "spotify:artist:a1", images: album.images, genres: ["indie"], followers: null };
		const entry = { version: null, total: null, playlist: null };
		const tracks = [song("t1"), song("t2", { artists: [] })];
		const answers = {
			"top-tracks:short_term": tracks,
			"top-artists:long_term": [artist],
			"saved-albums": [{ addedAt: "2024-01-01T00:00:00Z", album }],
			followed: [artist],
			"artist:a1": artist,
			"artist-albums:a1": [album],
			"album:al1": { ...album, label: null, tracks },
		} as const;
		const ids = Object.keys(answers) as (keyof typeof answers)[];
		for (const id of ids) await saveList("me", id, { ...entry, items: answers[id] as never });
		for (const id of ids) expect((await readList("me", id))?.items, id).toEqual(answers[id]);

		const { d, close } = await raw();
		const wrong = ["", "null", "{}", "[7]", '[{"id":"a1"}]', '{"album":null}', JSON.stringify([{ ...artist, images: [{ url: "javascript:alert(1)", width: 1, height: 1 }] }])];
		for (const id of ids) {
			for (const rows of wrong) {
				await d.put("lists", { v: 1, rows, playlist: null }, ["me", id]);
				await d.put("index", { version: null, savedAt: 1, usedAt: 1, size: 1, total: null }, ["me", id]);
				await expect(readList("me", id), `${id} ${rows}`).resolves.toBeUndefined();
			}
		}
		close();
	});

	it("never drops a playlist to make room for albums", async () => {
		LIMITS.answers = 3;
		await saveList("me", "playlist:p1", { version: "s", total: 1, items: items.slice(0, 1), playlist: null });
		for (const id of ["a", "b", "c", "d", "e"]) {
			await saveList("me", `artist-albums:${id}`, { version: null, total: null, items: [album], playlist: null });
			await new Promise((r) => setTimeout(r, 2));
		}
		expect(await readList("me", "playlist:p1")).toBeDefined();
		for (const id of ["a", "b"]) expect(await readList("me", `artist-albums:${id}`), id).toBeUndefined();
		for (const id of ["c", "d", "e"]) expect(await readList("me", `artist-albums:${id}`), id).toBeDefined();
	});

	it("keeps within the size budget, never dropping the list just saved", async () => {
		const many = Array.from({ length: 200 }, (_, i) => ({ addedAt: null, track: song(`s${i}`) }));
		await saveList("me", "playlist:a", { version: "a", total: 200, items: many, playlist: null });
		const { d, close } = await raw();
		const size = (await d.get("index", ["me", "playlist:a"])).size;
		close();
		LIMITS.size = size * 2.5;
		await saveList("me", "playlist:b", { version: "b", total: 200, items: many, playlist: null });
		await saveList("me", "playlist:c", { version: "c", total: 200, items: many, playlist: null });
		expect(await readList("me", "playlist:a")).toBeUndefined();
		expect(await readList("me", "playlist:b")).toBeDefined();
		expect(await readList("me", "playlist:c")).toBeDefined();
		LIMITS.size = size;
		await saveList("me", "playlist:c", { version: "c2", total: 200, items: many, playlist: null });
		expect(await readList("me", "playlist:c")).toBeUndefined();
	});

	it("holds one account's lists: another account's use empties it", async () => {
		await saveList("me", "playlist:p1", { version: "snap-1", total: 5, items, playlist });
		await closeLibraryCacheForTests();
		expect(await readList("someone-else", "playlist:p1")).toBeUndefined();
		await closeLibraryCacheForTests();
		expect(await readList("me", "playlist:p1")).toBeUndefined();
	});

	it("forgets New releases' cache of another account once this one's lists are used, and keeps this one's", async () => {
		const keepReleases = async (account: string) => {
			const d = await openDB("ss.releases", 1, {
				upgrade: (db) => ["artists", "playlists", "meta"].forEach((store) => db.createObjectStore(store)),
			});
			await d.put("meta", account, "account");
			d.close();
		};
		const releasesKept = async () => (await indexedDB.databases()).some((d) => d.name === "ss.releases");
		await keepReleases("user:me");
		await saveList("me", "liked", { version: null, total: 5, items, playlist: null });
		await new Promise((resolve) => setTimeout(resolve, 50));
		expect(await releasesKept()).toBe(true);
		// Signed out and in as someone else in a version without New releases (1.3.0).
		await closeLibraryCacheForTests();
		expect(await readList("someone-else", "liked")).toBeUndefined();
		await vi.waitFor(async () => expect(await releasesKept()).toBe(false));
	});

	it("tells New releases each kept playlist's artists, without counting as opening it", async () => {
		await closeLibraryCacheForTests();
		await new Promise((done) => {
			const deleting = indexedDB.deleteDatabase("ss.library");
			deleting.onsuccess = deleting.onerror = deleting.onblocked = done;
		});
		expect(await keptPlaylistArtists("me")).toEqual([]);
		expect((await indexedDB.databases()).map((x) => x.name)).not.toContain("ss.library");
		const featuring = { addedAt: null, track: song("t9", { artists: [{ id: "a1", name: "Artist", uri: "" }, { id: "a2", name: "Guest", uri: "" }] }) };
		await saveList("me", "playlist:p1", { version: "snap-1", total: 5, items: [...items, featuring], playlist });
		await saveList("me", "playlist:p2", { version: "snap-1", total: 1, items: [featuring], playlist });
		await saveList("me", "liked", { version: null, total: 5, items, playlist: null });
		const { d, close } = await raw();
		const usedAt = (await d.get("index", ["me", "playlist:p1"])).usedAt;
		await d.put("lists", { v: 1, rows: "{not json", playlist: null }, ["me", "playlist:bad"]);
		await d.put("index", { version: null, savedAt: 1, usedAt: 1, size: 1, total: null }, ["me", "playlist:bad"]);
		close();
		const kept = await keptPlaylistArtists("me");
		expect(kept.map((p) => p.id).sort()).toEqual(["p1", "p2"]);
		const p1 = kept.find((p) => p.id === "p1")?.artists;
		expect(p1).toContainEqual(["a2", "Guest", 1]);
		expect(p1?.find(([id]) => id === "a1")?.[2]).toBeGreaterThanOrEqual(2);
		const after = await raw();
		expect((await after.d.get("index", ["me", "playlist:p1"])).usedAt).toBe(usedAt);
		after.close();
		expect(await keptPlaylistArtists("someone-else")).toEqual([]);
	});

	it("applies changes made here one after another, none lost", async () => {
		await saveList("me", "liked", { version: null, total: 0, items: [], playlist: null });
		await Promise.all(
			["x", "y", "z"].map((id) =>
				updateList("me", "liked", (kept) => ({
					...kept,
					total: (kept.total ?? 0) + 1,
					items: [{ addedAt: null, track: song(id) }, ...kept.items],
				})),
			),
		);
		const kept = await readList("me", "liked");
		expect(kept?.items.map((i) => i.track.id)).toEqual(["z", "y", "x"]);
		expect(kept?.total).toBe(3);
		await updateList("me", "playlist:none", (k) => k);
		expect(await readList("me", "playlist:none")).toBeUndefined();
	});

	it("forgets one list, or all of them", async () => {
		await saveList("me", "playlist:p1", { version: "snap-1", total: 5, items, playlist });
		await saveList("me", "liked", { version: null, total: 5, items, playlist: null });
		await forgetList("me", "playlist:p1");
		expect(await readList("me", "playlist:p1")).toBeUndefined();
		expect(await readList("me", "liked")).toBeDefined();
		await clearLibraryCache();
		expect(await readList("me", "liked")).toBeUndefined();
	});

	it("makes room when storage is full, and works on without storage", async () => {
		await saveList("me", "liked", { version: null, total: 5, items, playlist: null });
		const put = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => {
			throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
		});
		await expect(
			saveList("me", "playlist:p1", { version: "snap-1", total: 5, items, playlist }),
		).resolves.toBeUndefined();
		put.mockRestore();
		expect(await readList("me", "liked")).toBeUndefined();

		await closeLibraryCacheForTests();
		vi.spyOn(indexedDB, "open").mockImplementation(() => {
			throw new DOMException("The operation is insecure.", "SecurityError");
		});
		await expect(saveList("me", "liked", { version: null, total: 5, items, playlist: null })).resolves.toBeUndefined();
		await expect(readList("me", "liked")).resolves.toBeUndefined();
		await expect(updateList("me", "liked", (k) => k)).resolves.toBeUndefined();
		await expect(clearLibraryCache()).resolves.toBeUndefined();
	});
});
