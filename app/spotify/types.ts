/**
 * Domain types used across the app. Raw Spotify responses are normalised into these
 * (normalize.ts) so the UI never depends on fields Spotify may remove: since the February
 * 2026 Development Mode changes, popularity, followers, album label and more can be missing,
 * so every such field is nullable.
 */

export interface SpotifyImage {
	url: string;
	width: number | null;
	height: number | null;
}

export interface ArtistRef {
	id: string;
	name: string;
	uri: string;
}

export interface Artist extends ArtistRef {
	images: SpotifyImage[];
	genres: string[];
	followers: number | null;
}

export interface AlbumRef {
	id: string;
	name: string;
	uri: string;
	images: SpotifyImage[];
	albumType: string;
	releaseDate: string | null;
	releaseYear: number | null;
	artists: ArtistRef[];
}

/** An album or single as an artist's list of releases gives it (`/artists/{id}/albums`). */
export interface ArtistAlbum extends AlbumRef {
	/** Why it's in the artist's list ("album", "single", "compilation", "appears_on"), when Spotify says. */
	group: string | null;
	totalTracks: number | null;
}

export interface Album extends AlbumRef {
	label: string | null;
	tracks: Track[];
}

type ItemKind = "track" | "episode";

export interface Track {
	id: string;
	kind: ItemKind;
	name: string;
	uri: string;
	durationMs: number;
	explicit: boolean;
	popularity: number | null;
	previewUrl: string | null;
	artists: ArtistRef[];
	album: AlbumRef;
	trackNumber: number | null;
	isLocal: boolean;
	url: string;
	/**
	 * The song this one plays in place of: Spotify relinks a song not available in the account's
	 * country to a copy that is, and names the original (`linked_from`).
	 */
	linkedFromUri?: string;
}

export interface User {
	id: string;
	displayName: string;
	images: SpotifyImage[];
}

export interface Playlist {
	id: string;
	name: string;
	description: string;
	images: SpotifyImage[];
	owner: { id: string; name: string };
	public: boolean | null;
	collaborative: boolean;
	trackCount: number | null;
	uri: string;
	/** Changes whenever the playlist does (songs added, removed or moved, details edited). */
	snapshotId: string | null;
}

export interface PlaylistItem {
	addedAt: string | null;
	track: Track;
}

export interface SavedTrack {
	addedAt: string;
	track: Track;
}

export interface SavedAlbum {
	addedAt: string;
	album: AlbumRef;
}

export interface RecentPlay {
	playedAt: string;
	track: Track;
}

export type TimeRange = "short_term" | "medium_term" | "long_term";

export const TIME_RANGES: { value: TimeRange; label: string; short: string }[] = [
	{ value: "short_term", label: "Last 4 weeks", short: "4 weeks" },
	{ value: "medium_term", label: "Last 6 months", short: "6 months" },
	{ value: "long_term", label: "Last year", short: "1 year" },
];

export interface Device {
	id: string | null;
	name: string;
	type: string;
	isActive: boolean;
	isRestricted: boolean;
	volumePercent: number | null;
	supportsVolume: boolean;
}

export type RepeatState = "off" | "context" | "track";

export interface PlaybackState {
	device: Device | null;
	isPlaying: boolean;
	progressMs: number;
	shuffle: boolean;
	repeat: RepeatState;
	item: Track | null;
	context: { type: string; uri: string } | null;
	/**
	 * Controls Spotify says it would refuse right now (its `actions.disallows`): skipping during an
	 * ad, shuffle on a podcast, going back from the first song of a list. Absent means none.
	 */
	disallows?: Partial<Record<PlayerAction, true>>;
	/** Epoch ms when this snapshot was taken, for local progress interpolation. */
	fetchedAt: number;
}

export type PlayerAction = "pause" | "resume" | "seek" | "next" | "previous" | "shuffle" | "repeatContext" | "repeatTrack" | "transfer";

export interface Queue {
	upcoming: Track[];
	/** The song the queue follows (Spotify's `currently_playing`): Up next is after it. */
	currentUri: string | null;
	/** The song that one was relinked from, if it was. */
	currentLinkedFrom?: string;
	/** Whether Spotify's answer was as long as they get (20 songs, or close). */
	full: boolean;
	/** Whether something that can't be read comes after `upcoming`. */
	unread?: boolean;
}

export interface SearchResults {
	tracks: Track[];
	artists: Artist[];
	albums: AlbumRef[];
	playlists: Playlist[];
}
