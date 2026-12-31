/**
 * A scriptable fake of the Spotify Web API and accounts service, for tests of the signed-in app. It
 * intercepts requests in the browser, so the app's own sign-in, client and normalisers run as they are.
 */
import type { Page, Route } from "@playwright/test";
import { type CatalogueOptions, HOSTILE, images, makeCatalogue } from "./mock-catalogue";
import { type LyricsRequest, type LyricsScenario, mockLrclib } from "./mock-lrclib";
import { empty, html, json, webApiError } from "./respond";

export const CLIENT_ID = "0123456789abcdef0123456789abcdef";
const API = "https://api.spotify.com/v1";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Raw = any;

export interface Scenario extends CatalogueOptions, LyricsScenario {
	/** No top items, plays, playlists or library. */
	empty?: boolean;
	/** Only the older `/playlists/{id}/tracks` exists (`/items` answers 404). */
	legacyPlaylistEndpoint?: boolean;
	/** Answer requests whose path starts with the key with this status. */
	fail?: Record<string, number>;
	/** Answer 429 this many times before succeeding, per path prefix. */
	rateLimit?: Record<string, number>;
	/** The Retry-After of those 429s, in seconds (default 1). */
	retryAfter?: number;
	/** A Wi-Fi sign-in page answers every API request instead of Spotify (200, HTML). */
	portal?: boolean;
	/** Tracks on `album0`, paged 50 at a time as Spotify does (default 12). */
	albumSize?: number;
	/** Answer these requests (counted from 1) to a path prefix with a 429 whose Retry-After can't be read. */
	rateLimitAt?: Record<string, number[]>;
	/** Abort every API request. */
	offline?: boolean;
	/** Default true; without Premium player commands answer 403. */
	premium?: boolean;
	/** Spotify Connect devices (default: one active "Test PC"). */
	devices?: { id: string; name: string; type: string; is_active: boolean }[];
	/**
	 * "revoked": refreshing the access token is refused. "rotating": each refresh replaces the refresh
	 * token and a used one is refused, as Spotify does for PKCE sign-ins.
	 */
	refresh?: "ok" | "revoked" | "rotating";
	/** The stored access token has already expired. */
	expired?: boolean;
	/** Extra latency for API responses (ms), or a range each response picks from at random. */
	latency?: number | [number, number];
	/** The playback position advances in real time while playing. */
	clocked?: boolean;
	/** At the first song, the player state doesn't say that Spotify will refuse a skip back. */
	allowsPreviousAtStart?: boolean;
	/** With repeat off, the queue's answer goes round the list again to 20 songs, which never play. */
	padsQueue?: boolean;
	/** How many of the queue's answers still lack the song added last. */
	queueLag?: number;
	/** The device playing at first refuses every command (`is_restricted`). */
	restricted?: boolean;
	/** What's playing is a podcast episode, which Spotify won't shuffle or repeat. */
	episode?: boolean;
	/** More actions the player state says Spotify refuses (`actions.disallows`, e.g. `skipping_next`). */
	disallows?: Record<string, true>;
	/** The app's settings to start with, over a Client ID and reduced motion. */
	settings?: Record<string, unknown>;
	/** Scopes the stored sign-in was granted ("" means not recorded, as for older sign-ins). */
	scope?: string;
	/** Making playlists and adding to them is refused for lack of the playlist-modify scope. */
	noPlaylistScope?: boolean;
	/** Liking and unliking are refused for lack of the user-library-modify scope. */
	noLibraryScope?: boolean;
	/** How many songs Liked Songs starts with (default 120). */
	likedCount?: number;
	/** Every tenth playlist item is a local file, and every tenth (offset by five) unavailable (null). */
	oddItems?: boolean;
	/** What `/artists/{id}/albums` answers, for New releases. */
	releases?: {
		/** Raw albums and singles by artist id, for the account "me" only. */
		byArtist?: Record<string, Raw[]>;
		/** Answer artists' releases with this status... */
		status?: 429 | 500;
		/** ...for these artists only (default: every one)... */
		failFor?: string[];
		/** ...this many times (default: every time). */
		times?: number;
		/** The Retry-After of the 429, in seconds (default 1). */
		retryAfter?: number;
	};
}

