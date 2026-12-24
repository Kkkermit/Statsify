import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { usePlayer } from "../../player/store";
import { toRelease } from "../../releases/releases";
import { enterDemo, signOut } from "../auth";
import * as api from "../endpoints";
import { artistAlbum } from "../releaseEndpoints";
import { demoRequest, resetDemoPlayer } from "./api";
import { demoCatalog } from "./data";
import { demoReleases } from "./releases";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- raw Spotify JSON
type Raw = any;

/** FNV-1a over the UTF-16 code units, with the length: enough to see any change. */
function fingerprint(text: string): string {
	let hash = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193) >>> 0;
	return `${hash.toString(16)}:${text.length}`;
}

beforeEach(() => {
	enterDemo();
	resetDemoPlayer();
	usePlayer.getState().resetAll();
});
afterEach(() => signOut());

describe("the demo's new releases", () => {
	it("leave the demo catalogue exactly as it was", () => {
		const cat = demoCatalog();
		demoReleases();
		// Numbers to 12 digits: Node's maths functions differ in the last digit from one version to the
		// next (22 and 26 do), which would change the fingerprint with nothing else changed.
		const json = JSON.stringify({ ...cat, affinity: [...cat.affinity] }, (_, v: unknown) =>
			typeof v === "number" ? Number(v.toPrecision(12)) : v,
		);
		// Taken from 1.3.0's catalogue, before New releases came to the demo (the same on Node 22 and 26).
		expect(fingerprint(json)).toBe("1025628f:2023482");
	});

	it("are by artists the demo listener follows, dated from today, with the cases to leave out", () => {
		const now = Date.now();
		const { albums } = demoReleases(now);
		expect(albums).toHaveLength(12);
		expect(albums.every((a: Raw) => demoCatalog().followed.includes(a.artists[0].id))).toBe(true);
		const counted = albums.filter((a: Raw) => toRelease(artistAlbum(a), now, now));
		// A dozen, less the one still to come and the compilation.
		expect(counted).toHaveLength(10);
		expect(albums.filter((a: Raw) => a.release_date_precision === "month")).toHaveLength(1);
	});

	it("come back by group, newest first, a page at a time with next links", async () => {
		const { albums } = demoReleases();
		const artist = albums[0].artists[0].id;
		const first = await demoRequest<Raw>(`/artists/${artist}/albums?include_groups=album,single&limit=2`, "GET");
		expect(first.items).toHaveLength(Math.min(2, first.total));
		const all: Raw[] = [];
		let next: string | null = `/artists/${artist}/albums?include_groups=album,single&limit=2`;
		while (next) {
			const page: Raw = await demoRequest<Raw>(next, "GET");
			all.push(...page.items);
			next = page.next;
		}
		expect(all).toHaveLength(first.total);
		const groups = all.map((a) => a.album_group);
		expect(groups).toEqual([...groups].sort((a, b) => (a === b ? 0 : a === "album" ? -1 : 1)));
		for (const group of ["album", "single"]) {
			const dates = all.filter((a) => a.album_group === group).map((a) => a.release_date);
			expect(dates).toEqual([...dates].sort().reverse());
		}
		const singles = await demoRequest<Raw>(`/artists/${artist}/albums?include_groups=single&limit=10`, "GET");
		expect(singles.items.every((a: Raw) => a.album_group === "single")).toBe(true);
		// The artist page's own list includes them.
		expect((await api.getArtistAlbums(artist)).some((a) => a.id === albums[0].id)).toBe(true);
	});

	it("open as albums and play", async () => {
		const { albums } = demoReleases();
		const album = await api.getAlbum(albums[1].id);
		expect(album.tracks.length).toBe(albums[1].total_tracks);
		await usePlayer.getState().playContext(album.uri);
		await usePlayer.getState().refresh();
		expect(usePlayer.getState().state?.item?.album.id).toBe(albums[1].id);
		expect(usePlayer.getState().state?.context?.uri).toBe(album.uri);
	});
});
