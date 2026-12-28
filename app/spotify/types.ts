/**
 * Domain types, which `normalize.ts` makes from Spotify's responses. What Spotify no longer gives
 * every app (popularity, followers, an album's label) is nullable.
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

/** An album or single from an artist's list of releases (`/artists/{id}/albums`). */
export interface ArtistAlbum extends AlbumRef {
	/** Why it's in the list: "album", "single", "compilation" or "appears_on". */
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
	/** The original of a song Spotify relinked (`linked_from`) to a copy available in the account's country. */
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
	/** Changes with every change to the playlist. */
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
	/** An ad: Spotify names no song meanwhile. */
	ad?: true;
	context: { type: string; uri: string } | null;
	/** Controls Spotify would refuse right now: skipping an ad, shuffling a podcast. */
	disallows?: Partial<Record<PlayerAction, true>>;
	/** When this snapshot was taken (epoch ms), to work out the progress since. */
	fetchedAt: number;
}

export type PlayerAction = "pause" | "resume" | "seek" | "next" | "previous" | "shuffle" | "repeatContext" | "repeatTrack" | "transfer";

export interface Queue {
	upcoming: Track[];
	/** The song `upcoming` comes after. */
	currentUri: string | null;
	/** The song that one was relinked from, if it was. */
	currentLinkedFrom?: string;
	/** Whether the answer was about as long as Spotify's get (20 songs). */
	full: boolean;
	/** Whether an entry that can't be read comes after `upcoming`. */
	unread?: boolean;
}

export interface SearchResults {
	tracks: Track[];
	artists: Artist[];
	albums: AlbumRef[];
	playlists: Playlist[];
}
