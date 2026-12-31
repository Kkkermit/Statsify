/**
 * The requests of the New releases scan (`releases/scan.ts`), one page each: `before` runs right
 * before each one goes out, retries included, so the scan can pace them. Apart from `endpoints.ts`,
 * which loads at start-up.
 */
import { isLimitRefused, spotify, SpotifyError } from "./client";
import * as N from "./normalize";
import { entries, type Raw } from "./normalize";
import type { Artist, ArtistAlbum, Playlist, PlaylistItem, TimeRange } from "./types";

export interface PacedOptions {
	session: number;
	signal?: AbortSignal;
	/** Waits for the request's turn. */
	before: () => Promise<void>;
}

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
		urgency: "background",
		retryRateLimit: false,
		beforeRetry: options.before,
	});
}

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

/** Halved once if Development Mode refuses it, for every artist after. */
let latestLimit = 10;

export interface ArtistLatest {
	albums: ArtistAlbum[];
	total: number | null;
}

/**
 * An artist's newest albums and singles, unsorted. Spotify lists albums before singles, so when a
 * page holds no single, a second one asks for those, unless the `total` is still what it was last time (`known`).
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

export function resetLatestLimitForTests(): void {
	latestLimit = 10;
}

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

/** From the 2026 `/items` or, where that's missing, the legacy `/tracks`. */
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

/** `after` is the cursor of the next page, if there is one. */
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

export async function getTopArtistsPaced(range: TimeRange, options: PacedOptions): Promise<Artist[]> {
	const data = await get("/me/top/artists", { time_range: range, limit: 50 }, options);
	return entries(data?.items).map(N.artist);
}