export interface MockLog {
	/** `at`: when it arrived (ms). */
	requests: { method: string; path: string; auth: string | null; at: number }[];
	tokenRequests: URLSearchParams[];
	playBodies: Raw[];
	lyricsRequests: LyricsRequest[];
	/** Playlists the app created, with the songs it added. */
	created: { id: string; name: string; description: string; public: unknown; uris: string[] }[];
	/** Songs added to playlists that already existed. */
	added: { playlist: string; uris: string[] }[];
	/** Library writes: PUT saves, DELETE removes. */
	library: { method: string; uris: string[] }[];
	/** The player's position right now (ms). */
	position: () => number;
	/** Change a playlist elsewhere: `edit` changes its songs' catalogue indexes in place. */
	editPlaylist: (id: string, edit: (trackIds: number[]) => void) => void;
	deletePlaylist: (id: string) => void;
	/** From now on, `/me` says the tokens belong to this Spotify account. */
	switchAccount: (id: string) => void;
	/** Play or pause from another device. */
	setPlaying: (playing: boolean) => void;
	/** Every request for an artist's releases. */
	artistAlbums: { id: string; at: number; groups: string }[];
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

/** A single pixel. */
const PNG = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
	"base64",
);

const RATE_LIMITED = "API rate limit exceeded";
const NOT_FOUND = "Resource not found";

const rateLimited = (route: Route, seconds = 1) =>
	webApiError(route, 429, RATE_LIMITED, {
		headers: { "retry-after": String(seconds), "access-control-expose-headers": "retry-after" },
	});
const missingScope = (route: Route) => webApiError(route, 403, "Insufficient client scope");

/** The `uris` of a library request, or null when Spotify would refuse them (none, or more than 40). */
function libraryUris(url: URL): string[] | null {
	const uris = (url.searchParams.get("uris") ?? "").split(",").filter(Boolean);
	return uris.length && uris.length <= 40 ? uris : null;
}

