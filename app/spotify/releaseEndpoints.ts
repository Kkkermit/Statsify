/**
 * The requests the New releases scan makes (`releases/scan.ts`), one page each, so the scan can
 * pace every request it sends: `before` runs right before each one goes out, the client's own
 * retries included. Apart from `endpoints.ts` because only the scan needs them, and it loads with
 * the New releases code, not at start-up. A 429 fails at once: the scan waits far longer than
 * Spotify asks.
 */
import { spotify, SpotifyError } from "./client";
import * as N from "./normalize";
import type { Artist, ArtistAlbum, Playlist, PlaylistItem, TimeRange } from "./types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- raw Spotify JSON; the normalisers check every field
type Raw = any;

export interface PacedOptions {
	/** The session the scan belongs to: nothing goes out once it has ended. */
	session: number;
	signal?: AbortSignal;
	/** Waits for the request's turn. */
	before: () => Promise<void>;
}

const entries = (v: unknown): Raw[] => (Array.isArray(v) ? v.filter((x) => x != null) : []);

async function get<T = Raw>(
	path: string,
	query: Record<string, string | number | undefined>,
	options: PacedOptions,
): Promise<T> {
	await options.before();
	return spotify<T>(path, {
		query,
		session: options.session,
		signal: options.signal,
		retryRateLimit: false,
		beforeRetry: options.before,
	});
}

const isLimitRefused = (err: unknown) =>
	err instanceof SpotifyError && err.status === 400 && /limit/i.test(err.message);

/** An album or single from an artist's list, with what the list says about it. */
export function artistAlbum(raw: Raw): ArtistAlbum {
	return {
		...N.albumRef(raw),
		group: typeof raw?.album_group === "string" ? raw.album_group : null,
		totalTracks:
			typeof raw?.total_tracks === "number" && Number.isSafeInteger(raw.total_tracks) && raw.total_tracks >= 0
				? raw.total_tracks
				: null,
	};
}

/**
 * The page size Development Mode accepts here (`getArtistAlbums` in `endpoints.ts` explains):
 * learnt once, so only the first artist pays for a refused 10.
 */
let latestLimit = 10;

export interface ArtistLatest {
	albums: ArtistAlbum[];
	/** How many albums and singles the artist has, when Spotify says. */
	total: number | null;
}

/**
 * An artist's newest albums and singles, unsorted: one page of both, and, when that page holds
 * no single and there are more, one page of singles. Spotify lists an artist's albums before
 * their singles, so someone with ten albums would otherwise never show a new single. Never more
 * pages: only the newest matter here. With as many as last time (`known`), there's no new single
 * to look for, which spares most of these second requests.
 */
export async function getArtistLatest(
	id: string,
	options: PacedOptions,
	known: number | null = null,
): Promise<ArtistLatest> {
	const path = `/artists/${encodeURIComponent(id)}/albums`;
	const ask = async (groups: string): Promise<{ items: ArtistAlbum[]; total: number | null }> => {
		for (;;) {
			try {
				const page = await get(path, { include_groups: groups, limit: latestLimit }, options);
				const total: unknown = page?.total;
				return {
					items: entries(page?.items).map(artistAlbum),
					total: typeof total === "number" && Number.isSafeInteger(total) ? total : null,
				};
			} catch (err) {
				if (latestLimit === 10 && isLimitRefused(err)) latestLimit = 5;
				else throw err;
			}
		}
	};
	const { items, total } = await ask("album,single");
	const hasSingle = items.some((a) => a.albumType === "single" || a.group === "single");
	if (hasSingle || total === null || total <= items.length || total === known) return { albums: items, total };
	return { albums: [...items, ...(await ask("single")).items], total };
}

/** Test helper: forget the page size learnt from Spotify. */
export function resetLatestLimitForTests(): void {
	latestLimit = 10;
}

/** One page (50) of the playlists in the user's library. */
export async function getPlaylistsPage(
	offset: number,
	options: PacedOptions,
): Promise<{ items: Playlist[]; more: boolean }> {
	const page = await get("/me/playlists", { limit: 50, offset }, options);
	return {
		items: entries(page?.items).map(N.playlist),
		more: typeof page?.next === "string" && entries(page?.items).length > 0,
	};
}

/** One page (50) of a playlist's songs, from the 2026 `/items` or, where that's missing, the legacy `/tracks`. */
export async function getPlaylistItemsPage(
	id: string,
	offset: number,
	options: PacedOptions,
): Promise<{ items: PlaylistItem[]; more: boolean }> {
	const ask = (list: string) =>
		get(
			`/playlists/${encodeURIComponent(id)}/${list}`,
			{ limit: 50, offset, additional_types: "track,episode" },
			options,
		);
	const page = await ask("items").catch((err: unknown) => {
		if (err instanceof SpotifyError && err.status === 404) return ask("tracks");
		throw err;
	});
	const items = entries(page?.items);
	return {
		items: items.map(N.playlistItem).filter((x): x is PlaylistItem => x !== null),
		more: typeof page?.next === "string" && items.length > 0,
	};
}

/** One page (50) of the artists the user follows; `after` is the cursor of the next, if any. */
export async function getFollowedPage(
	after: string | undefined,
	options: PacedOptions,
): Promise<{ items: Artist[]; after: string | null }> {
	const data = await get("/me/following", { type: "artist", limit: 50, after }, options);
	const page = data?.artists;
	const items = entries(page?.items).map(N.artist);
	const next = page?.cursors?.after;
	return { items, after: items.length && page?.next && typeof next === "string" && next ? next : null };
}

/** The user's top 50 artists over a time range. */
export async function getTopArtistsPaced(range: TimeRange, options: PacedOptions): Promise<Artist[]> {
	const data = await get("/me/top/artists", { time_range: range, limit: 50 }, options);
	return entries(data?.items).map(N.artist);
}
