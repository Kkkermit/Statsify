/** Every figure's name and icon, the same wherever it shows. */
import {
	Activity,
	CalendarClock,
	CalendarDays,
	CalendarPlus,
	Clock3,
	Flame,
	Hash,
	ListMusic,
	Mic2,
	Music2,
	SkipForward,
	Tags,
} from "lucide-react";
import { formatNumber } from "../../lib/format";
import { playsLink } from "../history/playsLink";
import type { Lead } from "../ui/Lead";

export const FIGURE = {
	time: { label: "Listening time", icon: <Clock3 /> },
	/** Plays of 30 seconds or more. "Plays" is every play, short ones included. */
	streams: { label: "Streams", icon: <Activity /> },
	songs: { label: "Different songs", icon: <Music2 /> },
	artists: { label: "Different artists", icon: <Mic2 /> },
	topArtist: { label: "Top artist", icon: <Mic2 /> },
	topGenre: { label: "Top genre", icon: <Tags /> },
	days: { label: "Days listened", icon: <CalendarDays /> },
	longestStreak: { label: "Longest streak", icon: <Flame /> },
	currentStreak: { label: "Current streak", icon: <Flame /> },
	first: { label: "First listened", icon: <CalendarPlus /> },
	last: { label: "Last listened", icon: <CalendarClock /> },
	rank: { label: "Rank by streams", icon: <Hash /> },
	rankByTime: { label: "Rank by listening time", icon: <Hash /> },
	skipRate: { label: "Skip rate", icon: <SkipForward /> },
	playlists: { label: "Playlists", icon: <ListMusic /> },
};

/** Under the streams, where the number of plays is known too. */
export const streamsNote = (plays: number): string => `Plays of 30 s or more, out of ${formatNumber(plays)}`;

/** Where a listening time or a number of streams leads: to the plays it adds up. */
export const playsLead = (from: number, to: number, period: string): Lead => ({ to: playsLink(from, to), hint: `every play ${period}` });
