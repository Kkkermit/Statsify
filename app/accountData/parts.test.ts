import { describe, expect, it } from "vitest";
import { CAPS, joinOffers, mergePart, sanitizeAccountData, sanitizeParts, text } from "./parts";
import { PART_IDS, type Parts } from "./types";

const at = (year: number) => Date.UTC(year, 0, 1);
const song = (name: string) => ({ name, artist: "Band", album: null, uri: null });

describe("checking the parts", () => {
	it("keeps a playlist's songs the right ones when a damaged song is left out", () => {
		const { playlists } = sanitizeParts({
			playlists: {
				songs: [song("One"), { name: 5 }, song("Three")],
				lists: [{ name: "Mix", songs: [2, 1, 0, 9, -1, 0.5, "0"], others: 0 }],
			},
		});
		expect(playlists!.lists[0]!.songs.map((i) => playlists!.songs[i]!.name)).toEqual(["Three", "One"]);
	});

	it("caps every list, keeping the newest of what has a date", () => {
		const searches = Array.from({ length: CAPS.searches + 10 }, (_, i) => ({ at: at(2020) + i, query: `q${i}` }));
		const checked = sanitizeParts({
			searches: { searches },
			interests: { interests: Array.from({ length: 6_000 }, (_, i) => `i${i}`) },
		});
		expect(checked.searches!.searches).toHaveLength(CAPS.searches);
		expect(checked.searches!.searches[0]!.query).toBe(`q${CAPS.searches + 9}`);
		expect(checked.interests!.interests).toHaveLength(5_000);
	});

	it("lists a Wrapped artist and story once each", () => {
		const artist = { uri: "spotify:artist:one", ranks: [1] };
		const story = { day: "2026-06-21", title: "The longest day", text: null };
		const more = { race: [artist, { ...artist, ranks: [2] }], stories: [story, story, { ...story, title: "Another" }] };
		const { recaps } = sanitizeParts({ recaps: { wrapped: [{ year: 2026, more }] } });
		expect(recaps!.wrapped[0].more!.race.map((r) => r.ranks[0])).toEqual([1]);
		expect(recaps!.wrapped[0].more!.stories.map((s) => s.title)).toEqual(["The longest day", "Another"]);
	});

	it("refuses a share of more than everything", () => {
		const share = (value: number) => ({ day: "2026-06-07", kind: "share", about: [{ name: "Mix" }], value });
		const { recaps } = sanitizeParts({
			recaps: {
				wrapped: [{ year: 2025, more: { moods: { night: 5_000, chill: 100 } } }],
				moments: [share(101), { ...share(42), day: "2026-06-14" }],
			},
		});
		expect(recaps!.wrapped[0].more!.moods).toMatchObject({ night: null, chill: 100 });
		expect(recaps!.moments.map((m) => m.value)).toEqual([42, null]);
	});

	it("cuts long text between characters", () => {
		expect(text(`${"a".repeat(CAPS.short - 1)}😀`)).toBe("a".repeat(CAPS.short - 1));
	});

	it("drops anything that isn't a part, or a part with nothing in it, whatever storage holds", () => {
		for (const raw of [null, 5, "x", [], { searches: null }, { searches: { searches: [null, 1, {}] } }]) {
			expect(sanitizeParts(raw)).toEqual({});
		}
		const hostile = JSON.parse('{"__proto__":{"library":{}},"constructor":{},"payments":{"card":1}}') as unknown;
		expect(sanitizeParts(hostile)).toEqual({});
		expect(sanitizeAccountData({ version: 1, owner: "you", parts: {}, importedAt: {} }, "me")).toBeNull();
		expect(sanitizeAccountData({ version: 2, owner: "me", parts: {}, importedAt: {} }, "me")).toBeNull();
	});
});

