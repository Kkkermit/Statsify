/**
 * What the gallery says about each widget, and the widths it takes: part of customise mode's code, not the Overview's.
 *
 * The icons are ones the app starts with or nothing else uses. One that the Overview's widgets or another page draws
 * too would become a file of its own, to wait for as the Overview or customise mode opens.
 */
import {
	Activity,
	Album,
	Archive,
	Bookmark,
	CalendarCheck,
	Clock,
	Disc3,
	History,
	Hourglass,
	LayoutGrid,
	ListMusic,
	Mic2,
	Shapes,
	Sparkles,
	Trophy,
	type LucideIcon,
} from "lucide-react";
import type { WidgetInstance, WidgetType } from "../../settings/layout";

type WidgetWidth = WidgetInstance["width"];

interface CatalogEntry {
	description: string;
	source: string;
	icon: LucideIcon;
	/** The one it's added with comes first. */
	widths: readonly WidgetWidth[];
}

const ANY: readonly WidgetWidth[] = ["full", "half"];
const HALF_FIRST: readonly WidgetWidth[] = ["half", "full"];

export const CATALOG: Record<WidgetType, CatalogEntry> = {
	"now-playing": {
		description: "What's playing, with its controls, or a way to start your top tracks.",
		source: "Spotify, as you listen",
		icon: Disc3,
		widths: ANY,
	},
	"key-stats": {
		description: "Your listening time, streams and top artist of the last 30 days, and your streak.",
		source: "Your listening history, or Spotify without one",
		icon: Activity,
		// Four tiles need the whole width.
		widths: ["full"],
	},
	"top-tracks": {
		description: "The songs Spotify ranks highest for you, over 4 weeks, 6 months or a year.",
		source: "Spotify's top tracks",
		icon: Trophy,
		widths: HALF_FIRST,
	},
	recent: { description: "Your latest plays on any device.", source: "Spotify", icon: History, widths: HALF_FIRST },
	"top-artists": {
		description: "The artists Spotify ranks highest for you, in a row of pictures.",
		source: "Spotify's top artists",
		icon: Mic2,
		widths: ANY,
	},
	"listening-clock": {
		description: "The hours of the day you listen most.",
		source: "Your listening history, or your last 50 plays",
		icon: Clock,
		widths: ANY,
	},
	"new-releases": {
		description: "New albums and singles from the artists in your playlists.",
		source: "Spotify, checked a few artists at a time",
		icon: Sparkles,
		widths: HALF_FIRST,
	},
	pinned: {
		description: "The playlists and folders you pinned in the sidebar.",
		source: "Kept on this device",
		icon: Bookmark,
		widths: HALF_FIRST,
	},
	playlist: {
		description: "The first songs of a playlist you choose, with Play and Shuffle.",
		source: "Spotify, with the copy kept on this device",
		icon: ListMusic,
		widths: HALF_FIRST,
	},
	"this-week": {
		description: "Monday to today next to the same time last week, day by day.",
		source: "Your listening history",
		icon: CalendarCheck,
		widths: ANY,
	},
	"on-this-day": {
		description: "What you played on today's date in earlier years.",
		source: "Your listening history",
		icon: Hourglass,
		widths: HALF_FIRST,
	},
	"never-played": {
		description: "Songs you liked or put in a playlist, but have never played.",
		source: "What you kept from your Spotify export",
		icon: Archive,
		widths: HALF_FIRST,
	},
	"top-genres": {
		description: "The genres of your top artists, weighted by how high each ranks.",
		source: "Spotify's top artists",
		icon: Shapes,
		widths: HALF_FIRST,
	},
	"top-albums": {
		description: "Albums ranked from your top tracks.",
		source: "Spotify's top tracks",
		icon: Album,
		widths: HALF_FIRST,
	},
	"quick-links": {
		description: "Big links to your pages, in your sidebar's order.",
		source: "Nothing to download",
		icon: LayoutGrid,
		widths: ANY,
	},
};
