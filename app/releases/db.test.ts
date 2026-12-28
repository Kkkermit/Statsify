import { openDB } from "idb";
import { afterEach, describe, expect, it } from "vitest";
import { currentSession, enterDemo, signOut } from "../spotify/auth";
import { closeReleasesDbForTests, DB_NAME, openReleasesDb, sanitizeMeta, type ArtistRecord } from "./db";
import type { Release } from "./releases";
import { clearLibraryCache } from "../library/cache";

const release: Release = {
	id: "al1",
	name: "Album",
	uri: "spotify:album:al1",
	kind: "album",
	date: "2026-12-20",
	day: new Date(2026, 11, 20).getTime(),
	images: [{ url: "https://i.scdn.co/image/a", width: 640, height: 640 }],
	artists: [{ id: "a1", name: "Artist", uri: "spotify:artist:a1" }],
	tracks: 10,
	foundAt: 1,
};
const record: ArtistRecord = { id: "a1", name: "Artist", checkedAt: 1000, releases: [release], total: 12 };

afterEach(async () => {
	await closeReleasesDbForTests();
	await clearLibraryCache();
	localStorage.clear();
	signOut();
});

describe("what New releases keeps", () => {
	it("keeps one account's releases at a time", async () => {
		const mine = await openReleasesDb("user:me", currentSession());
		await mine.putArtist(record);
		await mine.putMeta("requests", [1, 2, 3]);
		await closeReleasesDbForTests();
		expect((await (await openReleasesDb("user:me", currentSession())).read()).artists).toEqual([record]);
		const theirs = await openReleasesDb("user:them", currentSession());
		expect(await theirs.read()).toEqual({ artists: [], playlists: [], meta: {} });
	});

	it("writes nothing for a session that has ended, and goes with the library cache", async () => {
		const kept = await openReleasesDb("user:me", currentSession());
		signOut();
		await kept.putArtist(record);
		expect((await kept.read()).artists).toEqual([]);
		await kept.putMeta("requests", [1]);
		await clearLibraryCache();
		await closeReleasesDbForTests();
		const names = (await indexedDB.databases()).map((d) => d.name);
		expect(names).not.toContain(DB_NAME);
	});

	it("keeps the demo's in memory only", async () => {
		enterDemo();
		const demo = await openReleasesDb("demo", currentSession());
		await demo.putArtist(record);
		expect((await demo.read()).artists).toEqual([record]);
		expect((await indexedDB.databases()).map((d) => d.name)).not.toContain(DB_NAME);
	});

	it("leaves out whatever it didn't write itself", async () => {
		await openReleasesDb("user:me", currentSession());
		await closeReleasesDbForTests();
		const d = await openDB(DB_NAME, 1);
		await d.put(
			"artists",
			{
				...record,
				releases: [
					release,
					{ ...release, id: "x", images: [{ url: "javascript:alert(1)", width: 1, height: 1 }] },
					{ ...release, id: "y", kind: "podcast" },
					null,
				],
			},
			"a1",
		);
		await d.put("artists", { id: "not an id", name: "x", checkedAt: 1, releases: [] }, "bad");
		await d.put(
			"playlists",
			{ id: "p1", snapshot: "s", readAt: 5, artists: [["a1", "Artist", 3], ["__proto__", "x", 1], "junk"] },
			"p1",
		);
		await d.put("meta", { at: 5, artists: [{ id: "a1", name: "Artist", score: 3 }, { id: "a2" }] }, "ranked");
		await d.put("meta", "not a list", "requests");
		await d.put(
			"meta",
			{
				startedAt: 6,
				finishedAt: "soon",
				pausedUntil: -1,
				breaks: 1.5,
				slowdown: 1000,
				checkNowAt: 7,
				failed: ["a1", 5],
			},
			"status",
		);
		d.close();
		const kept = await (await openReleasesDb("user:me", currentSession())).read();
		expect(kept.artists).toEqual([record]);
		expect(kept.playlists).toEqual([{ id: "p1", snapshot: "s", readAt: 5, artists: [["a1", "Artist", 3]] }]);
		expect(kept.meta).toEqual({
			ranked: { at: 5, artists: [{ id: "a1", name: "Artist", score: 3 }] },
			status: {
				startedAt: 6,
				finishedAt: null,
				pausedUntil: 0,
				resumeAt: 0,
				breaks: 0,
				slowdown: 8,
				checkNowAt: 7,
				failed: ["a1"],
			},
		});
		expect(sanitizeMeta({ requests: [3, "x", 1, Number.NaN] })).toEqual({ requests: [1, 3] });
	});
});
