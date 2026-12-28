/**
 * A scriptable fake of the Spotify Web API + accounts service for end-to-end tests of the
 * real (signed-in) code path. It intercepts network requests in the browser, so the app's real
 * auth, client, retry and normalisation code runs unchanged.
 */
import type { Page, Route } from "@playwright/test";

export const CLIENT_ID = "0123456789abcdef0123456789abcdef";
const API = "https://api.spotify.com/v1";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Raw = any;

export interface Scenario {
	/** No top items, plays, playlists or library. */
	empty?: boolean;
	/** Playlist sizes (first playlist gets the first size, etc.). */
	playlistSizes?: number[];
	/** Track/artist/playlist names carry hostile strings. */
	hostile?: boolean;
	/** Use the legacy `/playlists/{id}/tracks` endpoint (the new `/items` path 404s). */
	legacyPlaylistEndpoint?: boolean;
	/** Respond with this status for any request whose path starts with the key. */
	fail?: Record<string, number>;
	/** Respond 429 (Retry-After: 1) this many times before succeeding, per path prefix. */
	rateLimit?: Record<string, number>;
	/** The Retry-After of those 429s, in seconds (exposed to the page, as CORS allows). */
	retryAfter?: number;
	/** A Wi-Fi sign-in page answers every API request instead of Spotify (200, HTML). */
	portal?: boolean;
	/** Tracks on `album0`, paged 50 at a time as Spotify does (default 12). */
	albumSize?: number;
	/** Respond 429 (Retry-After: 1) to these requests (counted from 1) to a path prefix, and to no others. */
	rateLimitAt?: Record<string, number[]>;
	/** Abort every API request (no network). */
	offline?: boolean;
	/** The account has Premium (default true); without it player commands answer 403. */
	premium?: boolean;
	/** Spotify Connect devices (default: one active "Test PC"). */
	devices?: { id: string; name: string; type: string; is_active: boolean }[];
	/**
	 * "revoked": refreshing the access token fails with invalid_grant. "rotating": each refresh
	 * replaces the refresh token and one already used is refused (invalid_grant), as Spotify does
	 * for PKCE sign-ins.
	 */
	refresh?: "ok" | "revoked" | "rotating";
	/** Stored access token is already expired at start. */
	expired?: boolean;
	/** Extra latency for API responses (ms), or a range each response picks from at random. */
	latency?: number | [number, number];
	/** What LRCLIB returns for every track. */
	lyrics?: "word" | "line" | "plain" | "instrumental" | "missing" | "hostile";
	/** LRCLIB answers 500 this many times before answering normally. */
	lyricsFailures?: number;
	/** LRCLIB answers 503 (busy) this many times before answering normally. */
	lyricsBusy?: number;
	/** The playback position advances in real time while playing. */
	clocked?: boolean;
	/**
	 * At the first song, the player state doesn't say Spotify will refuse a skip back (it still
	 * refuses it, with 403 "Restriction violated").
	 */
	allowsPreviousAtStart?: boolean;
	/** With repeat off, the queue's answer is filled to 20 songs by going round the list again: songs that never play. */
	padsQueue?: boolean;
	/** How many answers for the queue still lack the song added last. */
	queueLag?: number;
	/** The device playing at first is one Spotify lets no app control (`is_restricted`): it refuses every command. */
	restricted?: boolean;
	/** What's playing is a podcast episode, which Spotify won't shuffle or repeat. */
	episode?: boolean;
	/** More actions the player state says Spotify refuses (`actions.disallows`, e.g. `skipping_next`). */
	disallows?: Record<string, true>;
	/** Extra persisted settings (merged over the defaults the harness seeds). */
	settings?: Record<string, unknown>;
	/** Scopes the stored sign-in was granted ("" means not recorded, as for older sign-ins). */
	scope?: string;
	/** Creating a playlist is refused for lack of the playlist-modify scope. */
	noPlaylistScope?: boolean;
	/** Liking and unliking are refused for lack of the user-library-modify scope. */
	noLibraryScope?: boolean;
	/** Two more playlists: one someone else owns, and one they share as a collaborative playlist. */
	sharedPlaylists?: boolean;
	/** How many songs Liked Songs starts with (default 120). */
	likedCount?: number;
	/** Every tenth playlist item is a local file, and every tenth (offset by five) unavailable (null). */
	oddItems?: boolean;
	/** Artists in the catalogue (default 40). Fewer make New releases' paced scans short. */
	artistCount?: number;
	/** What `/artists/{id}/albums` answers, for New releases. */
	releases?: {
		/** Raw albums and singles by artist id, for the account "me" only (another account has none). */
		byArtist?: Record<string, Raw[]>;
		/** Answer artists' releases with this status... */
		status?: 429 | 500;
		/** ...for these artists only (default: every one)... */
		failFor?: string[];
		/** ...this many times (default: every time). */
		times?: number;
		/** The Retry-After of the 429, in seconds (default 1). */
		retryAfter?: number;
		/** Page sizes above this are refused with "Invalid limit", as Development Mode does (default 10). */
		limitCap?: number;
	};
}

