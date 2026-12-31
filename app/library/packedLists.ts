/** The compact JSON the kept lists are stored as (`cache.ts`), and the checks on reading it back. */
import type { Album, AlbumRef, Artist, ArtistRef, Playlist, PlaylistItem, SavedAlbum, SpotifyImage, Track } from "../spotify/types";

export const isText = (v: unknown): v is string => typeof v === "string";
export const isCount = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
export const optional = <T>(v: unknown, check: (v: unknown) => v is T): v is T | null => v === null || check(v);

export class Malformed extends Error {}

function check<T>(ok: boolean, value: T): T {
	if (!ok) throw new Malformed("malformed list");
	return value;
}

/** Artwork links as Spotify and the demo give them: any other wasn't written by Statsify. */
const isImageUrl = (v: unknown): v is string => isText(v) && (v.startsWith("https://") || v.startsWith("data:image/"));

function image(raw: unknown): SpotifyImage {
	const [url, width, height] = check(Array.isArray(raw) && raw.length === 3, raw as unknown[]);
	return check(isImageUrl(url) && optional(width, isCount) && optional(height, isCount), {
		url,
		width,
		height,
	} as SpotifyImage);
}

function isImage(v: unknown): v is SpotifyImage {
	const i = v as Partial<SpotifyImage> | null;
	return Boolean(i && isImageUrl(i.url) && optional(i.width, isCount) && optional(i.height, isCount));
}

export function isPlaylist(v: unknown): v is Playlist {
	const p = v as Partial<Playlist> | null;
	return Boolean(
		p &&
		isText(p.id) &&
		p.id &&
		isText(p.name) &&
		isText(p.description) &&
		Array.isArray(p.images) &&
		p.images.every(isImage) &&
		p.owner &&
		isText(p.owner.id) &&
		isText(p.owner.name) &&
		(p.public === null || typeof p.public === "boolean") &&
		typeof p.collaborative === "boolean" &&
		optional(p.trackCount, isCount) &&
		isText(p.uri) &&
		optional(p.snapshotId, isText),
	);
}

/** Only the fields Statsify reads, whatever else an object has picked up. */
export function playlistFields(p: Playlist): Playlist {
	return {
		id: p.id,
		name: p.name,
		description: p.description,
		images: p.images.map(({ url, width, height }) => ({ url, width, height })),
		owner: { id: p.owner.id, name: p.owner.name },
		public: p.public,
		collaborative: p.collaborative,
		trackCount: p.trackCount,
		uri: p.uri,
		snapshotId: p.snapshotId ?? null,
	};
}

type PackedArtist = [id: string, name: string, uri: string];
type PackedAlbum = [
	id: string,
	name: string,
	uri: string,
	albumType: string,
	releaseDate: string | null,
	releaseYear: number | null,
	images: [string, number | null, number | null][],
	artists: number[],
];
type PackedRow = [
	kind: 0 | 1,
	id: string,
	name: string,
	/** 0 when it is the usual `spotify:track:<id>` (or episode). */
	uri: string | 0,
	/** 0 when it is the usual `https://open.spotify.com/track/<id>` (or episode). */
	url: string | 0,
	durationMs: number,
	/** 1: explicit, 2: a local file. */
	flags: number,
	popularity: number | null,
	previewUrl: string | null,
	trackNumber: number | null,
	album: number,
	artists: number[],
	addedAt: string | null,
];

const KINDS = ["track", "episode"] as const;
const usualUri = (kind: Track["kind"], id: string) => `spotify:${kind}:${id}`;
const usualUrl = (kind: Track["kind"], id: string) => `https://open.spotify.com/${kind}/${id}`;

