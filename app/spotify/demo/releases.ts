/**
 * New releases for the demo: a dozen albums and singles by artists the demo listener follows (all
 * in its playlists), dated from today, so New releases always has something to show, plus the
 * cases it must leave out: one not out yet and a compilation. With its own seed, apart from the
 * catalogue (`data.ts`), which stays exactly as it was; loaded only once an artist's releases or
 * one of these albums is asked for.
 */
import { demoCatalog, mulberry32 } from "./data";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- raw Spotify JSON shapes
type Raw = any;

const TITLES = [
	"Night Swim",
	"Afterhours",
	"Paper Moon",
	"Glow Season",
	"Second Wind",
	"Field Notes",
	"Northern Lights",
	"Slow Bloom",
	"Open Water",
	"Tin Roof",
	"Kite Season",
	"Lamplight",
];

/** Days before today for each release (negative: still to come), its kind, and whether only its month is known. */
const PLAN: { days: number; kind: "album" | "single" | "compilation"; month?: true }[] = [
	{ days: 1, kind: "single" },
	{ days: 3, kind: "album" },
	{ days: 6, kind: "single" },
	{ days: 9, kind: "album" },
	{ days: 13, kind: "single" },
	{ days: 20, kind: "album" },
	{ days: 27, kind: "single" },
	{ days: 41, kind: "album" },
	{ days: 75, kind: "single" },
	{ days: -6, kind: "single" },
	{ days: 5, kind: "compilation" },
	{ days: 0, kind: "album", month: true },
];

export interface DemoReleases {
	albums: Raw[];
	tracks: Raw[];
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Generated artwork: a gradient and a sun, in the catalogue's style. */
function cover(rng: () => number): string {
	const h1 = Math.floor(rng() * 360);
	const h2 = (h1 + 60 + Math.floor(rng() * 120)) % 360;
	const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><defs><linearGradient id='g' x2='1' y2='1'><stop stop-color='hsl(${h1} 70% 30%)'/><stop offset='1' stop-color='hsl(${h2} 70% 50%)'/></linearGradient></defs><rect width='100' height='100' fill='url(#g)'/><circle cx='${25 + Math.floor(rng() * 50)}' cy='40' r='16' fill='hsl(${h2} 90% 75%)'/></svg>`;
	return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function makeId(rng: () => number): string {
	const chars = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
	let id = "";
	for (let i = 0; i < 22; i++) id += chars[Math.floor(rng() * chars.length)];
	return id;
}

let cached: { today: string; releases: DemoReleases } | null = null;

/** The demo's new releases, dated from today (made again when the date changes). */
export function demoReleases(now = Date.now()): DemoReleases {
	const date = new Date(now);
	const today = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
	if (cached?.today === today) return cached.releases;
	const cat = demoCatalog();
	const rng = mulberry32(20261224);
	const albums: Raw[] = [];
	const tracks: Raw[] = [];
	PLAN.forEach((plan, i) => {
		const artist = cat.artists.find((a) => a.id === cat.followed[i % cat.followed.length]);
		const by = { id: artist.id, name: artist.name, uri: artist.uri, type: "artist" };
		const day = new Date(date.getFullYear(), date.getMonth(), date.getDate() - plan.days);
		const releaseDate = plan.month
			? `${day.getFullYear()}-${pad(day.getMonth() + 1)}`
			: `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
		const id = makeId(rng);
		const count = plan.kind === "single" ? 1 + Math.floor(rng() * 3) : 8 + Math.floor(rng() * 4);
		const name = plan.kind === "compilation" ? `${artist.name}: The Collection` : TITLES[i];
		const album = {
			id,
			type: "album",
			album_type: plan.kind,
			// A compilation of the artist's own songs comes back with their albums.
			album_group: plan.kind === "single" ? "single" : "album",
			name,
			uri: `spotify:album:${id}`,
			release_date: releaseDate,
			release_date_precision: plan.month ? "month" : "day",
			total_tracks: count,
			images: [{ url: cover(rng), width: 640, height: 640 }],
			artists: [by],
			external_urls: { spotify: `https://open.spotify.com/album/${id}` },
			label: "Demo Records",
			popularity: 40,
			_trackIds: [] as string[],
		};
		for (let t = 0; t < count; t++) {
			const trackId = makeId(rng);
			album._trackIds.push(trackId);
			tracks.push({
				id: trackId,
				type: "track",
				name: t === 0 ? name.replace(/:.*/, "") : `${TITLES[(i + t) % TITLES.length]} (Part ${t + 1})`,
				uri: `spotify:track:${trackId}`,
				duration_ms: Math.floor(150_000 + rng() * 120_000),
				explicit: false,
				popularity: null,
				preview_url: null,
				track_number: t + 1,
				is_local: false,
				artists: [by],
				album: { ...album, _trackIds: undefined },
				external_urls: { spotify: `https://open.spotify.com/track/${trackId}` },
			});
		}
		albums.push(album);
	});
	cached = { today, releases: { albums, tracks } };
	return cached.releases;
}

/** Spotify lists an artist's releases by group in this order, each group newest first. */
const GROUPS = ["album", "single", "compilation", "appears_on"];

const strip = ({ _trackIds: _ignored, ...album }: Raw) => album;

/** `/artists/{id}/albums`: the artist's albums and singles, new releases among them, paged as Spotify does. */
export function artistAlbums(url: URL, id: string): Raw {
	const asked = (url.searchParams.get("include_groups") ?? GROUPS.join(",")).split(",");
	const items = [
		...demoCatalog().albums.map((a) => ({ ...strip(a), album_group: a.album_type })),
		...demoReleases().albums.map(strip),
	]
		.filter((a) => a.artists[0].id === id && asked.includes(a.album_group))
		.sort(
			(a, b) =>
				GROUPS.indexOf(a.album_group) - GROUPS.indexOf(b.album_group) ||
				(a.release_date < b.release_date ? 1 : a.release_date > b.release_date ? -1 : 0),
		);
	const limit = Math.min(Math.max(1, Number(url.searchParams.get("limit") ?? 20) || 20), 50);
	const offset = Math.max(0, Number(url.searchParams.get("offset") ?? 0) || 0);
	return {
		items: items.slice(offset, offset + limit),
		total: items.length,
		limit,
		offset,
		next:
			offset + limit < items.length
				? `/artists/${id}/albums?include_groups=${asked.join(",")}&limit=${limit}&offset=${offset + limit}`
				: null,
	};
}
