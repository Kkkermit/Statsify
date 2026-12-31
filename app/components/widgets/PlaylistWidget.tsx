import { ListMusic, Play, Shuffle } from "lucide-react";
import { useEffect } from "react";
import { useLocation } from "react-router";
import { pluralize } from "../../lib/format";
import { usePlayer } from "../../player/store";
import { setWidgetOptions, useLayout } from "../../settings/layout";
import { SpotifyError } from "../../spotify/client";
import { usePlaylist, usePlaylistItems } from "../../spotify/queries";
import { startCustomise } from "../customise/customiseStore";
import { TrackList, TrackListSkeleton } from "../media/TrackList";
import { PlayButton } from "../player/PlayButton";
import { Button } from "../ui/Button";
import { EmptyState, ErrorState } from "../ui/Feedback";
import { Section } from "../ui/Layout";
import type { WidgetProps } from "./registry";

/** A playlist's first songs. The copy kept on this device shows at once, while Spotify is asked whether it changed. */
export function PlaylistWidget({ widget, options }: WidgetProps) {
	const { playlistId, playlistName, rows = 6 } = options;
	const playlist = usePlaylist(playlistId);
	const items = usePlaylistItems(playlistId);
	const playContext = usePlayer((s) => s.playContext);
	const { pathname } = useLocation();
	const p = playlist.data;
	const name = p?.name ?? playlistName ?? "Playlist";

	// Customise mode goes by the name kept with the widget, so a rename on Spotify is saved. It follows Spotify's name
	// alone: following the kept one too, two tabs with different copies of the playlist would overwrite each other for ever.
	const spotifyName = p?.name;
	useEffect(() => {
		const kept = useLayout.getState().overview.find((w) => w.id === widget.id)?.options;
		if (spotifyName && kept?.playlistId === playlistId && kept?.playlistName !== spotifyName)
			setWidgetOptions(widget.id, { playlistName: spotifyName });
	}, [widget.id, playlistId, spotifyName]);

	if (!playlistId)
		return (
			<Section id={widget.id} title="Playlist">
				<EmptyState
					icon={<ListMusic />}
					title="No playlist chosen"
					className="card !py-8"
					action={
						<Button variant="outline" size="sm" onClick={() => startCustomise("overview", pathname)}>
							Customise
						</Button>
					}
				>
					Choose one in Customise, from this widget's options.
				</EmptyState>
			</Section>
		);

	// A long playlist's first songs show before the rest have come.
	const shown = (items.data ?? items.progress.rows).slice(0, rows);
	const gone = [playlist.error, items.error].some((e) => e instanceof SpotifyError && e.status === 404);
	const failed = items.error ?? playlist.error;
	return (
		<Section
			id={widget.id}
			title={name}
			description={p ? `${p.owner.name} · ${pluralize(p.trackCount ?? shown.length, "song")}` : "Playlist"}
			action={{ to: `/playlist/${playlistId}`, label: "Open" }}
		>
			<div className="mb-4 flex flex-wrap gap-2">
				<PlayButton
					size="sm"
					icon={<Play aria-hidden className="size-4 fill-current" />}
					aria-label={`Play ${name}`}
					disabled={!p || gone}
					onPlay={() => p && void playContext(p.uri)}
				>
					Play
				</PlayButton>
				<PlayButton
					size="sm"
					variant="outline"
					icon={<Shuffle aria-hidden className="size-4" />}
					aria-label={`Shuffle ${name}`}
					disabled={!p || gone}
					onPlay={() => p && void playContext(p.uri, { shuffle: true })}
				>
					Shuffle
				</PlayButton>
			</div>
			{gone ? (
				<EmptyState icon={<ListMusic />} title="This playlist isn't available any more" className="card !py-8">
					It may have been deleted, or it's no longer shared with you. Choose another in Customise, from this widget's
					options.
				</EmptyState>
			) : shown.length ? (
				<>
					{/* Spotify couldn't say whether it changed. The playlist's page says why. */}
					{playlist.isError ? (
						<p role="status" className="mb-3 text-sm text-muted">
							Showing the copy saved on this device, which may be out of date.
						</p>
					) : null}
					<TrackList
						label={name}
						tracks={shown.map((i) => i.track)}
						showAlbum={false}
						onPlay={(t) => p && void playContext(p.uri, { offsetUri: t.uri, song: t })}
					/>
				</>
			) : items.isPending ? (
				<TrackListSkeleton rows={rows} showAlbum={false} />
			) : failed ? (
				<ErrorState
					error={failed}
					onRetry={() => {
						if (playlist.isError) void playlist.refetch();
						if (items.isError) void items.refetch();
					}}
				/>
			) : (
				<EmptyState icon={<ListMusic />} title="This playlist is empty" className="card !py-8">
					Songs added to it in Spotify show up here.
				</EmptyState>
			)}
		</Section>
	);
}
