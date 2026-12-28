/**
 * Raw Spotify JSON -> domain types. Written defensively: any field may be absent, and both
 * the pre- and post-February-2026 playlist shapes are accepted
 * (playlist.tracks -> playlist.items, playlistItem.track -> playlistItem.item).
 */
import type {
	AlbumRef,
	Album,
	Artist,
	ArtistRef,
	Device,
	PlaybackState,
	PlayerAction,
	Playlist,
	PlaylistItem,
	Queue,
	RecentPlay,
	RepeatState,
	SpotifyImage,
	Track,
	User,
} from "./types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- raw Spotify JSON, checked field by field below
type Raw = any;

const str = (v: unknown, fallback = ""): string => (typeof v === "string" ? v : fallback);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const isTrack = (t: Track | null): t is Track => t !== null;

function images(raw: Raw): SpotifyImage[] {
	if (!Array.isArray(raw)) return [];
	return raw
		.filter((img: Raw) => img && typeof img.url === "string")
		.map((img: Raw) => ({ url: img.url, width: num(img.width), height: num(img.height) }));
}

function artistRef(raw: Raw): ArtistRef {
	return { id: str(raw?.id), name: str(raw?.name, "Unknown artist"), uri: str(raw?.uri) };
}

/** A list of artists; a null entry is no artist rather than an "Unknown artist". */
const artistRefs = (raw: Raw): ArtistRef[] => (Array.isArray(raw) ? raw.filter((a) => a && typeof a === "object").map(artistRef) : []);

export function artist(raw: Raw): Artist {
	return {
		...artistRef(raw),
		images: images(raw?.images),
		genres: Array.isArray(raw?.genres) ? [...new Set<string>(raw.genres.filter((g: unknown) => typeof g === "string" && g))] : [],
		followers: num(raw?.followers?.total),
	};
}

function releaseYear(date: unknown): number | null {
	if (typeof date !== "string" || date.length < 4) return null;
	const year = Number.parseInt(date.slice(0, 4), 10);
	return Number.isFinite(year) && year > 1800 ? year : null;
}

export function albumRef(raw: Raw): AlbumRef {
	return {
		id: str(raw?.id),
		name: str(raw?.name, "Unknown album"),
		uri: str(raw?.uri),
		images: images(raw?.images),
		albumType: str(raw?.album_type, "album"),
		releaseDate: typeof raw?.release_date === "string" ? raw.release_date : null,
		releaseYear: releaseYear(raw?.release_date),
		artists: artistRefs(raw?.artists),
	};
}

/** Track or podcast episode -> Track. Returns null for unusable entries (deleted tracks). */
export function track(raw: Raw, albumFallback?: AlbumRef): Track | null {
	if (!raw || typeof raw !== "object") return null;
	if (raw.type === "episode") {
		const show = raw.show ?? {};
		return {
			id: str(raw.id),
			kind: "episode",
			name: str(raw.name, "Untitled episode"),
			uri: str(raw.uri),
			durationMs: num(raw.duration_ms) ?? 0,
			explicit: Boolean(raw.explicit),
			popularity: null,
			previewUrl: typeof raw.audio_preview_url === "string" ? raw.audio_preview_url : null,
			artists: [{ id: str(show.id), name: str(show.name, "Podcast"), uri: str(show.uri) }],
			album: {
				id: str(show.id),
				name: str(show.name, "Podcast"),
				uri: str(show.uri),
				images: images(raw.images?.length ? raw.images : show.images),
				albumType: "show",
				releaseDate: typeof raw.release_date === "string" ? raw.release_date : null,
				releaseYear: releaseYear(raw.release_date),
				artists: [],
			},
			trackNumber: null,
			isLocal: false,
			url: str(raw.external_urls?.spotify),
		};
	}
	if (!raw.name && !raw.id) return null;
	const isLocal = Boolean(raw.is_local);
	return {
		id: str(raw.id, isLocal ? `local:${str(raw.uri)}` : ""),
		kind: "track",
		name: str(raw.name, "Unknown track"),
		uri: str(raw.uri),
		durationMs: num(raw.duration_ms) ?? 0,
		explicit: Boolean(raw.explicit),
		popularity: num(raw.popularity),
		previewUrl: typeof raw.preview_url === "string" ? raw.preview_url : null,
		artists: artistRefs(raw.artists),
		album: raw.album ? albumRef(raw.album) : (albumFallback ?? albumRef({})),
		trackNumber: num(raw.track_number),
		isLocal,
		url: str(raw.external_urls?.spotify, raw.id ? `https://open.spotify.com/track/${raw.id}` : ""),
		...(raw.linked_from && typeof raw.linked_from.uri === "string" && raw.linked_from.uri ? { linkedFromUri: raw.linked_from.uri } : {}),
	};
}

export function album(raw: Raw): Album {
	const ref = albumRef(raw);
	const tracks: Track[] = Array.isArray(raw?.tracks?.items) ? raw.tracks.items.map((t: Raw) => track(t, ref)).filter(isTrack) : [];
	return { ...ref, label: typeof raw?.label === "string" ? raw.label : null, tracks };
}

export function user(raw: Raw): User {
	return {
		id: str(raw?.id),
		displayName: str(raw?.display_name) || str(raw?.id, "Listener"),
		images: images(raw?.images),
	};
}