export interface MockLog {
	requests: { method: string; path: string; auth: string | null }[];
	tokenRequests: URLSearchParams[];
	playBodies: Raw[];
	lyricsRequests: { path: string; params: Record<string, string>; client: string | null; auth: string | null; cookie: string | null }[];
	/** Playlists the app created, with the songs it added. */
	created: { id: string; name: string; description: string; public: unknown; uris: string[] }[];
	/** Songs added to playlists that already existed. */
	added: { playlist: string; uris: string[] }[];
	/** Library writes (PUT saves, DELETE removes), with the URIs of each. */
	library: { method: string; uris: string[] }[];
	/** The fake player's position right now (ms). */
	position: () => number;
	/**
	 * Change a playlist as someone would in the Spotify app (its snapshot changes): `edit` gets its
	 * song indexes into the catalogue, to change in place. Returns false for an unknown playlist.
	 */
	editPlaylist: (id: string, edit: (trackIds: number[]) => void) => boolean;
	/** Delete a playlist (it answers 404 from now on). */
	deletePlaylist: (id: string) => void;
	/** Like or unlike songs as someone would in the Spotify app. */
	editLiked: (edit: (uris: string[]) => string[]) => void;
	/** From now on, `/me` says the tokens belong to this Spotify account. */
	switchAccount: (id: string) => void;
	/** Play or pause the fake player behind the app's back, as another device would. */
	setPlaying: (playing: boolean) => void;
	/** Every request for an artist's releases: which artist, when (ms), and the groups asked for. */
	artistAlbums: { id: string; at: number; groups: string }[];
}

/** Line-synced test lyrics. The fake player starts paused at 0:30, on "Sing it from the top". */
const LINE_LRC = [
	"[00:20.00]Earlier line",
	"[00:26.00]Warm up the room",
	"[00:30.00]Sing it from the top",
	"[00:34.00]Then the second line",
	"[00:38.00]And a third to follow",
	"[01:10.00]After a long break",
	"[01:14.00]The final line",
].join("\n");

/** Word-synced test lyrics (LRCLIB Lyricsfile): one word per second from 0:30. */
const WORD_LYRICSFILE = `version: '1.0'
metadata:
  title: Track 1
  artist: Artist 1
  instrumental: false
lines:
  - text: Warm up the room
    start_ms: 26000
  - text: one two three
    start_ms: 30000
    end_ms: 33000
    words:
      - text: 'one '
        start_ms: 30000
      - text: 'two '
        start_ms: 31000
      - text: three
        start_ms: 32000
  - text: four five six
    start_ms: 34000
    end_ms: 37000
    words:
      - text: 'four '
        start_ms: 34000
      - text: 'five '
        start_ms: 35000
      - text: six
        start_ms: 36000
  - text: seven eight
    start_ms: 38000
    words:
      - text: 'seven '
        start_ms: 38000
      - text: eight
        start_ms: 39000
`;

const HOSTILE = [
	`<img src=x onerror="window.__xss=1">`,
	`"><script>window.__xss=1</script>`,
	`javascript:window.__xss=1`,
	"مرحبا بالعالم — עברית RTL mix 🎵🔥",
	"A".repeat(400),
	"=HYPERLINK(\"http://evil.example\",\"click\")",
];

function img(id: string) {
	return [
		{ url: `https://i.scdn.co/image/${id}-640`, width: 640, height: 640 },
		{ url: `https://i.scdn.co/image/${id}-300`, width: 300, height: 300 },
		{ url: `https://i.scdn.co/image/${id}-64`, width: 64, height: 64 },
	];
}

