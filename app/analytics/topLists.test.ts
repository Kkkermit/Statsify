import { describe, expect, it } from "vitest";
import { formatCompact, formatDuration, formatListening } from "../lib/format";
import { pickImage } from "../lib/images";
import { resolveTheme, transparencyVars } from "../settings/apply";
import type { Artist, Track } from "../spotify/types";
import { decades, genreBreakdown, popularityExtremes, rankMovement, tasteShift, topAlbumsFromTracks, trackStats } from "./topLists";

const track = (id: string, opts: Omit<Partial<Track>, "album"> & { year?: number; artist?: string; album?: string } = {}): Track => ({
	id,
	kind: "track",
	name: `Track ${id}`,
	uri: `spotify:track:${id}`,
	durationMs: opts.durationMs ?? 200_000,
	explicit: opts.explicit ?? false,
	popularity: opts.popularity ?? null,
	previewUrl: null,
	artists: [{ id: opts.artist ?? "a", name: opts.artist ?? "A", uri: "" }],
	album: { id: opts.album ?? `al-${id}`, name: opts.album ?? `Album ${id}`, uri: "", images: [], albumType: "album", releaseDate: null, releaseYear: opts.year ?? null, artists: [] },
	trackNumber: null,
	isLocal: false,
	url: "",
});

const artist = (id: string, genres: string[]): Artist => ({ id, name: id, uri: "", images: [], genres, followers: null });

describe("top-list insights", () => {
	it("computes rank movement against a longer range", () => {
		const m = rankMovement([track("1"), track("2"), track("3")], [track("2"), track("1")]);
		expect(m.get("1")).toBe(1); // was #2, now #1
		expect(m.get("2")).toBe(-1);
		expect(m.get("3")).toBeNull(); // new entry
	});

	it("splits rising, loyal and fading", () => {
		const s = tasteShift([track("new"), track("loyal")], [track("loyal")], [track("loyal"), track("old")]);
		expect(s.rising.map((t) => t.id)).toEqual(["new"]);
		expect(s.loyal.map((t) => t.id)).toEqual(["loyal"]);
		expect(s.fading.map((t) => t.id)).toEqual(["old"]);
	});

	it("weights genres by artist rank and copes with no genres", () => {
		const g = genreBreakdown([artist("x", ["pop", "rock"]), artist("y", ["rock"])]);
		expect(g[0].name).toBe("rock");
		expect(g.reduce((n, r) => n + r.weight, 0)).toBeCloseTo(1);
		expect(genreBreakdown([artist("z", [])])).toEqual([]);
	});

	it("groups release decades", () => {
		expect(decades([track("1", { year: 1994 }), track("2", { year: 1999 }), track("3", { year: 2021 }), track("4")])).toEqual([
			{ decade: 1990, label: "1990s", count: 2 },
			{ decade: 2020, label: "2020s", count: 1 },
		]);
	});

	it("only reports popularity when Spotify provides it", () => {
		expect(trackStats([track("1"), track("2")]).avgPopularity).toBeNull();
		expect(trackStats([track("1", { popularity: 40 }), track("2", { popularity: 60 })]).avgPopularity).toBe(50);
		expect(popularityExtremes([track("1")])).toBeNull();
		const ex = popularityExtremes([10, 90, 50, 30, 70].map((p, i) => track(String(i), { popularity: p })))!;
		expect(ex.most[0].popularity).toBe(90);
		expect(ex.least[0].popularity).toBe(10);
	});

	it("never puts a song among both the most and the least popular", () => {
		const six = popularityExtremes([90, 80, 70, 30, 20, 10].map((p, i) => track(String(i), { popularity: p })))!;
		expect(six.most.map((t) => t.popularity)).toEqual([90, 80, 70]);
		expect(six.least.map((t) => t.popularity)).toEqual([10, 20, 30]);
		const twelve = popularityExtremes(Array.from({ length: 12 }, (_, i) => track(String(i), { popularity: 100 - i })))!;
		expect(twelve.most.map((t) => t.popularity)).toEqual([100, 99, 98, 97, 96]);
		expect(twelve.least.map((t) => t.popularity)).toEqual([89, 90, 91, 92, 93]);
	});

	it("weights genres by artist rank, exactly", () => {
		// Weights 1, 1/√2 and 1/√3; "rock" has the first and third.
		const g = genreBreakdown([artist("x", ["rock"]), artist("y", ["pop"]), artist("z", ["rock"])]);
		const total = 1 + 1 / Math.SQRT2 + 1 / Math.sqrt(3);
		expect(g.map((r) => r.name)).toEqual(["rock", "pop"]);
		expect(g[0].weight).toBeCloseTo((1 + 1 / Math.sqrt(3)) / total);
		expect(g[0].count).toBe(2);
		expect(g[1].weight).toBeCloseTo(1 / Math.SQRT2 / total);
	});

	it("averages lengths and release years over the tracks that have them", () => {
		const s = trackStats([track("1", { durationMs: 100_000, year: 1990 }), track("2", { durationMs: 200_000, year: 2001 }), track("3", { durationMs: 300_000 })]);
		expect(s).toMatchObject({ count: 3, avgDurationMs: 200_000, totalDurationMs: 600_000, avgReleaseYear: 1996 });
	});

	it("measures explicit share and artist variety", () => {
		const s = trackStats([track("1", { explicit: true, artist: "a" }), track("2", { artist: "a" }), track("3", { artist: "b" }), track("4", { artist: "c" })]);
		expect(s.explicitShare).toBe(0.25);
		expect(s.uniqueArtists).toBe(3);
		expect(s.diversity).toBe(0.75);
	});

	it("ranks albums from top tracks", () => {
		const albums = topAlbumsFromTracks([track("1", { album: "x" }), track("2", { album: "y" }), track("3", { album: "x" })]);
		expect(albums[0]).toMatchObject({ id: "x", tracks: 2 });
	});
});

describe("formatting & settings helpers", () => {
	it("formats durations and listening time", () => {
		expect(formatDuration(187_000)).toBe("3:07");
		expect(formatDuration(3_725_000)).toBe("1:02:05");
		expect(formatListening(45 * 60_000)).toBe("45 min");
		expect(formatListening(192 * 60_000)).toBe("3 h 12 min");
		expect(formatListening(52 * 3_600_000)).toBe("2 d 4 h");
		expect(formatCompact(1284)).toBe("1,284");
	});

	it("picks the smallest sharp image", () => {
		const imgs = [
			{ url: "640", width: 640, height: 640 },
			{ url: "300", width: 300, height: 300 },
			{ url: "64", width: 64, height: 64 },
		];
		expect(pickImage(imgs, 48)).toBe("64");
		expect(pickImage(imgs, 200)).toBe("300");
		expect(pickImage(imgs, 500)).toBe("640");
		expect(pickImage([], 100)).toBeUndefined();
	});

	it("keeps panels more opaque than the background", () => {
		expect(transparencyVars(false, 80)).toEqual({ bg: 1, surface: 1 });
		const v = transparencyVars(true, 60);
		expect(v.bg).toBeCloseTo(0.4);
		expect(v.surface).toBeGreaterThan(v.bg);
		expect(transparencyVars(true, 500).bg).toBeCloseTo(0.1);
	});

	it("resolves the system theme", () => {
		expect(resolveTheme("system", true)).toBe("light");
		expect(resolveTheme("system", false)).toBe("midnight");
		expect(resolveTheme("forest", true)).toBe("forest");
	});
});
