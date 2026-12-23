import { useEffect } from "react";
import { Link } from "react-router";
import { jumpingThroughQueue, UP_NEXT_LENGTH, usePlayer } from "../../player/store";
import { useMyPlaylists, useQueue } from "../../spotify/queries";
import type { PlaybackState } from "../../spotify/types";
import { TrackList, TrackListSkeleton } from "../media/TrackList";

/**
 * What plays next: Spotify's queue, the songs added to it first, then the rest of the playlist or
 * album. Playing one skips to it, so what comes after it plays on as before.
 */
export function UpNext() {
	const uri = usePlayer((s) => s.state?.item?.uri ?? null);
	const playFromQueue = usePlayer((s) => s.playFromQueue);
	const queue = useQueue(Boolean(uri));
	const refetch = queue.refetch;
	// Spotify's queue moves on with every song. A jump shows its song before the skips reach it, and
	// asks again when they have.
	useEffect(() => {
		if (uri && !jumpingThroughQueue()) void refetch();
	}, [uri, refetch]);

	if (queue.isPending) return <TrackListSkeleton rows={5} showAlbum={false} />;
	if (queue.isError) {
		return (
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
		);
	}
	const upcoming = queue.data.upcoming.slice(0, UP_NEXT_LENGTH);
	if (!upcoming.length) return <p className="text-sm text-muted">Nothing queued. Add songs from any song's ⋯ menu.</p>;
	return (
		<TrackList
			label="Up next"
			tracks={upcoming}
			showAlbum={false}
			markPlaying={false}
			// The row's own song object, so a song queued twice plays from the row that was chosen.
			onPlay={(track) => void playFromQueue(track, upcoming.indexOf(track))}
		/>
	);
}

/** Where the music comes from, when Statsify can name it without asking Spotify. */
export function PlayingFrom({ state }: { state: PlaybackState }) {
	const playlists = useMyPlaylists();
	const context = state.context;
	if (!context || !state.item) return null;
	const { item } = state;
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