describe("a second import", () => {
	const merge = (before: Partial<Parts>, now: Partial<Parts>) => {
		const kept = sanitizeParts(before);
		const found = sanitizeParts(now);
		for (const id of PART_IDS) mergePart(kept, id, found);
		return kept;
	};

	it("adds what covers another period, once, in whichever order they come", () => {
		const search = (year: number) => ({ at: at(year), query: `in ${year}`, opened: [] });
		const wrapped = (year: number, ms: number) =>
			sanitizeParts({ recaps: { wrapped: [{ year, ms }], months: [] } }).recaps!;
		const older = {
			searches: { searches: [search(2022), search(2021)] },
			recaps: wrapped(2021, 1),
		};
		const newer = {
			searches: { searches: [search(2023), search(2022)] },
			recaps: wrapped(2022, 2),
		};
		for (const kept of [merge(older, newer), merge(newer, older)]) {
			expect(kept.searches!.searches.map((s) => s.query)).toEqual(["in 2023", "in 2022", "in 2021"]);
			expect(kept.recaps!.wrapped.map((w) => w.year)).toEqual([2022, 2021]);
		}
	});

	it("adds weeks and highlights to months, and takes the later look at a week that was still going", () => {
		const entry = (name: string) => ({ name, artist: null, uri: null, streams: 3, ms: 1 });
		const week = (day: string, ms: number) => ({ week: day, ms, topSongs: [entry(`Song of ${day}`)] });
		const moment = (day: string) => ({ day, kind: "repeat", about: [{ name: "Tern", ms: null }], value: 9 });
		const recaps = (over: object) => sanitizeParts({ recaps: over });
		const older = recaps({
			months: [{ month: "2026-05", ms: 5, topArtists: [entry("Mara Vale")] }],
			weeks: [week("2026-06-08", 200), week("2026-06-01", 900)],
			moments: [moment("2026-06-07")],
		});
		const newer = recaps({
			weeks: [week("2026-06-15", 100), week("2026-06-08", 800)],
			moments: [moment("2026-06-14")],
		});
		for (const kept of [merge(older, newer), merge(newer, older)]) {
			expect(kept.recaps!.weeks.map((w) => [w.week, w.ms])).toEqual([
				["2026-06-15", 100],
				["2026-06-08", 800],
				["2026-06-01", 900],
			]);
			expect(kept.recaps!.months.map((m) => m.month)).toEqual(["2026-05"]);
			expect(kept.recaps!.moments.map((m) => m.day)).toEqual(["2026-06-14", "2026-06-07"]);
			expect(merge(kept, newer)).toEqual(kept);
		}
	});

	it("keeps the fuller recap of a month or a year, whichever export comes second", () => {
		const entry = (name: string) => ({ name, artist: null, uri: null, streams: 3, ms: 1 });
		const recaps = (over: object) => sanitizeParts({ recaps: over });
		const full = recaps({
			months: [{ month: "2026-05", ms: 9, streams: 420, topSongs: [entry("Tern")], topGenres: [entry("dream pop")] }],
			wrapped: [{ year: 2025, ms: 9, topSongs: [entry("Tern")], more: { daysListened: 300 } }],
		});
		const partial = recaps({
			months: [{ month: "2026-05", ms: 9, topSongs: [entry("Tern")] }],
			wrapped: [{ year: 2025, ms: 9, topSongs: [entry("Tern")] }],
		});
		expect(merge(full, partial)).toEqual(full);
		expect(merge(partial, full)).toEqual(full);
	});

	it("replaces what says how things are now", () => {
		const kept = merge(
			{ interests: { interests: ["Old"], codes: 9 } },
			{ interests: { interests: ["New"], codes: 2 } },
		);
		expect(kept.interests).toEqual({ interests: ["New"], codes: 2 });
	});

	it("keeps what the second one doesn't say", () => {
		const audiences = [{ artist: "Band", group: "Super listeners" }];
		const kept = merge(
			{
				taste: { notes: [{ text: "Mellow", at: at(2022) }], audiences },
				profile: { joinedAt: at(2015), followers: 1, following: 2, blocked: null },
				searches: { searches: [{ at: at(2022), query: "abba", opened: [] }] },
			},
			{
				taste: { notes: [{ text: "Loud", at: at(2023) }], audiences: [] },
				profile: { joinedAt: null, followers: 5, following: null, blocked: null },
			},
		);
		expect(kept.taste).toEqual({
			notes: [
				{ text: "Loud", at: at(2023) },
				{ text: "Mellow", at: at(2022) },
			],
			audiences,
		});
		expect(kept.profile).toEqual({ joinedAt: at(2015), followers: 5, following: 2, blocked: null });
		expect(kept.searches!.searches).toHaveLength(1);
	});

	it("keeps a show's latest rating, also when the older export comes second", () => {
		const rated = (stars: number, year: number) => ({
			podcasts: { ratings: [{ show: "Talk", stars, at: at(year) }], comments: [] },
		});
		for (const kept of [merge(rated(2, 2021), rated(5, 2023)), merge(rated(5, 2023), rated(2, 2021))]) {
			expect(kept.podcasts!.ratings).toEqual([{ show: "Talk", stars: 5, at: at(2023) }]);
		}
	});
});

describe("two imports waiting for an answer", () => {
	const mixes = (...lists: [name: string, year: number, ...songs: string[]][]): Partial<Parts> => {
		const songs = [...new Set(lists.flatMap(([, , ...names]) => names))];
		return sanitizeParts({
			playlists: {
				songs: songs.map(song),
				lists: lists.map(([name, year, ...names]) => ({
					name,
					changedAt: at(year),
					songs: names.map((n) => songs.indexOf(n)),
				})),
			},
		});
	};
	const read = ({ playlists }: Partial<Parts>) =>
		playlists!.lists.map((p) => `${p.name}: ${p.songs.map((i) => playlists!.songs[i]!.name).join(" ")}`).sort();

	it("offer a playlist once, as the later export has it, with those only one of them has", () => {
		const older = mixes(["Mix", 2023, "A", "B"], ["Mix", 2020, "C"], ["Mix", 2020, "D"], ["Gone since", 2021, "E"]);
		const newer = mixes(["Mix", 2024, "B", "F"], ["Mix", 2020, "C"], ["Mix", 2020, "D"], ["New", 2024, "A"]);
		const both = ["Gone since: E", "Mix: B F", "Mix: C", "Mix: D", "New: A"];
		expect(read(joinOffers(older, newer))).toEqual(both);
		expect(read(joinOffers(newer, older))).toEqual(both);
	});

	it("offer the rest as keeping one after the other would leave it", () => {
		const interests = (name: string) => ({ interests: { interests: [name], codes: 1 } });
		expect(joinOffers({ ...mixes(["Mix", 2023, "A"]), ...interests("Old") }, interests("New"))).toEqual({
			...mixes(["Mix", 2023, "A"]),
			...interests("New"),
		});
	});
});
