import { useEffect, useRef } from "react";
import { Link } from "react-router";
import { jumpingThroughQueue, UP_NEXT_LENGTH, usePlayer } from "../../player/store";
import { useMyPlaylists, useQueue } from "../../spotify/queries";
import type { PlaybackState, Track } from "../../spotify/types";
import { TrackList, TrackListSkeleton } from "../media/TrackList";

/**
 * Song rows reach into the padding of the card or panel they're in, as lists in dialogs do: their
 * own padding then lines them up with its title, and a phone's narrow card leaves titles more room.
 */
export const IN_PADDING = "-mx-2";

/**
 * What plays next: Spotify's queue, the songs added to it first, then the rest of the playlist or
 * album. Playing one skips to it, so what comes after it plays on as before.
 */
export function UpNext() {
	const uri = usePlayer((s) => s.state?.item?.uri ?? null);
	const playFromQueue = usePlayer((s) => s.playFromQueue);
	const queue = useQueue(Boolean(uri));
	const refetch = queue.refetch;
	const box = useRef<HTMLDivElement>(null);
	// Spotify's queue moves on with every song. A jump shows its song before the skips reach it, and
	// asks again when they have.
	useEffect(() => {
		if (uri && !jumpingThroughQueue()) void refetch();
	}, [uri, refetch]);

	// A queue that follows another song (an answer from before the song changed) would count its
	// skips from the wrong one: until Spotify answers for this song, it's still loading.
	const current = queue.data && (queue.data.currentUri === null || queue.data.currentUri === uri);
	const upcoming = (current && queue.data?.upcoming.slice(0, UP_NEXT_LENGTH)) || [];
	// Spotify's queue can lag a song change by a moment: ask again until it has caught up. Not after
	// a failure, which says so with a Try again: asked every second, a refusal (a rate limit, even)
	// would go on as long as the panel is open.
	const behind = Boolean(queue.data) && !current && !queue.isFetching && !queue.isError;
	useEffect(() => {
		if (!behind || jumpingThroughQueue()) return;
		const id = window.setTimeout(() => void refetch(), 1_000);
		return () => window.clearTimeout(id);
	}, [behind, refetch]);
	// The row's own song object, so a song queued twice plays from the row that was chosen.
	const play = (track: Track) => {
		const position = upcoming.indexOf(track);
		const ignored = jumpingThroughQueue();
		void playFromQueue(track, position);
		if (ignored || !jumpingThroughQueue()) return;
		// Rows are kept by place, so a row past those left after the skips goes, and focus would go
		// with it (out of the Queue panel, even): the song after the chosen one takes it, or the list.
		const rows = Array.from(box.current?.querySelectorAll('[role="row"]') ?? []);
		const left = upcoming.length - position - 1;
		if (rows.findIndex((row) => row.contains(document.activeElement)) < left) return;
		(left ? rows[0]?.querySelector<HTMLElement>("button:not(:disabled)") : box.current)?.focus();
	};

	return (
		<div ref={box} tabIndex={-1} className="rounded-xl">
			{queue.isPending || (queue.data && !current && !queue.isError) ? (
				<div className={IN_PADDING}>
					<TrackListSkeleton rows={5} showAlbum={false} />
				</div>
			) : queue.isError ? (
				<p role="alert" className="text-sm text-muted">
					Couldn't load the queue right now.{" "}
					<button
						type="button"
						className="font-semibold text-fg underline underline-offset-2"
						onClick={() => void refetch()}
					>
						Try again
					</button>
				</p>
			) : upcoming.length ? (
				<div className={IN_PADDING}>
					<TrackList label="Up next" tracks={upcoming} showAlbum={false} markPlaying={false} onPlay={play} />
				</div>
			) : (
				<p className="text-sm text-muted">Nothing queued. Add songs from any song's ⋯ menu.</p>
			)}
		</div>
	);
}

/** Where the music comes from, when Statsify can name it without asking Spotify. */
export function PlayingFrom({ context, item }: { context: PlaybackState["context"]; item: Track | null }) {
	// Only a playlist needs the list of the user's playlists to be named.
	const playlists = useMyPlaylists(context?.type === "playlist");
	if (!context || !item) return null;
	const playlist = context.type === "playlist" ? playlists.data?.find((p) => p.uri === context.uri) : undefined;
	const artist = context.type === "artist" ? item.artists.find((a) => a.uri === context.uri) : undefined;
	const from = playlist
		? { name: playlist.name, to: `/playlist/${playlist.id}` }
		: context.type === "collection" || context.uri.endsWith(":collection")
			? { name: "Liked Songs", to: "/library?tab=liked" }
			: context.type === "album" && item.album.uri === context.uri
				? { name: item.album.name, to: `/album/${item.album.id}` }
				: artist?.id
					? { name: artist.name, to: `/artist/${artist.id}` }
					: null;
	if (!from) return null;
	return (
		<p className="min-w-0 truncate text-sm text-muted">
			Playing from{" "}
			<Link to={from.to} className="font-semibold text-fg hover:underline">
				{from.name}
			</Link>
		</p>
	);
}
