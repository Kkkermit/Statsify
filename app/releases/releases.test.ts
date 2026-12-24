import { describe, expect, it } from "vitest";
import type { ArtistAlbum } from "../spotify/types";
import {
	countUnseen,
	dayOffset,
	dedupe,
	groupByWeek,
	isWithin,
	KEEP_DAYS,
	mergeReleases,
	releaseDay,
	toRelease,
	visibleReleases,
	type Release,
} from "./releases";

/** Thursday 24 December 2026, 3 PM local time. */
const NOW = new Date(2026, 11, 24, 15).getTime();
const day = (y: number, m: number, d: number) => new Date(y, m - 1, d).getTime();
const iso = (t: number) => {
	const d = new Date(t);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const daysAgo = (n: number) => iso(dayOffset(NOW, -n));

let next = 0;
function album(patch: Partial<ArtistAlbum> = {}): ArtistAlbum {
	next += 1;
	return {
		id: `album${next}`,
		name: `Album ${next}`,
		uri: `spotify:album:album${next}`,
		images: [],
		albumType: "album",
		releaseDate: daysAgo(2),
		releaseYear: 2026,
		artists: [{ id: "artist1", name: "Artist", uri: "spotify:artist:artist1" }],
		group: "album",
		totalTracks: 10,
		...patch,
	};
}

const release = (patch: Partial<ArtistAlbum> = {}, foundAt = NOW) => toRelease(album(patch), NOW, foundAt) as Release;

describe("what counts as a new release", () => {
	it("is an album or a single (EPs are singles), never a compilation or an appearance", () => {
		expect(release({ albumType: "album" }).kind).toBe("album");
		expect(release({ albumType: "single", group: "single" }).kind).toBe("single");
		expect(release({ albumType: "ep" }).kind).toBe("single");
		expect(toRelease(album({ albumType: "compilation" }), NOW, NOW)).toBeNull();
		expect(toRelease(album({ albumType: "album", group: "compilation" }), NOW, NOW)).toBeNull();
		expect(toRelease(album({ albumType: "single", group: "appears_on" }), NOW, NOW)).toBeNull();
	});

	it("is out by today, and no older than the days it's kept", () => {
		expect(release({ releaseDate: iso(NOW) }).day).toBe(day(2026, 12, 24));
		expect(toRelease(album({ releaseDate: daysAgo(-1) }), NOW, NOW)).toBeNull();
		expect(release({ releaseDate: daysAgo(KEEP_DAYS) })).not.toBeNull();
		expect(toRelease(album({ releaseDate: daysAgo(KEEP_DAYS + 1) }), NOW, NOW)).toBeNull();
	});

	it("needs a day, or a month when it's this one", () => {
		expect(release({ releaseDate: "2026-12" }).day).toBe(day(2026, 12, 1));
		expect(toRelease(album({ releaseDate: "2026-11" }), NOW, NOW)).toBeNull();
		expect(toRelease(album({ releaseDate: "2026" }), NOW, NOW)).toBeNull();
		for (const bad of ["2026-02-31", "2026-13-01", "26-12-01", "", "2026-12-24T00:00"])
			expect(toRelease(album({ releaseDate: bad }), NOW, NOW)).toBeNull();
		expect(releaseDay("2024-02-29")).toEqual({ day: day(2024, 2, 29), precision: "day" });
	});

	it("counts within a period by calendar days, and a release of this month by its month", () => {
		expect(isWithin(release({ releaseDate: daysAgo(7) }), 7, NOW)).toBe(true);
		expect(isWithin(release({ releaseDate: daysAgo(8) }), 7, NOW)).toBe(false);
		expect(isWithin(release({ releaseDate: daysAgo(29) }), 30, NOW)).toBe(true);
		const month = release({ releaseDate: "2026-12" });
		expect(isWithin(month, 7, NOW)).toBe(true);
		// Kept into January, it's no longer this month's.
		expect(isWithin(month, 90, new Date(2027, 0, 2).getTime())).toBe(false);
	});

	it("keeps one of each, by id and by artist, name and kind", () => {
		const a = release({ id: "same", artists: [{ id: "artist1", name: "Artist", uri: "" }] }, NOW - 5000);
		const b = release({ id: "same", artists: [{ id: "artist2", name: "Other", uri: "" }] }, NOW - 1000);
		// A clean copy of an album, under another id, with fewer songs.
		const clean = release({ id: "clean", name: "Café Nights!", totalTracks: 9, releaseDate: daysAgo(3) });
		const explicit = release({ id: "explicit", name: "cafe nights", totalTracks: 10, releaseDate: daysAgo(3) });
		const single = release({ id: "single", name: "Cafe Nights", albumType: "single", releaseDate: daysAgo(3) });
		const out = dedupe([a, b, clean, explicit, single]);
		expect(out.map((r) => r.id).sort()).toEqual(["explicit", "same", "single"]);
		expect(out.find((r) => r.id === "same")?.foundAt).toBe(NOW - 5000);
		// Newest first.
		expect(out[0].day).toBeGreaterThanOrEqual(out[1].day);
	});

	it("keeps releases named only with symbols or emoji apart", () => {
		const names = ["÷", "+", "💔", "💔 (Explicit)"];
		const list = dedupe(names.map((name) => release({ name, albumType: "single" })));
		expect(list.map((r) => r.name).sort()).toEqual([...names].sort());
	});

	it("shows the period and kinds chosen", () => {
		const list = dedupe([
			release({ albumType: "single", releaseDate: daysAgo(1) }),
			release({ releaseDate: daysAgo(10) }),
			release({ releaseDate: daysAgo(40) }),
		]);
		expect(visibleReleases(list, 7, "all", NOW)).toHaveLength(1);
		expect(visibleReleases(list, 14, "albums", NOW)).toHaveLength(1);
		expect(visibleReleases(list, 90, "singles", NOW)).toHaveLength(1);
		expect(visibleReleases(list, 90, "all", NOW)).toHaveLength(3);
	});
});

describe("keeping releases between checks", () => {
	it("remembers when each was found, and keeps those the list drops until they're too old", () => {
		const first = album({ releaseDate: daysAgo(4) });
		const kept = mergeReleases([], [first], NOW - 3_600_000, false);
		expect(kept[0].foundAt).toBe(NOW - 3_600_000);
		const later = album({ releaseDate: daysAgo(0) });
		const merged = mergeReleases(kept, [later], NOW, false);
		expect(merged.map((r) => r.id).sort()).toEqual([first.id, later.id].sort());
		expect(merged.find((r) => r.id === first.id)?.foundAt).toBe(NOW - 3_600_000);
		expect(merged.find((r) => r.id === later.id)?.foundAt).toBe(NOW);
		const old = { ...kept[0], day: dayOffset(NOW, -KEEP_DAYS - 1) };
		expect(mergeReleases([old], [], NOW, false)).toEqual([]);
	});

	it("dates an artist's releases on their first check by when they came out: no news to someone new", () => {
		const [r] = mergeReleases([], [album({ releaseDate: daysAgo(5) })], NOW, true);
		expect(r.foundAt).toBe(dayOffset(NOW, -5));
	});

	it("counts as unseen only what was found after the last look", () => {
		const list = [release({}, NOW - 10), release({}, NOW + 10)];
		expect(countUnseen(list, NOW)).toBe(1);
		expect(countUnseen(list, undefined)).toBe(0);
	});
});

describe("grouping", () => {
	it("splits by calendar weeks from Monday", () => {
		// Monday 21 December is this week; the 14th to the 20th last week.
		const list = dedupe([
			release({ releaseDate: "2026-12-21" }),
			release({ releaseDate: "2026-12-20" }),
			release({ releaseDate: "2026-12-14" }),
			release({ releaseDate: "2026-12-13" }),
		]);
		expect(groupByWeek(list, NOW).map((g) => [g.label, g.releases.length])).toEqual([
			["This week", 1],
			["Last week", 2],
			["Earlier", 1],
		]);
		expect(groupByWeek([], NOW)).toEqual([]);
	});
});