/** Songs as rows that point into tables of artists and albums, which a playlist repeats a lot. */
export function packSongs(items: PlaylistItem[]): string {
	const artists: PackedArtist[] = [];
	const albums: PackedAlbum[] = [];
	const artistIndex = new Map<string, number>();
	const albumIndex = new Map<string, number>();
	const artistOf = (a: ArtistRef) => {
		const packed: PackedArtist = [a.id, a.name, a.uri];
		const key = JSON.stringify(packed);
		let i = artistIndex.get(key);
		if (i === undefined) artistIndex.set(key, (i = artists.push(packed) - 1));
		return i;
	};
	const albumOf = (a: AlbumRef) => {
		const packed: PackedAlbum = [
			a.id,
			a.name,
			a.uri,
			a.albumType,
			a.releaseDate,
			a.releaseYear,
			a.images.map((img) => [img.url, img.width, img.height]),
			a.artists.map(artistOf),
		];
		const key = JSON.stringify(packed);
		let i = albumIndex.get(key);
		if (i === undefined) albumIndex.set(key, (i = albums.push(packed) - 1));
		return i;
	};
	const rows = items.map(({ track: t, addedAt }): PackedRow => [
		t.kind === "episode" ? 1 : 0,
		t.id,
		t.name,
		t.id && t.uri === usualUri(t.kind, t.id) ? 0 : t.uri,
		t.id && t.url === usualUrl(t.kind, t.id) ? 0 : t.url,
		t.durationMs,
		(t.explicit ? 1 : 0) | (t.isLocal ? 2 : 0),
		t.popularity,
		t.previewUrl,
		t.trackNumber,
		albumOf(t.album),
		t.artists.map(artistOf),
		addedAt,
	]);
	return JSON.stringify({ a: artists, b: albums, t: rows });
}

const isIndexInto = (v: unknown, table: unknown[]) =>
	typeof v === "number" && Number.isInteger(v) && v >= 0 && v < table.length;
const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** What `packSongs` stored. Throws `Malformed` for anything else. */
export function unpackSongs(json: string): PlaylistItem[] {
	const data = JSON.parse(json) as { a?: unknown; b?: unknown; t?: unknown } | null;
	check(Boolean(data) && Array.isArray(data?.a) && Array.isArray(data?.b) && Array.isArray(data?.t), null);
	const { a, b, t } = data as { a: unknown[]; b: unknown[]; t: unknown[] };
	const artists = a.map((raw): ArtistRef => {
		const [id, name, uri] = check(Array.isArray(raw) && raw.length === 3, raw as unknown[]);
		return check(isText(id) && isText(name) && isText(uri), { id, name, uri } as ArtistRef);
	});
	const artistList = (raw: unknown) =>
		check(Array.isArray(raw) && raw.every((i) => isIndexInto(i, artists)), raw as number[]).map((i) => artists[i]);
	const albums = b.map((raw): AlbumRef => {
		const [id, name, uri, albumType, releaseDate, releaseYear, images, albumArtists] = check(
			Array.isArray(raw) && raw.length === 8,
			raw as unknown[],
		);
		check(
			isText(id) &&
				isText(name) &&
				isText(uri) &&
				isText(albumType) &&
				optional(releaseDate, isText) &&
				optional(releaseYear, isNumber) &&
				Array.isArray(images),
			null,
		);
		return {
			id,
			name,
			uri,
			albumType,
			releaseDate,
			releaseYear,
			images: (images as unknown[]).map(image),
			artists: artistList(albumArtists),
		} as AlbumRef;
	});
	return t.map((raw): PlaylistItem => {
		const [
			kindIndex,
			id,
			name,
			uri,
			url,
			durationMs,
			flags,
			popularity,
			previewUrl,
			trackNumber,
			album,
			trackArtists,
			addedAt,
		] = check(Array.isArray(raw) && raw.length === 13, raw as unknown[]);
		check(
			(kindIndex === 0 || kindIndex === 1) &&
				isText(id) &&
				isText(name) &&
				(uri === 0 ? id !== "" : isText(uri)) &&
				(url === 0 ? id !== "" : isText(url)) &&
				isCount(durationMs) &&
				isCount(flags) &&
				optional(popularity, isNumber) &&
				optional(previewUrl, isText) &&
				optional(trackNumber, isNumber) &&
				isIndexInto(album, albums) &&
				optional(addedAt, isText),
			null,
		);
		const kind = KINDS[kindIndex as 0 | 1];
		const track: Track = {
			id: id as string,
			kind,
			name: name as string,
			uri: uri === 0 ? usualUri(kind, id as string) : (uri as string),
			durationMs: durationMs as number,
			explicit: ((flags as number) & 1) !== 0,
			popularity: popularity as number | null,
			previewUrl: previewUrl as string | null,
			artists: artistList(trackArtists),
			album: albums[album as number],
			trackNumber: trackNumber as number | null,
			isLocal: ((flags as number) & 2) !== 0,
			url: url === 0 ? usualUrl(kind, id as string) : (url as string),
		};
		return { addedAt: addedAt as string | null, track };
	});
}

