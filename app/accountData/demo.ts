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
const INTERESTS = [
	"Coffee drinkers",
	"Commuters",
	"Concert goers",
	"Cooking",
	"Early risers",
	"Home and garden",
	"Hiking and outdoors",
	"Indie pop listeners",
	"Podcast listeners",
	"Travel: city breaks",
];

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

	// Each playlist's songs once, as the import keeps them.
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
			month: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`,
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
						topGenres: genres.slice(0, 5),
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
			},
			taste: {
				notes: [
					{
						text: "You go for warm, hazy guitars on weekday mornings and synths after dark. Lately more dream pop, less drum and bass. You finish albums more often than most.",
						at: now - 12 * DAY,
					},
				],
				audiences: artists
					.slice(0, 24)
					.map((a, i) => ({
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
			interests: { interests: INTERESTS },
		},
		importedAt: Object.fromEntries(PART_IDS.map((id) => [id, now - 2 * DAY])),
	};
	return sanitizeAccountData(data, "demo")!;
}
