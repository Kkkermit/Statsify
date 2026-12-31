/** A fictional export for the demo, over its catalogue, so every part has something to show. */
import { demoCatalog, mulberry32 } from "../spotify/demo/data";
import { sanitizeAccountData } from "./parts";
import { PART_IDS, type AccountData, type RecapEntry, type SavedSong } from "./types";

const DAY = 86_400_000;
const MISSPELT = [
	"satelite hearts",
	"that song from the advert",
	"songs to cook to",
	"rainy sunday",
	"live at the harbour",
];
const PROMPTS = [
	"Slow songs for a long train ride, nothing too sad",
	"Upbeat indie for a Friday evening, no songs I already know",
	"Instrumentals for writing, 90 minutes",
	"What people danced to in 1998",
];
/** As Spotify writes them. */
const INTERESTS = [
	"Interest | Food & Drink | Cooking | Cooking(1P)",
	"Interest | Hobbies | Hiking | Hiking and Outdoors(1P)",
	"Interest | Travel | City Breaks | City Breaks(1P)",
	"Interest | Music | Dream Pop | Dream Pop(1P)",
	"Interest | Music | Indie | Indie Pop(1P)",
	"Purchase Intent* | Home | Home and Garden | Home and Garden(1P)",
	"Purchase Intent* | Electronics | Headphones | Headphones(1P)",
	"1P_Event_Affinity_Harbour Lights Festival",
	"Custom Audience Example Coffee Company Business",
	"1P_Custom_Commuters_UK",
	"1P_Custom_Early_Risers_UK_21Aug2023",
	"1P_Custom_Podcast_Listeners",
];
/** `YYYY-MM-DD` by the clock here. */
const dayId = (d: Date) =>
	[d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-");

export function demoAccountData(): AccountData {
	const now = Date.now();
	const cat = demoCatalog();
	const rng = mulberry32(424);
	const byId = new Map(cat.tracks.map((t) => [t.id as string, t]));
	const song = (id: string): SavedSong => {
		const t = byId.get(id);
		return { name: t.name, artist: t.artists[0].name, album: t.album.name, uri: t.uri };
	};
	const ranked = cat.top.long_term.tracks;
	const artists = cat.top.long_term.artists.map((id) => cat.artists.find((a) => a.id === id));
	const recap = (items: { name: string; artist?: string; uri: string | null }[], most: number): RecapEntry[] =>
		items.map((x, i) => {
			const streams = Math.round(most / (1 + i * 0.35));
			return { name: x.name, artist: x.artist ?? null, uri: x.uri, streams, ms: streams * 201_000 };
		});
	const genres = [...new Set(artists.flatMap((a) => a.genres as string[]))];

	const searches = Array.from({ length: 640 }, () => {
		const r = rng();
		const artist = artists[Math.floor(rng() ** 2.4 * artists.length)];
		const track = byId.get(ranked[Math.floor(rng() * ranked.length)]);
		const [query, found] =
			r < 0.55
				? [artist.name, artist.uri]
				: r < 0.85
					? [track.name, track.uri]
					: [MISSPELT[Math.floor(rng() * MISSPELT.length)], null];
		const evening = 17 + Math.floor(rng() * 6);
		const at = new Date(now - Math.floor(rng() * 360) * DAY).setHours(
			rng() < 0.6 ? evening : 8 + Math.floor(rng() * 9),
			Math.floor(rng() * 60),
		);
		return {
			at: Math.min(at, now),
			query: (query as string).toLowerCase(),
			opened: found && rng() < 0.8 ? [found] : [],
		};
	});

	const index = new Map<string, number>();
	const lists = cat.playlists.slice(0, 13).map((p, i) => ({
		name: p.meta.name,
		changedAt: now - Math.floor(3 + i * i * 6.5) * DAY,
		followers: i % 4 === 1 ? 3 + i : 0,
		songs: p.trackIds.map((id) => index.get(id) ?? index.set(id, index.size).size - 1),
		others: i === 3 ? 2 : 0,
	}));

	const month = new Date(now);
	const months = Array.from({ length: 12 }, (_, i) => {
		const d = new Date(month.getFullYear(), month.getMonth() - 1 - i, 1);
		const from = (4 + i * 3) % 20;
		const streams = Math.round(620 + 260 * Math.sin(i / 1.7) + rng() * 120);
		return {
			month: dayId(d).slice(0, 7),
			streams,
			ms: streams * 198_000,
			topSongs: recap(ranked.slice(from, from + 5).map(song), 34),
			topArtists: recap(artists.slice(from % 9, (from % 9) + 5), 90),
			topGenres: recap(
				genres.slice(from % 7, (from % 7) + 5).map((name) => ({ name, uri: null })),
				160,
			),
		};
	});
	const year = month.getMonth() === 11 ? month.getFullYear() : month.getFullYear() - 1;

	const importedAt = now - 2 * DAY;
	/** The days of the week `ago` weeks before the import's. */
	const dayOfWeek = (ago: number, day: number) => {
		const d = new Date(importedAt);
		return dayId(new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7) - ago * 7 + day));
	};
	const weeks = Array.from({ length: 5 }, (_, i) => {
		const from = (i * 4) % 20;
		const streams = Math.round((i ? 150 : 60) + 50 * Math.cos(i) + rng() * 20);
		return {
			week: dayOfWeek(i, 0),
			ms: streams * 198_000,
			topSongs: recap(ranked.slice(from, from + 8).map(song), 14),
			topArtists: recap(artists.slice(from % 9, (from % 9) + 8), 31),
		};
	});
	/** Two neighbours swap places every third month. There's no December: Wrapped comes out before it's over. */
	const places = artists.slice(0, 5).map((): number[] => []);
	const order = places.map((_, i) => i);
	for (let m = 0; m < 11; m++) {
		const at = Math.floor(m / 3);
		if (m % 3 === 2) [order[at], order[at + 1]] = [order[at + 1], order[at]];
		order.forEach((artist, place) => places[artist].push(place + 1));
	}
	const names = {
		songs: ranked.map((id) => song(id).name),
		albums: ranked.map((id) => song(id).album as string),
		artists: artists.map((a) => a.name as string),
	};
	const about = (all: string[], ...ms: (number | null)[]) =>
		all.slice(0, ms.length).map((name, i) => ({ name, ms: ms[i] }));
	const MIN = 60_000;
	const moments = [
		{ kind: "time", of: "album", about: about([...new Set(names.albums)].slice(1), 131 * MIN, 88 * MIN, 45 * MIN) },
		{ kind: "repeat", about: about(names.songs.slice(3), null), value: 19 },
		{ kind: "milestone", about: about(names.artists, null, null, null), value: 1_840 * MIN },
		{ kind: "streak", about: about(names.artists.slice(2), null), value: 7 },
		{ kind: "share", about: about([cat.playlists[0].meta.name], null), value: 41 },
		{ kind: "early", about: about(names.songs.slice(8), null), value: 3_204, country: "GB" },
		{ kind: "pair", about: about(names.artists.slice(4), null, null) },
		{ kind: "standout", about: about(names.artists.slice(1), null), value: 96 * MIN, usual: 7 * MIN, country: "GB" },
		{ kind: "time", of: "mood", about: about(["dreamy", "late night"], 402 * MIN, 310 * MIN) },
	].map((m, i) => ({ ...m, day: dayOfWeek(1 + Math.floor(i / 2), 6) }));

	const data = {
		version: 1,
		owner: "demo",
		parts: {
			library: {
				songs: cat.saved.map((s) => song(s.trackId)),
				albums: cat.savedAlbums
					.map((id) => cat.albums.find((a) => a.id === id))
					.map((a) => ({ name: a.name, by: a.artists[0].name, uri: a.uri })),
				artists: cat.followed
					.map((id) => cat.artists.find((a) => a.id === id))
					.map((a) => ({ name: a.name, by: null, uri: a.uri })),
				shows: ["Morning Signal", "Field Notes Weekly", "The Long Commute"].map((name) => ({
					name,
					by: "Demo Audio",
					uri: null,
				})),
				episodes: [{ name: "The lighthouse keeper's record collection", by: "Field Notes Weekly", uri: null }],
				hiddenSongs: cat.tracks.slice(-3).map((t) => song(t.id)),
				hiddenArtists: cat.artists.slice(-2).map((a) => ({ name: a.name, by: null, uri: a.uri })),
			},
			playlists: { songs: [...index.keys()].map(song), lists },
			searches: { searches },
			recaps: {
				wrapped: [
					{
						year,
						ms: 24_310 * 60_000,
						topSongs: recap(ranked.slice(0, 10).map(song), 96),
						topArtists: recap(artists.slice(0, 5), 410),
						topAlbums: [...new Set(ranked.map((id) => byId.get(id).album.uri as string))].slice(0, 5).map((uri) => {
							const album = cat.albums.find((a) => a.uri === uri);
							return { name: album.name, artist: album.artists[0].name, uri };
						}),
						// Wrapped has had only codes since 2025, which the reader leaves out.
						topGenres: [],
						more: {
							artists: artists.slice(0, 20).map((a) => a.uri),
							albumsFinished: 34,
							fanShare: 0.004,
							daysListened: 341,
							streak: 96,
							artistsDiscovered: 27,
							age: { age: 34, era: "late 2000s" },
							club: { name: "Night Bus Collective", role: "Scout" },
							moods: { night: 38, chill: 46, party: 17, happy: 29, explicit: 4 },
							tempo: 112,
							race: artists.slice(0, 5).map((a, i) => ({
								uri: a.uri,
								ranks: places[i],
							})),
							stories: [
								{
									day: `${year}-02-14`,
									title: "The day one song got you home",
									text: `${names.songs[0]} came round 23 times between lunch and midnight, with ${names.artists[1]} keeping it company.`,
								},
								{
									day: `${year}-06-21`,
									title: "The longest day, soundtracked",
									text: "Your biggest day of the year: 402 minutes, from a quiet breakfast to a loud bus ride.",
								},
							],
						},
						songs: 598,
						artists: 60,
						genres: 18,
						topDay: { day: `${year}-06-21`, ms: 402 * 60_000 },
					},
					{
						year: year - 1,
						ms: 21_240 * 60_000,
						// Links alone, as some of Spotify's recaps have them.
						topSongs: ranked.slice(6, 11).map((id) => ({ uri: song(id).uri })),
						topArtists: artists.slice(3, 8).map((a) => ({ uri: a.uri })),
						topGenres: genres.slice(3, 8),
						songs: 571,
						artists: 58,
						genres: 16,
						topDay: { day: `${year - 1}-08-02`, ms: 377 * 60_000 },
					},
				],
				months,
				weeks,
				moments,
			},
			taste: {
				notes: [
					{
						text: "You go for warm, hazy guitars on weekday mornings and synths after dark. Lately more dream pop, less drum and bass. You finish albums more often than most.",
						at: now - 12 * DAY,
					},
				],
				audiences: artists.slice(0, 24).map((a, i) => ({
					artist: a.name,
					group: ["Super Listeners", "Moderate Listeners", "Light Listeners", "Previously Active Listeners"][
						Math.min(3, Math.floor(i / 6))
					],
				})),
			},
			profile: { joinedAt: Date.UTC(2014, 2, 12), followers: 128, following: 41, blocked: 1 },
			requests: {
				requests: PROMPTS.map((text, i) => ({
					kind: i === 3 ? "voice" : "prompt",
					text,
					at: now - (6 + i * 31) * DAY,
				})),
			},
			podcasts: {
				ratings: [
					{ show: "Morning Signal", stars: 5, at: now - 80 * DAY },
					{ show: "The Long Commute", stars: 4, at: now - 210 * DAY },
				],
				comments: [
					{
						show: "Field Notes Weekly",
						episode: "The lighthouse keeper's record collection",
						text: "Please play the B-sides next time!",
						at: now - 44 * DAY,
					},
				],
			},
			interests: { interests: INTERESTS, codes: 14 },
		},
		importedAt: Object.fromEntries(PART_IDS.map((id) => [id, importedAt])),
	};
	return sanitizeAccountData(data, "demo")!;
}
