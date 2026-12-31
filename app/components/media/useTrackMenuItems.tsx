import { ChartNoAxesColumn, CirclePlus, Copy, Disc3, ExternalLink, Headphones, Heart, HeartOff, ListPlus, Mic2, Pause, Play } from "lucide-react";
import { copyText } from "../../lib/clipboard";
import { useHistory } from "../../history/store";
import { useNavigate } from "react-router";
import { canAddToPlaylist, openAddToPlaylist } from "../../library/addToPlaylistStore";
import { setLiked, useLiked } from "../../library/liked";
import { openExternal } from "../../lib/platform";
import { usePreview } from "../../player/preview";
import { usePlayer } from "../../player/store";
import type { Track } from "../../spotify/types";
import { openTrackStats } from "../history/openTrack";
import type { MenuItem } from "../ui/Menu";

function likeItem({ liked, checking }: { liked: boolean | undefined; checking: boolean }, track: Track): MenuItem {
	if (checking) return { label: "Checking Liked Songs…", icon: <Heart />, onSelect: () => undefined, disabled: true };
	// Unknown (the check failed) offers saving, harmless if the song is there already.
	if (liked) return { label: "Remove from Liked Songs", icon: <HeartOff />, onSelect: () => setLiked(track, false) };
	return { label: "Save to Liked Songs", icon: <Heart />, onSelect: () => setLiked(track, true) };
}

/** What the row's own Play button does. */
interface PlayItem {
	/** It's this song that plays, so the item pauses it. */
	playing: boolean;
	disabled: boolean;
	press: () => void;
}

/** Whether the song is liked is asked only once the menu is `open`, not for every row of a list. */
export function useTrackMenuItems(track: Track, open: boolean, { playing, disabled, press }: PlayItem): MenuItem[] {
	const navigate = useNavigate();
	const addToQueue = usePlayer((s) => s.addToQueue);
	const preview = usePreview((s) => s.open);
	const hasHistory = useHistory((s) => Boolean(s.dataset?.ts.length));
	const like = useLiked(track, { wanted: open });
	const showStats = () => openTrackStats(track);
	return [
		{ label: playing ? "Pause" : "Play", icon: playing ? <Pause /> : <Play />, onSelect: press, disabled },
		...(hasHistory && track.kind === "track" ? [{ label: "Your listening stats", icon: <ChartNoAxesColumn />, onSelect: showStats }] : []),
		{ label: "Play 30-second preview", icon: <Headphones />, onSelect: () => preview(track), disabled: track.isLocal },
		{ label: "Add to queue", icon: <ListPlus />, onSelect: () => void addToQueue(track), disabled: !track.uri || track.isLocal },
		...(like.likable ? [likeItem(like, track)] : []),
		...(canAddToPlaylist(track) ? [{ label: "Add to playlist…", icon: <CirclePlus />, onSelect: () => openAddToPlaylist(track) }] : []),
		...(track.artists[0]?.id && track.kind === "track"
			? [{ label: "Go to artist", icon: <Mic2 />, onSelect: () => navigate(`/artist/${track.artists[0].id}`) }]
			: []),
		...(track.album.id && track.kind === "track" ? [{ label: "Go to album", icon: <Disc3 />, onSelect: () => navigate(`/album/${track.album.id}`) }] : []),
		{ label: "Open in Spotify", icon: <ExternalLink />, onSelect: () => void openExternal(track.uri || track.url), disabled: !track.uri && !track.url },
		{
			label: "Copy link",
			icon: <Copy />,
			onSelect: () => {
				void copyText(track.url, "Link copied");
			},
			disabled: !track.url,
		},
	];
}