/** Sign the page in and answer everything it asks of Spotify and LRCLIB. Call before page.goto(). */
export async function mockSpotify(page: Page, scenario: Scenario = {}): Promise<MockLog> {
	const s: Scenario = { premium: true, refresh: "ok", ...scenario };
	const catalogue = makeCatalogue(s);
	const { tracks, artists } = catalogue;
	const devices = s.devices ?? [{ id: "d1", name: "Test PC", type: "Computer", is_active: true }];
	let account = "me";
	/** Liked Songs, newest first. */
	let liked = s.empty
		? []
		: Array.from({ length: s.likedCount ?? 120 }, (_, i) => ({
				uri: tracks[i].uri,
				added_at: new Date(Date.UTC(2024, 0, 1) - i * 3_600_000).toISOString(),
			}));

	const player = {
		playing: false,
		progress: 30_000,
		at: Date.now(),
		index: 0,
		shuffle: false,
		repeat: "off",
		volume: 50,
		device: "d1",
		uris: catalogue.playlists[0]?.trackIds.map((i) => tracks[i].uri) ?? [],
		context: null as string | null,
		/** Songs added with "Add to queue", which play before the rest of the list. */
		queue: [] as string[],
	};
	const restricted = s.restricted ? player.device : null;
	const position = () => (s.clocked && player.playing ? player.progress + (Date.now() - player.at) : player.progress);
	const setPosition = (ms: number) => {
		player.progress = ms;
		player.at = Date.now();
	};

	const trackByUri = (uri: string) => {
		const m = /^spotify:track:track(\d+)$/.exec(uri);
		return m ? tracks[Number(m[1])] : undefined;
	};
	const playlistById = (id: string) => catalogue.playlists.find((p) => p.meta.id === id);
	const songsChanged = ({ meta, trackIds }: Raw) => {
		const [id, n] = String(meta.snapshot_id).split(/-(?=\d+$)/);
		meta.snapshot_id = `${id}-${Number(n) + 1}`;
		meta.items = { total: trackIds.length };
	};

	const log: MockLog = {
		requests: [],
		tokenRequests: [],
		playBodies: [],
		lyricsRequests: await mockLrclib(page, s),
		created: [],
		added: [],
		library: [],
		artistAlbums: [],
		position,
		editPlaylist: (id, edit) => {
			const playlist = playlistById(id)!;
			edit(playlist.trackIds);
			songsChanged(playlist);
		},
		deletePlaylist: (id) => {
			catalogue.playlists = catalogue.playlists.filter((p) => p.meta.id !== id);
		},
		switchAccount: (id) => {
			account = id;
		},
		setPlaying: (playing) => {
			setPosition(position());
			player.playing = playing;
		},
	};

	await page.addInitScript(
		({ clientId, expired, settings, scope }) => {
			if (sessionStorage.getItem("mock-seeded")) return;
			sessionStorage.setItem("mock-seeded", "1");
			const state = { clientId, motion: "reduced", ...settings };
			localStorage.setItem("ss.settings", JSON.stringify({ state, version: 1 }));
			const expiresAt = Date.now() + (expired ? -1000 : 3_600_000);
			localStorage.setItem(
				"ss.auth",
				JSON.stringify({ accessToken: "access-0", refreshToken: "refresh-0", expiresAt, scope }),
			);
		},
		{ clientId: CLIENT_ID, expired: Boolean(s.expired), settings: s.settings ?? {}, scope: s.scope ?? "" },
	);

	await page.route("https://i.scdn.co/**", (route) => route.fulfill({ contentType: "image/png", body: PNG }));
	await page.route("https://sdk.scdn.co/**", (route) => route.abort());
	await page.route("https://open.spotify.com/**", (route) => html(route, "<!doctype html><title>embed</title>"));

	let tokenCounter = 1;
	const spentRefreshTokens = new Set<string>();
	await page.route("https://accounts.spotify.com/api/token", async (route) => {
		const body = new URLSearchParams(route.request().postData() ?? "");
		log.tokenRequests.push(body);
		if (body.get("grant_type") === "refresh_token") {
			const used = body.get("refresh_token") ?? "";
			if (s.refresh === "revoked" || spentRefreshTokens.has(used))
				return json(route, { error: "invalid_grant", error_description: "Refresh token revoked" }, 400);
			if (s.refresh === "rotating") spentRefreshTokens.add(used);
		}
		tokenCounter += 1;
		return json(route, {
			access_token: `access-${tokenCounter}`,
			token_type: "Bearer",
			expires_in: 3600,
			refresh_token: `refresh-${tokenCounter}`,
			scope: "user-top-read",
		});
	});

	const rateLimitsLeft = new Map(Object.entries(s.rateLimit ?? {}));
	const askedFor = new Map<string, number>();
	/** Answer with what the scenario has gone wrong, if anything, whatever was asked. */
	const answerFault = (route: Route, path: string) => {
		if (s.expired && route.request().headers()["authorization"] === "Bearer access-0")
			return webApiError(route, 401, "The access token expired");
		for (const [prefix, count] of rateLimitsLeft) {
			if (!path.startsWith(prefix) || count === 0) continue;
			rateLimitsLeft.set(prefix, count - 1);
			return rateLimited(route, s.retryAfter);
		}
		for (const [prefix, which] of Object.entries(s.rateLimitAt ?? {})) {
			if (!path.startsWith(prefix)) continue;
			const n = (askedFor.get(prefix) ?? 0) + 1;
			askedFor.set(prefix, n);
			if (which.includes(n)) return webApiError(route, 429, RATE_LIMITED, { headers: { "retry-after": "1" } });
		}
		for (const [prefix, status] of Object.entries(s.fail ?? {}))
			if (path.startsWith(prefix)) return webApiError(route, status, status === 403 ? "Forbidden" : "Something broke");
		return undefined;
	};

	const answerPlaylistItems = (route: Route, url: URL, id: string, kind: string) => {
		if (s.legacyPlaylistEndpoint && kind === "items") return webApiError(route, 404, "Service not found");
		const playlist = playlistById(id);
		if (!playlist) return webApiError(route, 404, NOT_FOUND);
		const localFile = (k: number) => ({
			id: null,
			type: "track",
			name: `Local song ${k}`,
			uri: `spotify:local:Artist:Album:Local+song+${k}:200`,
			duration_ms: 200_000,
			is_local: true,
			artists: [{ id: null, name: "Local artist", uri: null }],
			album: { id: null, name: "Local album", images: [] },
		});
		const items = playlist.trackIds.map((i, k) => {
			const odd = s.oddItems ? k % 10 : 0;
			return {
				added_at: new Date(Date.UTC(2020, 0, 1) + k * 86_400_000).toISOString(),
				[kind === "items" ? "item" : "track"]: odd === 9 ? localFile(k) : odd === 4 ? null : tracks[i],
			};
		});
		return json(route, paged(items, url, `/playlists/${id}/${kind}`, 100));
	};

	let releaseFailuresLeft = s.releases?.times ?? Number.POSITIVE_INFINITY;
	const answerArtistAlbums = (route: Route, url: URL, id: string) => {
		const groups = url.searchParams.get("include_groups") ?? "album,single,compilation,appears_on";
		log.artistAlbums.push({ id, at: Date.now(), groups });
		const { byArtist, status, failFor, retryAfter } = s.releases ?? {};
		if (status && (!failFor || failFor.includes(id)) && releaseFailuresLeft > 0) {
			releaseFailuresLeft -= 1;
			return status === 429 ? rateLimited(route, retryAfter) : webApiError(route, status, "Something broke");
		}
		// Development Mode refuses pages of more than ten.
		if (Number(url.searchParams.get("limit") ?? 20) > 10) return webApiError(route, 400, "Invalid limit");
		const own = tracks
			.filter((t) => t.artists[0].id === id)
			.slice(0, 5)
			.map((t) => ({ ...t.album, album_group: "album" }));
		const fresh = account === "me" ? (byArtist?.[id] ?? []) : [];
		// Spotify's order: albums, then singles, each newest first.
		const all: Raw[] = (s.empty ? [] : [...fresh, ...own])
			.filter((a) => groups.split(",").includes(a.album_group))
			.sort(
				(a, b) =>
					Number(a.album_group !== "album") - Number(b.album_group !== "album") ||
					String(b.release_date).localeCompare(String(a.release_date)),
			);
		const page = paged(all, url, `/artists/${id}/albums`);
		return json(route, { ...page, next: page.next && `${page.next}&include_groups=${encodeURIComponent(groups)}` });
	};

	const answerAlbum = (route: Route, url: URL, id: string, tracksOnly: boolean) => {
		const onAlbum = tracks.filter((t) => t.album.id === id);
		if (!onAlbum.length) return webApiError(route, 404, NOT_FOUND);
		const listed = id === "album0" && s.albumSize ? tracks.slice(0, s.albumSize) : onAlbum.slice(0, 12);
		const songs = listed.map(({ album: _album, ...song }, k) => ({ ...song, track_number: k + 1 }));
		const page = paged(songs, url, `/albums/${id}/tracks`, 50);
		return json(route, tracksOnly ? page : { ...onAlbum[0].album, total_tracks: songs.length, tracks: page });
	};

	const answerSearch = (route: Route, url: URL) => {
		const q = (url.searchParams.get("q") ?? "").toLowerCase();
		const hit = (name: string) => name.toLowerCase().includes(q);
		// `artist:"Name"` finds every artist whose name has those words ("Artist 1", "Artist 10").
		const by = /^artist:"([^"]*)"$/.exec(q)?.[1];
		const wanted = (t: Raw) =>
			by === undefined ? hit(t.name) : t.artists.some((a: Raw) => a.name.toLowerCase().includes(by));
		const playlists = catalogue.playlists.map((p) => p.meta).filter((p) => hit(p.name));
		return json(route, {
			tracks: { items: s.empty ? [] : tracks.filter(wanted).slice(0, 10) },
			artists: { items: s.empty ? [] : artists.filter((a) => hit(a.name)).slice(0, 10) },
			albums: { items: [] },
			// Spotify leaves gaps for the playlists it won't show.
			playlists: { items: s.empty ? [] : [null, ...playlists].slice(0, 10) },
		});
	};

	const answerPlayer = (route: Route) => {
		if (s.empty || !player.uris.length) return empty(route);
		const item = s.episode ? EPISODE : trackByUri(player.uris[player.index]);
		const atStart = player.index === 0 && player.repeat === "off" && !s.allowsPreviousAtStart;
		return json(route, {
			device: {
				...devices.find((d) => d.id === player.device),
				is_restricted: player.device === restricted,
				volume_percent: player.volume,
				supports_volume: true,
			},
			is_playing: player.playing,
			progress_ms: Math.min(position(), item?.duration_ms ?? Number.POSITIVE_INFINITY),
			shuffle_state: player.shuffle,
			repeat_state: player.repeat,
			item,
			context: player.context ? { type: player.context.split(":")[1], uri: player.context } : null,
			currently_playing_type: s.episode ? "episode" : "track",
			actions: {
				disallows: {
					...(atStart ? { skipping_prev: true } : {}),
					...(s.episode ? { toggling_shuffle: true, toggling_repeat_context: true, toggling_repeat_track: true } : {}),
					...s.disallows,
				},
			},
		});
	};

	let queueLag = s.queueLag ?? 0;
	const answerQueue = (route: Route) => {
		const rest = [...player.queue, ...player.uris.slice(player.index + 1)];
		while (s.padsQueue && player.repeat === "off" && player.uris.length && rest.length < 20) rest.push(...player.uris);
		const next = rest.slice(0, 20).map(trackByUri);
		if (queueLag > 0 && player.queue.length && queueLag--) next.splice(player.queue.length - 1, 1);
		return json(route, {
			currently_playing: trackByUri(player.uris[player.index] ?? "") ?? null,
			queue: next.filter(Boolean),
		});
	};

	const answerGet = (route: Route, url: URL, path: string) => {
		const limit = (most: number) => Math.min(most, Number(url.searchParams.get("limit") ?? 20));
		const unlessEmpty = (items: Raw[]) => (s.empty ? [] : items);
		switch (path) {
			case "/me":
				return json(route, {
					id: account,
					display_name: s.hostile ? HOSTILE[0] : "Test User",
					images: images("me"),
					external_urls: { spotify: "https://open.spotify.com/user/me" },
				});
			case "/me/top/tracks":
				return json(route, { items: unlessEmpty(tracks.slice(0, limit(50))) });
			case "/me/top/artists":
				return json(route, { items: unlessEmpty(artists.slice(0, limit(40))) });
			case "/me/player/recently-played": {
				const now = Date.now();
				const plays = tracks.slice(0, 50).map((track, i) => ({
					track,
					played_at: new Date(now - i * 200_000).toISOString(),
					context: null,
				}));
				return json(route, { items: unlessEmpty(plays), next: null });
			}
			case "/me/playlists":
				return json(route, paged(unlessEmpty(catalogue.playlists.map((p) => p.meta)), url, path));
			case "/me/tracks": {
				const saved = liked.map((l) => ({ added_at: l.added_at, track: trackByUri(l.uri) }));
				return json(route, paged(saved, url, path));
			}
			case "/me/library/contains": {
				const uris = libraryUris(url);
				if (!uris) return webApiError(route, 400, "Too many ids requested");
				return json(
					route,
					uris.map((uri) => liked.some((l) => l.uri === uri)),
				);
			}
			case "/me/albums": {
				const saved = tracks.slice(0, 12).map((t) => ({ added_at: "2024-01-01T00:00:00Z", album: t.album }));
				return json(route, paged(unlessEmpty(saved), url, path));
			}
			case "/me/following":
				return json(route, { artists: { items: unlessEmpty(artists.slice(0, 10)), next: null, cursors: {} } });
			case "/search":
				return answerSearch(route, url);
			case "/me/player":
				return answerPlayer(route);
			case "/me/player/devices":
				return json(route, {
					devices: devices.map((d) => ({ ...d, is_restricted: d.id === restricted, volume_percent: 50 })),
				});
			case "/me/player/queue":
				return answerQueue(route);
		}
		const [kind, id, part] = path.split("/").filter(Boolean);
		if (kind === "playlists" && (part === "items" || part === "tracks"))
			return answerPlaylistItems(route, url, id, part);
		if (kind === "artists" && part === "albums") return answerArtistAlbums(route, url, id);
		if (kind === "albums" && (!part || part === "tracks")) return answerAlbum(route, url, id, part === "tracks");
		if (part || !["playlists", "artists", "tracks"].includes(kind)) return webApiError(route, 404, "Service not found");
		const found =
			kind === "playlists" ? playlistById(id)?.meta : (kind === "tracks" ? tracks : artists).find((x) => x.id === id);
		return found ? json(route, found) : webApiError(route, 404, NOT_FOUND);
	};

	/** `PUT` / `DELETE /me/library`. */
	const changeLibrary = (route: Route, url: URL, method: string) => {
		if (s.noLibraryScope) return missingScope(route);
		const uris = libraryUris(url);
		if (!uris) return webApiError(route, 400, "Too many ids requested");
		log.library.push({ method, uris });
		liked = liked.filter((l) => !uris.includes(l.uri));
		if (method === "PUT") {
			const added_at = new Date().toISOString();
			liked.unshift(...uris.filter((uri) => trackByUri(uri)).map((uri) => ({ uri, added_at })));
		}
		return empty(route, 200);
	};

	const createPlaylist = (route: Route) => {
		if (s.noPlaylistScope) return missingScope(route);
		const { name, description, public: isPublic } = route.request().postDataJSON();
		const id = `made${log.created.length + 1}`;
		log.created.push({ id, name, description, public: isPublic, uris: [] });
		const playlist = {
			id,
			type: "playlist",
			name,
			description,
			public: isPublic,
			collaborative: false,
			uri: `spotify:playlist:${id}`,
			snapshot_id: "s1",
			images: [],
			owner: { id: "me", display_name: "Test User" },
			external_urls: { spotify: `https://open.spotify.com/playlist/${id}` },
			items: { total: 0 },
		};
		return json(route, playlist, 201);
	};

	const addToPlaylist = (route: Route, id: string) => {
		if (s.noPlaylistScope) return missingScope(route);
		const uris: string[] = route.request().postDataJSON().uris;
		const made = log.created.find((c) => c.id === id);
		if (made) {
			made.uris.push(...uris);
			return json(route, { snapshot_id: "s2" }, 201);
		}
		const playlist = playlistById(id);
		if (!playlist) return webApiError(route, 404, NOT_FOUND);
		const { meta, trackIds } = playlist;
		if (meta.owner.id !== "me" && !meta.collaborative)
			return webApiError(route, 403, "You cannot add items to a playlist you don't own.");
		log.added.push({ playlist: id, uris });
		for (const uri of uris) {
			const track = trackByUri(uri);
			if (track) trackIds.push(tracks.indexOf(track));
		}
		songsChanged(playlist);
		return json(route, { snapshot_id: meta.snapshot_id }, 201);
	};

	const play = (body: Raw) => {
		log.playBodies.push(body);
		const start = (uris: string[], context: string | null) => {
			player.uris = uris;
			player.index = body.offset?.position ?? Math.max(0, uris.indexOf(body.offset?.uri));
			player.context = context;
		};
		const playlist = catalogue.playlists.find((p) => p.meta.uri === body.context_uri);
		if (body.uris) start(body.uris, null);
		else if (playlist)
			start(
				playlist.trackIds.map((i) => tracks[i].uri),
				body.context_uri,
			);
		setPosition(position());
		player.playing = true;
	};

	const answerPlayerCommand = (route: Route, url: URL, path: string) => {
		const req = route.request();
		if (!s.premium)
			return webApiError(route, 403, "Player command failed: Premium required", { reason: "PREMIUM_REQUIRED" });
		const device = url.searchParams.get("device_id");
		if (path === "/me/player" && req.method() === "PUT") {
			player.device = req.postDataJSON().device_ids[0];
			for (const d of devices) d.is_active = d.id === player.device;
			return empty(route);
		}
		if (!device && !devices.some((d) => d.is_active))
			return webApiError(route, 404, "Player command failed: No active device found", { reason: "NO_ACTIVE_DEVICE" });
		const refuse = () => webApiError(route, 403, "Player command failed: Restriction violated", { reason: "UNKNOWN" });
		if ((device ?? player.device) === restricted) return refuse();
		switch (path) {
			case "/me/player/play":
				play(req.postData() ? req.postDataJSON() : {});
				break;
			case "/me/player/pause":
				if (!player.playing) return refuse();
				setPosition(position());
				player.playing = false;
				break;
			case "/me/player/next": {
				// A queued song plays next, and the list carries on after it.
				const queued = player.queue.shift();
				if (queued) player.uris.splice(player.index + 1, 0, queued);
				player.index = (player.index + 1) % Math.max(1, player.uris.length);
				if (s.clocked) setPosition(0);
				break;
			}
			case "/me/player/previous":
				if (player.index === 0 && player.repeat === "off") return refuse();
				player.index = Math.max(0, player.index - 1);
				if (s.clocked) setPosition(0);
				break;
			case "/me/player/shuffle":
				player.shuffle = url.searchParams.get("state") === "true";
				break;
			case "/me/player/repeat":
				player.repeat = url.searchParams.get("state") ?? "off";
				break;
			case "/me/player/volume":
				player.volume = Number(url.searchParams.get("volume_percent"));
				break;
			case "/me/player/seek":
				setPosition(Number(url.searchParams.get("position_ms")));
				break;
			case "/me/player/queue": {
				const uri = url.searchParams.get("uri") ?? "";
				if (!trackByUri(uri)) return webApiError(route, 400, "Invalid track uri");
				player.queue.push(uri);
				break;
			}
		}
		return empty(route);
	};

	await page.route(`${API}/**`, async (route) => {
		const req = route.request();
		const url = new URL(req.url());
		const path = url.pathname.replace(/^\/v1/, "");
		const method = req.method();
		log.requests.push({ method, path: path + url.search, auth: req.headers()["authorization"] ?? null, at: Date.now() });
		if (s.offline) return route.abort("internetdisconnected");
		if (s.portal) return html(route, "<!doctype html><title>Sign in to the Wi-Fi</title>");
		const [least, most] = Array.isArray(s.latency) ? s.latency : [s.latency ?? 0, s.latency ?? 0];
		if (most) await new Promise((r) => setTimeout(r, least + Math.random() * (most - least)));

		const fault = answerFault(route, path);
		if (fault) return fault;
		if (method === "GET") return answerGet(route, url, path);
		if (path === "/me/library") return changeLibrary(route, url, method);
		if (method === "POST" && path === "/me/playlists") return createPlaylist(route);
		const addedTo = /^\/playlists\/([^/]+)\/items$/.exec(path)?.[1];
		if (method === "POST" && addedTo) return addToPlaylist(route, addedTo);
		return answerPlayerCommand(route, url, path);
	});

	return log;
}