export const packPlaylists = (playlists: Playlist[]): string => JSON.stringify(playlists.map(playlistFields));

export function unpackPlaylists(json: string): Playlist[] {
	const playlists = JSON.parse(json) as unknown;
	return check(Array.isArray(playlists) && playlists.every(isPlaylist), playlists as Playlist[]);
}

export const packTracks = (tracks: Track[]): string => packSongs(tracks.map((track) => ({ addedAt: null, track })));
export const unpackTracks = (json: string): Track[] => unpackSongs(json).map((i) => i.track);

const isArtistRef = (v: unknown): v is ArtistRef => {
	const a = v as Partial<ArtistRef> | null;
	return Boolean(a && isText(a.id) && isText(a.name) && isText(a.uri));
};

function isAlbumRef(v: unknown): v is AlbumRef {
	const a = v as Partial<AlbumRef> | null;
	return Boolean(
		isArtistRef(v) &&
		isText(a?.albumType) &&
		optional(a.releaseDate, isText) &&
		optional(a.releaseYear, isNumber) &&
		Array.isArray(a.images) &&
		a.images.every(isImage) &&
		Array.isArray(a.artists) &&
		a.artists.every(isArtistRef),
	);
}

const albumFields = (a: AlbumRef): AlbumRef => ({
	id: a.id,
	name: a.name,
	uri: a.uri,
	images: a.images,
	albumType: a.albumType,
	releaseDate: a.releaseDate,
	releaseYear: a.releaseYear,
	artists: a.artists,
});

function isArtist(v: unknown): v is Artist {
	const a = v as Partial<Artist> | null;
	return Boolean(
		isArtistRef(v) &&
		Array.isArray(a?.images) &&
		a.images.every(isImage) &&
		Array.isArray(a.genres) &&
		a.genres.every(isText) &&
		optional(a.followers, isNumber),
	);
}

const listOf = <T>(json: string, is: (v: unknown) => v is T): T[] => {
	const list = JSON.parse(json) as unknown;
	return check(Array.isArray(list) && list.every(is), list as T[]);
};

export const packArtists = (artists: Artist[]): string => JSON.stringify(artists);
export const unpackArtists = (json: string): Artist[] => listOf(json, isArtist);
export const packArtist = (artist: Artist): string => packArtists([artist]);
export const unpackArtist = (json: string): Artist => {
	const [artist] = unpackArtists(json);
	return check(artist !== undefined, artist);
};

export const packAlbums = (albums: AlbumRef[]): string => JSON.stringify(albums.map(albumFields));
export const unpackAlbums = (json: string): AlbumRef[] => listOf(json, isAlbumRef);

export const packSavedAlbums = (saved: SavedAlbum[]): string =>
	JSON.stringify(saved.map(({ addedAt, album }) => ({ addedAt, album: albumFields(album) })));
export const unpackSavedAlbums = (json: string): SavedAlbum[] =>
	listOf(json, (v): v is SavedAlbum => {
		const s = v as Partial<SavedAlbum> | null;
		return Boolean(s && isText(s.addedAt) && isAlbumRef(s.album));
	});

export const packAlbum = (album: Album): string =>
	JSON.stringify({ album: albumFields(album), label: album.label, songs: packTracks(album.tracks) });
export function unpackAlbum(json: string): Album {
	const { album, label, songs } = (JSON.parse(json) ?? {}) as { album?: unknown; label?: unknown; songs?: unknown };
	check(isAlbumRef(album) && optional(label, isText) && isText(songs), null);
	return { ...(album as AlbumRef), label: label as string | null, tracks: unpackTracks(songs as string) };
}
