import { afterEach, expect, it } from "vitest";
import { emptyArt, readArt, writeArt } from "./artCache";

afterEach(() => localStorage.clear());

it("keeps to about a quarter of localStorage, dropping the oldest look-ups first", () => {
	const cache = emptyArt();
	const id = (kind: string, i: number) => `${kind}${i}`.padEnd(22, "0");
	const img = [
		"https://i.scdn.co/image/ab67616d00001e02ff9ca10b55ce82ae553c8228",
		"https://i.scdn.co/image/ab67616d0000b273ff9ca10b55ce82ae553c8228",
	];
	for (let i = 0; i < 12_000; i++) {
		const artists: [string, string][] = [[id("artist", i), `An artist's name ${i}`]];
		cache.tracks[id("track", i)] = {
			img,
			artists,
			album: id("album", i),
			name: `A song's title of some length ${i}`,
			at: i,
		};
		cache.artists[id("artist", i)] = { img, genres: ["indie rock", "dream pop"], name: `An artist's name ${i}`, at: i };
		cache.albums[id("album", i)] = { img, artists, name: `An album's title ${i}`, at: i };
		cache.names[`an artist's name ${i}`] = id("artist", i);
	}
	writeArt(cache);
	expect(localStorage.getItem("ss.art")?.length).toBeLessThan(1_500_000);
	const kept = readArt();
	for (const table of [kept.tracks, kept.artists, kept.albums]) {
		const ages = Object.values(table).map((e) => e.at);
		expect(ages.length).toBeGreaterThan(300);
		expect(Math.min(...ages)).toBe(12_000 - ages.length);
	}
	expect(kept.names["an artist's name 11999"]).toBe(id("artist", 11_999));
	expect(Object.keys(kept.names).length).toBeLessThanOrEqual(4_000);
});