export function playlist(raw: Raw): Playlist {
	// Feb 2026: `tracks` renamed to `items` on playlist objects. Accept both.
	const container = raw?.items && !Array.isArray(raw.items) ? raw.items : raw?.tracks;
	return {
		id: str(raw?.id),
		name: str(raw?.name, "Untitled playlist"),
		description: decodeEntities(str(raw?.description)),
		images: images(raw?.images),
		owner: { id: str(raw?.owner?.id), name: str(raw?.owner?.display_name) || str(raw?.owner?.id, "Unknown") },
		public: typeof raw?.public === "boolean" ? raw.public : null,
		collaborative: Boolean(raw?.collaborative),
		trackCount: num(container?.total),
		uri: str(raw?.uri),
		snapshotId: typeof raw?.snapshot_id === "string" && raw.snapshot_id ? raw.snapshot_id : null,
	};
}

export function playlistItem(raw: Raw): PlaylistItem | null {
	// Feb 2026: playlist item `track` renamed to `item` (track kept as a deprecated alias).
	const t = track(raw?.item ?? raw?.track);
	if (!t) return null;
	return {
		addedAt: typeof raw?.added_at === "string" ? raw.added_at : null,
		track: t,
	};
}

export function recentPlay(raw: Raw): RecentPlay | null {
	const t = track(raw?.track);
	if (!t || typeof raw?.played_at !== "string" || !Number.isFinite(Date.parse(raw.played_at))) return null;
	return { playedAt: raw.played_at, track: t };
}

export function device(raw: Raw): Device {
	return {
		id: typeof raw?.id === "string" ? raw.id : null,
		name: str(raw?.name, "Unknown device"),
		type: str(raw?.type, "Unknown"),
		isActive: Boolean(raw?.is_active),
		isRestricted: Boolean(raw?.is_restricted),
		volumePercent: num(raw?.volume_percent),
		supportsVolume: raw?.supports_volume !== false,
	};
}

const DISALLOWS: Record<string, PlayerAction> = {
	pausing: "pause",
	resuming: "resume",
	seeking: "seek",
	skipping_next: "next",
	skipping_prev: "previous",
	toggling_shuffle: "shuffle",
	toggling_repeat_context: "repeatContext",
	toggling_repeat_track: "repeatTrack",
	transferring_playback: "transfer",
};

/** Spotify lists only the actions it refuses, each `true`; nothing refused leaves the field out. */
function disallows(raw: Raw): Pick<PlaybackState, "disallows"> {
	if (!raw || typeof raw !== "object") return {};
	const refused: Partial<Record<PlayerAction, true>> = {};
	for (const [key, action] of Object.entries(DISALLOWS)) if (raw[key] === true) refused[action] = true;
	return Object.keys(refused).length ? { disallows: refused } : {};
}

export function playbackState(raw: Raw): PlaybackState | null {
	if (!raw || typeof raw !== "object") return null;
	const repeat: RepeatState = raw.repeat_state === "track" || raw.repeat_state === "context" ? raw.repeat_state : "off";
	return {
		device: raw.device ? device(raw.device) : null,
		isPlaying: Boolean(raw.is_playing),
		progressMs: num(raw.progress_ms) ?? 0,
		shuffle: Boolean(raw.shuffle_state),
		repeat,
		item: track(raw.item),
		context: raw.context?.uri ? { type: str(raw.context.type), uri: str(raw.context.uri) } : null,
		...disallows(raw.actions?.disallows),
		fetchedAt: Date.now(),
	};
}

/** Spotify answers with 20 songs at most, a few fewer at times. */
const FULL_QUEUE = 18;

export function queue(raw: Raw): Queue {
	const entries: Raw[] = Array.isArray(raw?.queue) ? raw.queue : [];
	const tracks = entries.map((entry) => track(entry));
	// A song's place counts the skips to it: past an entry that can't be read, every place would
	// be one off, so the list stops there.
	const end = tracks.indexOf(null);
	const upcoming = (end < 0 ? tracks : tracks.slice(0, end)) as Track[];
	const current = track(raw?.currently_playing);
	return {
		upcoming,
		currentUri: current?.uri || null,
		full: upcoming.length >= FULL_QUEUE,
		...(end < 0 ? {} : { unread: true }),
		...(current?.linkedFromUri ? { currentLinkedFrom: current.linkedFromUri } : {}),
	};
}

const ENTITY_MAP: Record<string, string> = { "&amp;": "&", "&quot;": '"', "&#x27;": "'", "&#39;": "'", "&lt;": "<", "&gt;": ">", "&#x2F;": "/" };

/**
 * The text outside HTML tags. A `<` without a closing `>` drops the rest, so no part of a tag
 * survives in any form (a regex replace can leave one behind, as in `<scr<script>ipt>`).
 */
function stripTags(text: string): string {
	let out = "";
	let from = 0;
	while (from < text.length) {
		const open = text.indexOf("<", from);
		if (open === -1) return out + text.slice(from);
		out += text.slice(from, open);
		const close = text.indexOf(">", open + 1);
		if (close === -1) return out;
		from = close + 1;
	}
	return out;
}

/**
 * Playlist descriptions arrive HTML-escaped and may contain links; render as plain text. Tags go
 * first, so an escaped `&lt;` comes back as the literal character the author typed.
 */
export function decodeEntities(text: string): string {
	return stripTags(text)
		.replace(/&(amp|quot|lt|gt|#x27|#39|#x2F);/g, (m) => ENTITY_MAP[m] ?? m)
		.trim();
}