function makeCatalog(s: Scenario) {
	const name = (base: string, i: number) => (s.hostile ? `${HOSTILE[i % HOSTILE.length]} ${base}` : `${base} ${i + 1}`);
	const artists = Array.from({ length: s.artistCount ?? 40 }, (_, i) => ({
		id: `artist${i}`,
		type: "artist",
		name: name("Artist", i),
		uri: `spotify:artist:artist${i}`,
		genres: i % 5 === 0 ? [] : ["indie pop", "synthwave", "house"].slice(0, 1 + (i % 3)),
		images: i % 7 === 0 ? [] : img(`artist${i}`),
		external_urls: { spotify: s.hostile && i === 0 ? "javascript:window.__xss=1" : `https://open.spotify.com/artist/artist${i}` },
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
			images: i % 11 === 0 ? [] : img(`album${i % 300}`),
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
			external_urls: { spotify: s.hostile && i < 3 ? "javascript:window.__xss=1" : `https://open.spotify.com/track/track${i}` },
		};
	});
	const sizes = s.playlistSizes ?? [25, 60, 140, 8];
	const playlists = sizes.map((size, i) => ({
		meta: {
			id: `playlist${i}`,
			type: "playlist",
			name: name("Playlist", i),
			description: s.hostile ? `<a href="javascript:window.__xss=1">x</a> &lt;b&gt;bold&lt;/b&gt; &amp; more` : `Description for playlist ${i + 1}`,
			collaborative: false,
			public: true,
			uri: `spotify:playlist:playlist${i}`,
			snapshot_id: `playlist${i}-1`,
			images: img(`playlist${i}`),
			owner: { id: "me", display_name: "Test User" },
			items: { total: size },
			external_urls: { spotify: `https://open.spotify.com/playlist/playlist${i}` },
		},
		trackIds: Array.from({ length: size }, (_, k) => (k * 13 + i * 101) % tracks.length),
	}));
	if (s.sharedPlaylists) {
		for (const [id, title, collaborative] of [["theirs", "Their Playlist", false], ["shared", "Shared Playlist", true]] as const) {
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
					images: img(id),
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

function json(route: Route, body: unknown, status = 200, headers: Record<string, string> = {}) {
	return route.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*", ...headers }, body: JSON.stringify(body) });
}

function paged(items: Raw[], url: URL, base: string, defLimit = 20) {
	const limit = Math.min(Number(url.searchParams.get("limit") ?? defLimit), 100);
	const offset = Number(url.searchParams.get("offset") ?? 0);
	const next = offset + limit < items.length ? `${API}${base}?limit=${limit}&offset=${offset + limit}` : null;
	return { items: items.slice(offset, offset + limit), total: items.length, limit, offset, next };
}

const EPISODE = {
	type: "episode",
	id: "episode1",
	name: "Episode 1: Starting out",
	uri: "spotify:episode:episode1",
	duration_ms: 1_800_000,
	release_date: "2026-11-02",
	images: [{ url: "https://i.scdn.co/image/show1", width: 640, height: 640 }],
	show: { id: "show1", name: "The Test Show", uri: "spotify:show:show1", images: [] },
	external_urls: { spotify: "https://open.spotify.com/episode/episode1" },
};

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");

/** A local calendar date `days` before today, as Spotify writes release dates. */
export function daysAgo(days: number): string {
	const d = new Date();
	d.setDate(d.getDate() - days);
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** A raw album or single by the catalogue's `artist<n>` ("Artist <n + 1>"), for `artistReleases`. */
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

/**
 * Sign the page in (fake tokens + Client ID) and route all Spotify traffic to the fake.
 * Call before page.goto().
 */
export async function mockSpotify(page: Page, scenario: Scenario = {}): Promise<MockLog> {
	const s: Scenario = { premium: true, refresh: "ok", ...scenario };
	const cat = makeCatalog(s);
	/** A playlist's snapshot changes with every change to it, as Spotify's does. */
	const changed = (meta: Raw) => {
		const [id, n] = String(meta.snapshot_id).split(/-(?=\d+$)/);
		meta.snapshot_id = `${id}-${Number(n) + 1}`;
	};
	const log: MockLog = {
		requests: [],
		tokenRequests: [],
		playBodies: [],
		lyricsRequests: [],
		created: [],
		added: [],
		library: [],
		position: () => position(),
		editPlaylist: (id, edit) => {
			const p = cat.playlists.find((x) => x.meta.id === id);
			if (!p) return false;
			edit(p.trackIds);
			p.meta.items = { total: p.trackIds.length };
			changed(p.meta);
			return true;
		},
		deletePlaylist: (id) => {
			cat.playlists = cat.playlists.filter((x) => x.meta.id !== id);
		},
		editLiked: (edit) => {
			const before = new Map(liked.map((l) => [l.uri, l.added_at]));
			liked = edit(liked.map((l) => l.uri)).map((uri) => ({ uri, added_at: before.get(uri) ?? new Date().toISOString() }));
		},
		switchAccount: (id) => {
			account = id;
		},
		setPlaying: (playing) => {
			setPosition(position());
			player.playing = playing;
		},
		artistAlbums: [],
	};
	let releaseFailures = s.releases?.times ?? Number.POSITIVE_INFINITY;
	let account = "me";
	const asked = new Map<string, number>();
	/** Liked Songs, newest first: the first songs of the catalogue to begin with. */
	let liked = s.empty ? [] : Array.from({ length: s.likedCount ?? 120 }, (_, i) => ({ uri: cat.tracks[i].uri, added_at: new Date(Date.UTC(2024, 0, 1) - i * 3_600_000).toISOString() }));
	const trackByUri = (uri: string) => {
		const m = /^spotify:track:track(\d+)$/.exec(uri);
		return m ? cat.tracks[Number(m[1])] : undefined;
	};
	const remaining429 = new Map(Object.entries(s.rateLimit ?? {}));
	let tokenCounter = 1;
	const spentRefreshTokens = new Set<string>();
	const player = {
		playing: false,
		progress: 30_000,
		at: Date.now(),
		index: 0,
		shuffle: false,
		repeat: "off",
		volume: 50,
		device: "d1",
		uris: cat.playlists[0]?.trackIds.map((i) => cat.tracks[i].uri) ?? [],
		context: null as string | null,
		/** Songs added with "Add to queue": they play before the rest of the list, in order. */
		queue: [] as string[],
	};
	let queueLag = s.queueLag ?? 0;
	const position = () => (s.clocked && player.playing ? player.progress + (Date.now() - player.at) : player.progress);
	const setPosition = (ms: number) => {
		player.progress = ms;
		player.at = Date.now();
	};
	const devices = s.devices ?? [{ id: "d1", name: "Test PC", type: "Computer", is_active: true }];
	const restricted = s.restricted ? player.device : null;

	await page.addInitScript(
		({ clientId, expired, settings, scope }) => {
			if (sessionStorage.getItem("mock-seeded")) return;
			sessionStorage.setItem("mock-seeded", "1");
			localStorage.setItem("ss.settings", JSON.stringify({ state: { clientId, motion: "reduced", ...settings }, version: 1 }));
			localStorage.setItem(
				"ss.auth",
				JSON.stringify({ accessToken: "access-0", refreshToken: "refresh-0", expiresAt: Date.now() + (expired ? -1000 : 3_600_000), scope }),
			);
		},
		{ clientId: CLIENT_ID, expired: Boolean(s.expired), settings: s.settings ?? {}, scope: s.scope ?? "" },
	);

	let lyricsFailures = s.lyricsFailures ?? 0;
	let lyricsBusy = s.lyricsBusy ?? 0;
	await page.route("https://lrclib.net/**", (route) => {
		const req = route.request();
		const url = new URL(req.url());
		const headers = req.headers();
		log.lyricsRequests.push({ path: url.pathname, params: Object.fromEntries(url.searchParams), client: headers["lrclib-client"] ?? null, auth: headers["authorization"] ?? null, cookie: headers["cookie"] ?? null });
		if (lyricsFailures > 0) {
			lyricsFailures -= 1;
			return json(route, { message: "Internal error", name: "UnknownError", statusCode: 500 }, 500);
		}
		if (lyricsBusy > 0) {
			lyricsBusy -= 1;
			return json(route, { message: "Busy", name: "Overloaded", statusCode: 503 }, 503, { "retry-after": "1" });
		}
		const kind = s.lyrics ?? "line";
		const notFound = () => json(route, { message: "Failed to find specified track", name: "TrackNotFound", statusCode: 404 }, 404);
		if (url.pathname === "/api/search") return json(route, []);
		if (url.pathname !== "/api/get" || kind === "missing") return notFound();
		const base = { id: 4242, trackName: url.searchParams.get("track_name"), artistName: url.searchParams.get("artist_name"), albumName: url.searchParams.get("album_name"), duration: Number(url.searchParams.get("duration")), instrumental: false, plainLyrics: null as string | null, syncedLyrics: null as string | null, lyricsfile: null as string | null, hasWordSync: false };
		const plain = LINE_LRC.replace(/\[[^\]]*\]/g, "");
		if (kind === "instrumental") return json(route, { ...base, instrumental: true });
		if (kind === "plain") return json(route, { ...base, plainLyrics: plain });
		if (kind === "word") return json(route, { ...base, plainLyrics: plain, syncedLyrics: LINE_LRC, lyricsfile: WORD_LYRICSFILE, hasWordSync: true });
		if (kind === "hostile") {
			const lrc = HOSTILE.map((h, i) => `[00:${String(28 + i * 2).padStart(2, "0")}.00]${h}`).join("\n");
			return json(route, { ...base, plainLyrics: HOSTILE.join("\n"), syncedLyrics: lrc });
		}
		return json(route, { ...base, plainLyrics: plain, syncedLyrics: LINE_LRC });
	});

	await page.route("https://i.scdn.co/**", (route) => route.fulfill({ status: 200, contentType: "image/png", body: PNG }));
	await page.route("https://sdk.scdn.co/**", (route) => route.abort());
	await page.route("https://open.spotify.com/**", (route) => route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>embed</title>" }));

	await page.route("https://accounts.spotify.com/api/token", async (route) => {
		const body = new URLSearchParams(route.request().postData() ?? "");
		log.tokenRequests.push(body);
		if (s.refresh === "revoked" && body.get("grant_type") === "refresh_token") return json(route, { error: "invalid_grant", error_description: "Refresh token revoked" }, 400);
		if (s.refresh === "rotating" && body.get("grant_type") === "refresh_token") {
			const used = body.get("refresh_token") ?? "";
			if (spentRefreshTokens.has(used)) return json(route, { error: "invalid_grant", error_description: "Invalid refresh token" }, 400);
			spentRefreshTokens.add(used);
		}
		tokenCounter += 1;
		return json(route, { access_token: `access-${tokenCounter}`, token_type: "Bearer", expires_in: 3600, refresh_token: `refresh-${tokenCounter}`, scope: "user-top-read" });
	});

	await page.route(`${API}/**`, async (route) => {
		const req = route.request();
		const url = new URL(req.url());
		const path = url.pathname.replace(/^\/v1/, "");
		const method = req.method();
		log.requests.push({ method, path: path + url.search, auth: req.headers()["authorization"] ?? null });
		if (s.offline) return route.abort("internetdisconnected");
		if (s.portal) return route.fulfill({ status: 200, contentType: "text/html", headers: { "access-control-allow-origin": "*" }, body: "<!doctype html><title>Sign in to the Wi-Fi</title>" });
		const latency = Array.isArray(s.latency) ? s.latency[0] + Math.random() * (s.latency[1] - s.latency[0]) : s.latency;
		if (latency) await new Promise((r) => setTimeout(r, latency));
		if (route.request().headers()["authorization"] === "Bearer access-0" && s.expired) {
			return json(route, { error: { status: 401, message: "The access token expired" } }, 401);
		}
		for (const [prefix, count] of remaining429) {
			if (path.startsWith(prefix) && count > 0) {
				remaining429.set(prefix, count - 1);
				return json(route, { error: { status: 429, message: "API rate limit exceeded" } }, 429, { "retry-after": String(s.retryAfter ?? 1), "access-control-expose-headers": "retry-after" });
			}
		}
		for (const [prefix, which] of Object.entries(s.rateLimitAt ?? {})) {
			if (!path.startsWith(prefix)) continue;
			const n = (asked.get(prefix) ?? 0) + 1;
			asked.set(prefix, n);
			if (which.includes(n)) return json(route, { error: { status: 429, message: "API rate limit exceeded" } }, 429, { "retry-after": "1" });
		}
		for (const [prefix, status] of Object.entries(s.fail ?? {})) {
			if (path.startsWith(prefix)) return json(route, { error: { status, message: status === 403 ? "Forbidden" : "Something broke" } }, status);
		}
		const seg = path.split("/").filter(Boolean);
		const empty = s.empty;
		const track = (i: number) => cat.tracks[i];

		if (method === "GET") {
			if (path === "/me") return json(route, { id: account, display_name: s.hostile ? HOSTILE[0] : "Test User", images: img("me"), external_urls: { spotify: "https://open.spotify.com/user/me" } });
			if (path === "/me/top/tracks") return json(route, { items: empty ? [] : cat.tracks.slice(0, Number(url.searchParams.get("limit") ?? 20)) });
			if (path === "/me/top/artists") return json(route, { items: empty ? [] : cat.artists.slice(0, Math.min(40, Number(url.searchParams.get("limit") ?? 20))) });
			if (path === "/me/player/recently-played") {
				const now = Date.now();
				return json(route, { items: empty ? [] : cat.tracks.slice(0, 50).map((t, i) => ({ track: t, played_at: new Date(now - i * 200_000).toISOString(), context: null })), next: null });
			}
			if (path === "/me/playlists") return json(route, paged(empty ? [] : cat.playlists.map((p) => p.meta), url, "/me/playlists"));
			if (seg[0] === "playlists" && seg.length === 2) {
				const p = cat.playlists.find((x) => x.meta.id === seg[1]);
				return p ? json(route, p.meta) : json(route, { error: { status: 404, message: "Resource not found" } }, 404);
			}
			if (seg[0] === "playlists" && (seg[2] === "items" || seg[2] === "tracks")) {
				if (s.legacyPlaylistEndpoint && seg[2] === "items") return json(route, { error: { status: 404, message: "Service not found" } }, 404);
				const p = cat.playlists.find((x) => x.meta.id === seg[1]);
				if (!p) return json(route, { error: { status: 404, message: "Resource not found" } }, 404);
				const local = (i: number) => ({ id: null, type: "track", name: `Local song ${i}`, uri: `spotify:local:Artist:Album:Local+song+${i}:200`, duration_ms: 200_000, is_local: true, artists: [{ id: null, name: "Local artist", uri: null }], album: { id: null, name: "Local album", images: [] } });
				const entry = (i: number, k: number) => (!s.oddItems ? track(i) : k % 10 === 9 ? local(k) : k % 10 === 4 ? null : track(i));
				const items = p.trackIds.map((i, k) => ({ added_at: new Date(Date.UTC(2020, 0, 1) + k * 86_400_000).toISOString(), [seg[2] === "items" ? "item" : "track"]: entry(i, k) }));
				return json(route, paged(items, url, `/playlists/${seg[1]}/${seg[2]}`, 100));
			}
			if (path === "/me/tracks") return json(route, paged(liked.map((l) => ({ added_at: l.added_at, track: trackByUri(l.uri) })), url, "/me/tracks"));
			if (path === "/me/library/contains") {
				const uris = (url.searchParams.get("uris") ?? "").split(",").filter(Boolean);
				if (!uris.length || uris.length > 40) return json(route, { error: { status: 400, message: "Too many ids requested" } }, 400);
				return json(route, uris.map((u) => liked.some((l) => l.uri === u)));
			}
			if (path === "/me/albums") return json(route, paged(empty ? [] : cat.tracks.slice(0, 12).map((t) => ({ added_at: "2024-01-01T00:00:00Z", album: t.album })), url, "/me/albums"));
			if (path === "/me/following") return json(route, { artists: { items: empty ? [] : cat.artists.slice(0, 10), next: null, cursors: {} } });
			if (seg[0] === "artists" && seg.length === 2) {
				const a = cat.artists.find((x) => x.id === seg[1]);
				return a ? json(route, a) : json(route, { error: { status: 404, message: "Resource not found" } }, 404);
			}
			if (seg[0] === "artists" && seg[2] === "albums") {
				const groups = url.searchParams.get("include_groups") ?? "album,single,compilation,appears_on";
				log.artistAlbums.push({ id: seg[1], at: Date.now(), groups });
				const r = s.releases;
				if (r?.status && (!r.failFor || r.failFor.includes(seg[1])) && releaseFailures > 0) {
					releaseFailures -= 1;
					const message = r.status === 429 ? "API rate limit exceeded" : "Something broke";
					return json(route, { error: { status: r.status, message } }, r.status, r.status === 429 ? { "retry-after": String(r.retryAfter ?? 1), "access-control-expose-headers": "retry-after" } : {});
				}
				// Like Spotify's Development Mode: page sizes over 10 are refused.
				const limit = Number(url.searchParams.get("limit") ?? 20);
				if (limit > (r?.limitCap ?? 10)) return json(route, { error: { status: 400, message: "Invalid limit" } }, 400);
				const own = cat.tracks.filter((t) => t.artists[0].id === seg[1]).slice(0, 5).map((t) => ({ ...t.album, album_group: "album" }));
				const fresh = account === "me" ? (r?.byArtist?.[seg[1]] ?? []) : [];
				// Spotify's order: albums, then singles, each newest first.
				const all = (empty ? [] : [...fresh, ...own])
					.filter((a) => groups.split(",").includes(a.album_group ?? a.album_type))
					.sort((a, b) => Number((a.album_group ?? a.album_type) !== "album") - Number((b.album_group ?? b.album_type) !== "album") || String(b.release_date).localeCompare(String(a.release_date)));
				const page = paged(all, url, `/artists/${seg[1]}/albums`, 20);
				return json(route, { ...page, next: page.next && `${page.next}&include_groups=${encodeURIComponent(groups)}` });
			}
			if (seg[0] === "albums" && (seg.length === 2 || seg[2] === "tracks")) {
				const t = cat.tracks.find((x) => x.album.id === seg[1]);
				if (!t) return json(route, { error: { status: 404, message: "Resource not found" } }, 404);
				const onAlbum = seg[1] === "album0" && s.albumSize ? cat.tracks.slice(0, s.albumSize) : cat.tracks.filter((x) => x.album.id === seg[1]).slice(0, 12);
				const tracksOnAlbum = onAlbum.map(({ album: _a, ...rest }, k) => ({ ...rest, track_number: k + 1 }));
				const page = paged(tracksOnAlbum, url, `/albums/${seg[1]}/tracks`, 50);
				return json(route, seg[2] === "tracks" ? page : { ...t.album, total_tracks: tracksOnAlbum.length, tracks: page });
			}
			if (path === "/search") {
				const q = (url.searchParams.get("q") ?? "").toLowerCase();
				const hit = (n: string) => n.toLowerCase().includes(q);
				// `artist:"Name"` finds every artist whose name has those words ("Artist 1", "Artist 10").
				const by = /^artist:"([^"]*)"$/.exec(q)?.[1];
				const wanted = (t: Raw) => (by === undefined ? hit(t.name) : t.artists.some((a: Raw) => a.name.toLowerCase().includes(by)));
				return json(route, {
					tracks: { items: empty ? [] : cat.tracks.filter(wanted).slice(0, 10) },
					artists: { items: empty ? [] : cat.artists.filter((a) => hit(a.name)).slice(0, 10) },
					albums: { items: [] },
					playlists: { items: empty ? [] : [null, ...cat.playlists.map((p) => p.meta).filter((p) => hit(p.name))].slice(0, 10) },
				});
			}
			if (path === "/me/player") {
				if (empty || !player.uris.length) return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" } });
				const t = s.episode ? EPISODE : cat.tracks.find((x) => x.uri === player.uris[player.index]);
				const episode = s.episode ? { toggling_shuffle: true, toggling_repeat_context: true, toggling_repeat_track: true } : {};
				return json(route, {
					device: { ...devices.find((d) => d.id === player.device), is_restricted: player.device === restricted, volume_percent: player.volume, supports_volume: true },
					is_playing: player.playing,
					progress_ms: Math.min(position(), t?.duration_ms ?? Number.POSITIVE_INFINITY),
					shuffle_state: player.shuffle,
					repeat_state: player.repeat,
					item: t,
					context: player.context ? { type: player.context.split(":")[1], uri: player.context } : null,
					currently_playing_type: s.episode ? "episode" : "track",
					// Spotify has no song before the first of a list (unless repeating it).
					actions: { disallows: { ...(player.index === 0 && player.repeat === "off" && !s.allowsPreviousAtStart ? { skipping_prev: true } : {}), ...episode, ...s.disallows } },
				});
			}
			if (path === "/me/player/devices") return json(route, { devices: devices.map((d) => ({ ...d, is_restricted: d.id === restricted, volume_percent: 50 })) });
			if (path === "/me/player/queue") {
				const byUri = (uri: string) => cat.tracks.find((t) => t.uri === uri);
				const current = player.uris.length ? byUri(player.uris[player.index]) : null;
				// What Spotify plays next: the songs added to the queue, then the rest of the list.
				const rest = [...player.queue, ...player.uris.slice(player.index + 1)];
				// Repeat off, it fills a short answer by going round the list again.
				while (s.padsQueue && player.repeat === "off" && player.uris.length && rest.length < 20) rest.push(...player.uris);
				const next = rest.slice(0, 20).map(byUri);
				// A song just added is missing from the first answers after it.
				if (queueLag > 0 && player.queue.length && queueLag--) next.splice(player.queue.length - 1, 1);
				return json(route, { currently_playing: current ?? null, queue: next.filter(Boolean) });
			}
			return json(route, { error: { status: 404, message: "Service not found" } }, 404);
		}

		// Liked Songs (the February 2026 library endpoint: URIs in the query string, 40 at most)
		if (path === "/me/library" && (method === "PUT" || method === "DELETE")) {
			if (s.noLibraryScope) return json(route, { error: { status: 403, message: "Insufficient client scope" } }, 403);
			const uris = (url.searchParams.get("uris") ?? "").split(",").filter(Boolean);
			if (!uris.length || uris.length > 40) return json(route, { error: { status: 400, message: "Too many ids requested" } }, 400);
			log.library.push({ method, uris });
			liked = liked.filter((l) => !uris.includes(l.uri));
			if (method === "PUT") liked.unshift(...uris.filter((u) => trackByUri(u)).map((uri) => ({ uri, added_at: new Date().toISOString() })));
			return route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" } });
		}

		// New playlists, and songs added to playlists
		if (method === "POST" && path === "/me/playlists") {
			if (s.noPlaylistScope) return json(route, { error: { status: 403, message: "Insufficient client scope" } }, 403);
			const body = req.postDataJSON();
			const id = `made${log.created.length + 1}`;
			log.created.push({ id, name: body.name, description: body.description, public: body.public, uris: [] });
			return json(
				route,
				{ id, type: "playlist", name: body.name, description: body.description, public: body.public, collaborative: false, uri: `spotify:playlist:${id}`, snapshot_id: "s1", images: [], owner: { id: "me", display_name: "Test User" }, external_urls: { spotify: `https://open.spotify.com/playlist/${id}` }, items: { total: 0 } },
				201,
			);
		}
		const addTo = /^\/playlists\/([^/]+)\/items$/.exec(path);
		if (method === "POST" && addTo) {
			if (s.noPlaylistScope) return json(route, { error: { status: 403, message: "Insufficient client scope" } }, 403);
			const uris: string[] = req.postDataJSON().uris;
			const made = log.created.find((c) => c.id === addTo[1]);
			if (made) {
				made.uris.push(...uris);
				return json(route, { snapshot_id: "s2" }, 201);
			}
			const p = cat.playlists.find((x) => x.meta.id === addTo[1]);
			if (!p) return json(route, { error: { status: 404, message: "Not found" } }, 404);
			if (p.meta.owner.id !== "me" && !p.meta.collaborative) return json(route, { error: { status: 403, message: "You cannot add items to a playlist you don't own." } }, 403);
			log.added.push({ playlist: p.meta.id, uris });
			for (const uri of uris) {
				const t = trackByUri(uri);
				if (t) p.trackIds.push(cat.tracks.indexOf(t));
			}
			p.meta.items = { total: p.trackIds.length };
			changed(p.meta);
			return json(route, { snapshot_id: p.meta.snapshot_id }, 201);
		}

		// Player mutations
		if (!s.premium) return json(route, { error: { status: 403, message: "Player command failed: Premium required", reason: "PREMIUM_REQUIRED" } }, 403);
		const active = devices.some((d) => d.is_active) || url.searchParams.get("device_id");
		if (path === "/me/player" && method === "PUT") {
			const body = req.postDataJSON();
			player.device = body.device_ids[0];
			devices.forEach((d) => (d.is_active = d.id === player.device));
			return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" } });
		}
		if (!active) return json(route, { error: { status: 404, message: "Player command failed: No active device found", reason: "NO_ACTIVE_DEVICE" } }, 404);
		// Spotify's answer to a command it won't carry out: on a restricted device, and pausing what
		// is already paused.
		const refuse = () => json(route, { error: { status: 403, message: "Player command failed: Restriction violated", reason: "UNKNOWN" } }, 403);
		if ((url.searchParams.get("device_id") ?? player.device) === restricted) return refuse();
		if (path === "/me/player/pause" && !player.playing) return refuse();
		if (path === "/me/player/play") {
			const body = req.postData() ? req.postDataJSON() : {};
			log.playBodies.push(body);
			const from = (uris: string[]) => body.offset?.position ?? Math.max(0, uris.indexOf(body.offset?.uri));
			if (body.uris) {
				player.uris = body.uris;
				player.index = from(player.uris);
				player.context = null;
			} else if (body.context_uri) {
				const list = cat.playlists.find((p) => p.meta.uri === body.context_uri);
				if (list) {
					player.uris = list.trackIds.map((i) => cat.tracks[i].uri);
					player.index = from(player.uris);
					player.context = body.context_uri;
				}
			}
			setPosition(position());
			player.playing = true;
		} else if (path === "/me/player/pause") {
			setPosition(position());
			player.playing = false;
		} else if (path === "/me/player/next") {
			// A song from the queue plays next, and the list carries on after it.
			const queued = player.queue.shift();
			if (queued) player.uris.splice(player.index + 1, 0, queued);
			player.index = (player.index + 1) % Math.max(1, player.uris.length);
			if (s.clocked) setPosition(0);
		} else if (path === "/me/player/previous") {
			if (player.index === 0 && player.repeat === "off") return refuse();
			player.index = Math.max(0, player.index - 1);
			if (s.clocked) setPosition(0);
		}
		else if (path === "/me/player/shuffle") player.shuffle = url.searchParams.get("state") === "true";
		else if (path === "/me/player/repeat") player.repeat = url.searchParams.get("state") ?? "off";
		else if (path === "/me/player/volume") player.volume = Number(url.searchParams.get("volume_percent"));
		else if (path === "/me/player/seek") setPosition(Number(url.searchParams.get("position_ms")));
		else if (path === "/me/player/queue" && method === "POST") {
			const uri = url.searchParams.get("uri") ?? "";
			if (!cat.tracks.some((t) => t.uri === uri)) return json(route, { error: { status: 400, message: "Invalid track uri" } }, 400);
			player.queue.push(uri);
		}
		return route.fulfill({ status: 204, headers: { "access-control-allow-origin": "*" } });
	});

	return log;
}
