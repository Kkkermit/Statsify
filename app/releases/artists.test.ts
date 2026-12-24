import { describe, expect, it } from "vitest";
import type { PlaylistItem, Track } from "../spotify/types";
import { artistsOf, rankArtists } from "./artists";

const item = (...artists: [string, string][]): PlaylistItem => ({
	addedAt: null,
	track: { artists: artists.map(([id, name]) => ({ id, name, uri: `spotify:artist:${id}` })) } as Track,
});

describe("the artists to check", () => {
	it("counts each artist's songs in a playlist, features too, and skips local files", () => {
		const counts = artistsOf([
			item(["a", "Ann"]),
			item(["a", "Ann"], ["b", "Bo"]),
			item(["", "Local artist"]),
			item(["not an id!", "X"]),
		]);
		expect(counts).toEqual([
			["a", "Ann", 2],
			["b", "Bo", 1],
		]);
	});

	it("ranks by songs in playlists, ten more for following, five for a top artist (once)", () => {
		const ranked = rankArtists({
			playlists: [
				[
					["a", "Ann", 12],
					["b", "Bo", 3],
				],
				[["b", "Bo", 2]],
			],
			followed: [
				{ id: "c", name: "Cy" },
				{ id: "b", name: "Bo" },
				{ id: "c", name: "Cy" },
			],
			top: [
				{ id: "d", name: "Di" },
				{ id: "d", name: "Di" },
				{ id: "b", name: "Bo" },
			],
		});
		expect(ranked.map((a) => [a.id, a.score])).toEqual([
			["b", 20],
			["a", 12],
			["c", 10],
			["d", 5],
		]);
	});

	it("checks at most the top ones, in a fixed order for ties", () => {
		const followed = Array.from({ length: 200 }, (_, i) => ({
			id: `id${i}`,
			name: `Artist ${String(i).padStart(3, "0")}`,
		}));
		const ranked = rankArtists({ playlists: [], followed, top: [] });
		expect(ranked).toHaveLength(150);
		expect(ranked[0].name).toBe("Artist 000");
		expect(rankArtists({ playlists: [], followed, top: [] }, 3).map((a) => a.id)).toEqual(["id0", "id1", "id2"]);
	});

	it("takes nothing it can't use", () => {
		const ranked = rankArtists({
			playlists: [
				[
					["__proto__", "x", 1],
					["neg", "N", -3],
				],
			],
			followed: [{ id: "", name: "Nobody" }],
			top: [{ id: "ok", name: "" }],
		});
		expect(ranked).toEqual([{ id: "ok", name: "Unknown artist", score: 5 }]);
	});
});
