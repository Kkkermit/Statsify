/**
 * What Statsify can keep from Spotify's "Account data" export besides the listening history: the
 * things the Web API doesn't share, or only a page at a time. Every part is optional; one is kept
 * only when the user chooses it after an import, and only on this device.
 */

export interface SavedSong {
	name: string;
	artist: string;
	album: string | null;
	uri: string | null;
}

export interface SavedItem {
	name: string;
	/** The artist of an album, the publisher of a show, the show of an episode. */
	by: string | null;
	uri: string | null;
}

/** YourLibrary.json. */
export interface LibraryPart {
	songs: SavedSong[];
	albums: SavedItem[];
	artists: SavedItem[];
	shows: SavedItem[];
	episodes: SavedItem[];
	/** "Don't play this": the Web API doesn't share these. */
	hiddenSongs: SavedSong[];
	hiddenArtists: SavedItem[];
}

export interface ExportedPlaylist {
	name: string;
	/** Epoch ms of the day it last changed. */
	changedAt: number | null;
	followers: number | null;
	/** Indexes into `PlaylistsPart.songs`, in the playlist's order. */
	songs: number[];
	/** Episodes, audiobooks and local files, which aren't kept one by one. */
	others: number;
}

/** Playlist1.json, Playlist2.json... */
export interface PlaylistsPart {
	/** Each song once, however many playlists have it. */
	songs: SavedSong[];
	lists: ExportedPlaylist[];
}

export interface PastSearch {
	at: number;
	query: string;
	/** Spotify URIs of what was opened from the results. */
	opened: string[];
}

/** SearchQueries.json, newest first. */
export interface SearchesPart {
	searches: PastSearch[];
}

/** Follow.json (counts only: the names are other people's) and the join date from Userdata.json (nothing else in it). */
export interface ProfilePart {
	joinedAt: number | null;
	followers: number | null;
	following: number | null;
	blocked: number | null;
}

/** A song, artist or genre in one of Spotify's own recaps. Some come as a URI alone. */
export interface RecapEntry {
	name: string | null;
	artist: string | null;
	uri: string | null;
	streams: number | null;
	ms: number | null;
}

/** Wrapped2025.json. */
export interface Wrapped {
	year: number;
	ms: number | null;
	topSongs: RecapEntry[];
	topArtists: RecapEntry[];
	topGenres: string[];
	/** How many different ones were played in the year. */
	songs: number | null;
	artists: number | null;
	genres: number | null;
	/** The day with the most listening: `YYYY-MM-DD`. */
	topDay: { day: string; ms: number | null } | null;
}

/** A month of YourSoundCapsule.json. */
export interface CapsuleMonth {
	/** `YYYY-MM`. */
	month: string;
	streams: number | null;
	ms: number | null;
	topSongs: RecapEntry[];
	topArtists: RecapEntry[];
	topGenres: RecapEntry[];
}

/** Newest first. A later export adds its years and months to the ones kept. */
export interface RecapsPart {
	wrapped: Wrapped[];
	months: CapsuleMonth[];
}

export interface DatedText {
	text: string;
	at: number | null;
}

/** Spotify's own summary of the user's taste, and Marquee.json: which group of listeners each artist has them in. */
export interface TastePart {
	notes: DatedText[];
	audiences: { artist: string; group: string }[];
}

/** Inferences.json: the interests and audience segments Spotify uses for ads. */
export interface InterestsPart {
	interests: string[];
}

/** What the user asked Spotify for in words: AI playlist and DJ prompts, voice commands. Newest first. */
export interface RequestsPart {
	requests: (DatedText & { kind: "prompt" | "voice" })[];
}

/** Podcast interactivity: what the user rated and wrote. Newest first. */
export interface PodcastsPart {
	ratings: { show: string; stars: number; at: number | null }[];
	comments: (DatedText & { show: string | null; episode: string | null })[];
}

export interface Parts {
	library: LibraryPart;
	playlists: PlaylistsPart;
	searches: SearchesPart;
	profile: ProfilePart;
	recaps: RecapsPart;
	taste: TastePart;
	interests: InterestsPart;
	requests: RequestsPart;
	podcasts: PodcastsPart;
}

export type PartId = keyof Parts;

/** In the order they are offered and listed. */
export const PART_IDS: readonly PartId[] = [
	"library",
	"playlists",
	"searches",
	"recaps",
	"taste",
	"profile",
	"requests",
	"podcasts",
	"interests",
];

/** The parts kept for one account. */
export interface AccountData {
	version: 1;
	owner: string;
	parts: Partial<Parts>;
	/** When each part was last imported (epoch ms). */
	importedAt: Partial<Record<PartId, number>>;
}

/** Kinds of file an export holds that Statsify never opens: they say nothing about listening, and much about the person. */
export type PrivateKind = "payments" | "address" | "identity" | "messages" | "support" | "location" | "creator";

/** What an import found besides plays. Nothing in it is kept until the user chooses. */
export interface FoundData {
	parts: Partial<Parts>;
	/** Private files in the export, left unopened. */
	leftAlone: PrivateKind[];
	/** Files that should have held a part but couldn't be read, or only in part, with the reason. */
	unread: { name: string; error: string }[];
}
