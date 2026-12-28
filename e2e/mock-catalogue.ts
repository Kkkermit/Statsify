/** The music on the fake Spotify (mock-spotify.ts), as raw Web API objects. */

/** Names that would do harm if the app took them for markup, a script, a link or a formula. */
export const HOSTILE = [
	`<img src=x onerror="window.__xss=1">`,
	`"><script>window.__xss=1</script>`,
	`javascript:window.__xss=1`,
	"مرحبا بالعالم — עברית RTL mix 🎵🔥",
	"A".repeat(400),
	'=HYPERLINK("http://evil.example","click")',
];

export function images(id: string) {
	return [
		{ url: `https://i.scdn.co/image/${id}-640`, width: 640, height: 640 },
		{ url: `https://i.scdn.co/image/${id}-300`, width: 300, height: 300 },
		{ url: `https://i.scdn.co/image/${id}-64`, width: 64, height: 64 },
	];
}

export interface CatalogueOptions {
	/** Artists in the catalogue (default 40). Fewer make New releases' paced scans short. */
	artistCount?: number;
	/** The size of each of the user's playlists. */
	playlistSizes?: number[];
	/** Two more playlists: one someone else owns, and one they share as a collaborative playlist. */
	sharedPlaylists?: boolean;
	/** Names, descriptions and links carry hostile strings. */
	hostile?: boolean;
}

export function makeCatalogue(s: CatalogueOptions) {
	const name = (base: string, i: number) => (s.hostile ? `${HOSTILE[i % HOSTILE.length]} ${base}` : `${base} ${i + 1}`);
	const artists = Array.from({ length: s.artistCount ?? 40 }, (_, i) => ({
		id: `artist${i}`,
		type: "artist",
		name: name("Artist", i),
		uri: `spotify:artist:artist${i}`,
		genres: i % 5 === 0 ? [] : ["indie pop", "synthwave", "house"].slice(0, 1 + (i % 3)),
		images: i % 7 === 0 ? [] : images(`artist${i}`),
		external_urls: {
			spotify: s.hostile && i === 0 ? "javascript:window.__xss=1" : `https://open.spotify.com/artist/artist${i}`,
		},
	}));
	const tracks = Array.from({ length: 12_000 }, (_, i) => {
		const a = artists[i % artists.length];
		const album = {
			id: `album${i % 300}`,
			type: "album",
			album_type: "album",
			name: name("Album", i % 300),
			uri: `spotify:album:album${i % 300}`,
			release_date: `${1970 + (i % 56)}-0${1 + (i % 9)}-15`,
			images: i % 11 === 0 ? [] : images(`album${i % 300}`),
			artists: [{ id: a.id, name: a.name, uri: a.uri }],
			total_tracks: 10,
		};
		return {
			id: `track${i}`,
			type: "track",
			name: name("Track", i),
			uri: `spotify:track:track${i}`,
			duration_ms: 120_000 + ((i * 7919) % 240_000),
			explicit: i % 4 === 0,
			track_number: 1 + (i % 10),
			is_local: false,
			artists: [{ id: a.id, name: a.name, uri: a.uri }],
			album,
			external_urls: {
				spotify: s.hostile && i < 3 ? "javascript:window.__xss=1" : `https://open.spotify.com/track/track${i}`,
			},
		};
	});
	const sizes = s.playlistSizes ?? [25, 60, 140, 8];
	const playlists = sizes.map((size, i) => ({
		meta: {
			id: `playlist${i}`,
			type: "playlist",
			name: name("Playlist", i),
			description: s.hostile
				? `<a href="javascript:window.__xss=1">x</a> &lt;b&gt;bold&lt;/b&gt; &amp; more`
				: `Description for playlist ${i + 1}`,
			collaborative: false,
			public: true,
			uri: `spotify:playlist:playlist${i}`,
			snapshot_id: `playlist${i}-1`,
			images: images(`playlist${i}`),
			owner: { id: "me", display_name: "Test User" },
			items: { total: size },
			external_urls: { spotify: `https://open.spotify.com/playlist/playlist${i}` },
		},
		trackIds: Array.from({ length: size }, (_, k) => (k * 13 + i * 101) % tracks.length),
	}));
	if (s.sharedPlaylists) {
		for (const [id, title, collaborative] of [
			["theirs", "Their Playlist", false],
			["shared", "Shared Playlist", true],
		] as const) {
			playlists.push({
				meta: {
					id,
					type: "playlist",
					name: title,
					description: "",
					collaborative,
					public: !collaborative,
					uri: `spotify:playlist:${id}`,
					snapshot_id: `${id}-1`,
					images: images(id),
					owner: { id: "friend", display_name: "A Friend" },
					items: { total: 5 },
					external_urls: { spotify: `https://open.spotify.com/playlist/${id}` },
				},
				trackIds: [200, 201, 202, 203, 204],
			});
		}
	}
	return { artists, tracks, playlists };
}

/** A local calendar date `days` before today, as Spotify writes release dates. */
export function daysAgo(days: number): string {
	const d = new Date();
	d.setDate(d.getDate() - days);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** A raw album or single by the catalogue's `artist<artist>`, for `Scenario.releases`. */
export function release(id: string, name: string, type: "album" | "single", date: string, artist = 1) {
	return {
		id,
		type: "album",
		album_type: type,
		album_group: type,
		name,
		uri: `spotify:album:${id}`,
		release_date: date,
		release_date_precision: "day",
		total_tracks: type === "single" ? 1 : 10,
		images: [],
		artists: [{ id: `artist${artist}`, name: `Artist ${artist + 1}`, uri: `spotify:artist:artist${artist}` }],
	};
}
