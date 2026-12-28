import { Link } from "react-router";
import { useMyPlaylists } from "../../spotify/queries";
import type { PlaybackState, Track } from "../../spotify/types";

/** Shown when Statsify can name it without asking Spotify. */
export function PlayingFrom({ context, item }: { context: PlaybackState["context"]; item: Track | null }) {
	// Only a playlist's name takes the list of the user's playlists.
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
