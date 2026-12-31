/** What Statsify can keep of Spotify's "Account data" export besides the plays: only the parts the user chooses. */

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

/** Counts from Follow.json, without the names, and the day the account was made (`UserAttributes.json`, once `Userdata.json`). */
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

/** What Wrapped has held besides the top lists since 2025. */
export interface WrappedMore {
	/** Links of the year's most played artists, up to 50, most first. */
	artists: string[];
	albumsFinished: number | null;
	/** Where the user is among the top artist's listeners: 0.001 is in their top 0.1 %. */
	fanShare: number | null;
	daysListened: number | null;
	/** Days in a row. */
	streak: number | null;
	artistsDiscovered: number | null;
	/** "Listening age", and the years of music it goes by: "late 2010s". */
	age: { age: number; era: string | null } | null;
	club: { name: string; role: string | null } | null;
	/** Per cent of the listening. */
	moods: Record<"night" | "explicit" | "happy" | "chill" | "party", number | null>;
	/** Beats per minute. */
	tempo: number | null;
	/** The top artists' places month by month, January first. */
	race: { uri: string; ranks: (number | null)[] }[];
	/** What Spotify wrote about some of the days. */
	stories: { day: string; title: string; text: string | null }[];
}

/** Wrapped2025.json. */
export interface Wrapped {
	year: number;
	ms: number | null;
	topSongs: RecapEntry[];
	topArtists: RecapEntry[];
	topAlbums: RecapEntry[];
	/** By name. Since 2025 Wrapped has only codes, which nothing outside Spotify can read: they're left out. */
	topGenres: string[];
	/** How many different ones were played in the year. */
	songs: number | null;
	artists: number | null;
	genres: number | null;
	/** The day with the most listening: `YYYY-MM-DD`. */
	topDay: { day: string; ms: number | null } | null;
	/** Null for the years without any of it. */
	more: WrappedMore | null;
}

/** A recap of YourSoundCapsule.json. */
export interface Capsule {
	streams: number | null;
	ms: number | null;
	topSongs: RecapEntry[];
	topArtists: RecapEntry[];
	topGenres: RecapEntry[];
}
export interface CapsuleMonth extends Capsule {
	/** `YYYY-MM`. */
	month: string;
}
/** Since 2026 an export has the last few weeks in place of the last few months. */
export interface CapsuleWeek extends Capsule {
	/** Its Monday: `YYYY-MM-DD`. */
	week: string;
}

export const MOMENT_KINDS = [
	/** A week's listening time, with the songs and artists it was spent on (or one playlist's). */
	"milestone",
	/** Songs, albums or moods by the time spent on them. */
	"time",
	"repeat",
	/** Per cent of a week's listening. */
	"share",
	/** Among the first in the country to play a song. */
	"early",
	"streak",
	"pair",
	/** Far more than the country's average. */
	"standout",
] as const;
export type MomentKind = (typeof MOMENT_KINDS)[number];

/** Something Sound Capsule pointed out about a week. */
export interface Moment {
	/** The week's Sunday: `YYYY-MM-DD`. */
	day: string;
	kind: MomentKind;
	/** Names alone: Spotify doesn't say which are songs, artists or playlists. */
	about: { name: string; ms: number | null }[];
	/** What the figure counts depends on the kind: ms, plays, days, per cent or a place. */
	value: number | null;
	/** ms the country's listeners average, for "standout". */
	usual: number | null;
	/** Two letters. */
	country: string | null;
	/** What "time" lists: "album", "mood". */
	of: string | null;
}

/** Newest first. */
export interface RecapsPart {
	wrapped: Wrapped[];
	months: CapsuleMonth[];
	weeks: CapsuleWeek[];
	moments: Moment[];
}

export interface DatedText {
	text: string;
	at: number | null;
}

/** Spotify's own words on the user's taste, and Marquee.json: which group of its listeners each artist has them in. */
export interface TastePart {
	notes: DatedText[];
	audiences: { artist: string; group: string }[];
}

/** Inferences.json: the interests and audience segments Spotify uses for ads. */
export interface InterestsPart {
	/** As Spotify writes them: `adInterest` says what each means. */
	interests: string[];
	/** How many were only codes. Null in what an earlier version kept. */
	codes: number | null;
}

/** What the user asked Spotify for in words: AI playlist and DJ prompts, voice commands. Newest first. */
interface RequestsPart {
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

export interface AccountData {
	version: 1;
	owner: string;
	parts: Partial<Parts>;
	importedAt: Partial<Record<PartId, number>>;
}

/** Kinds of file that are never opened: they say nothing about listening, and much about the person. */
export type PrivateKind = "payments" | "address" | "identity" | "messages" | "support" | "location" | "creator";

/** What an import found besides plays. Nothing in it is kept until the user chooses. */
export interface FoundData {
	parts: Partial<Parts>;
	/** Private files in the export, left unopened. */
	leftAlone: PrivateKind[];
	/** Files with a part that couldn't be read, or only some of it. */
	unread: { name: string; error: string }[];
}
