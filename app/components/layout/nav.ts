import { Activity, ChartColumn, Disc3, History, House, Library, Search, Settings, Sparkles, Trophy, Upload, type LucideIcon } from "lucide-react";
import { releasesBadge } from "../releases/badge";
import type { ReactNode } from "react";
import { MOD_KEY } from "../ui/tips";

export interface NavItem {
	to: string;
	label: string;
	icon: LucideIcon;
	end?: boolean;
	group: "Stats" | "Music" | "App";
	/** Its keyboard shortcut (handled in useShortcuts.ts), as tooltip key chips (`data-tip-keys`). */
	keys?: string;
	/**
	 * Something new to see there (New releases' unseen count), drawn inside the link, after its
	 * label: a component, so it can follow a store. Its words must belong in the link's name
	 * ("New releases, 3 new"), so they go in text, not in an `aria-label`. `compact` is true where
	 * the link shows only its icon (a dot there).
	 */
	badge?: (props: { compact: boolean }) => ReactNode;
	/** Its name as a phone tab, where the first word of the label wouldn't do. */
	tab?: string;
}

export const NAV: NavItem[] = [
	{ to: "/", label: "Overview", icon: House, end: true, group: "Stats", keys: "G O" },
	{ to: "/top", label: "Top charts", icon: Trophy, group: "Stats", keys: "G T" },
	{ to: "/streams", label: "Streams", icon: Activity, group: "Stats" },
	{ to: "/recent", label: "Recently played", icon: History, group: "Stats", keys: "G R", tab: "Recent" },
	{ to: "/insights", label: "Insights", icon: ChartColumn, group: "Stats", keys: "G I" },
	{ to: "/library", label: "Library", icon: Library, group: "Music", keys: "G L" },
	{ to: "/releases", label: "New releases", icon: Sparkles, group: "Music", keys: "G N", tab: "Releases", badge: releasesBadge },
	{ to: "/search", label: "Search", icon: Search, group: "Music", keys: `${MOD_KEY}+K` },
	{ to: "/now-playing", label: "Now playing", icon: Disc3, group: "Music", tab: "Playing" },
	{ to: "/import", label: "Import history", icon: Upload, group: "App" },
	{ to: "/settings", label: "Settings", icon: Settings, group: "App", keys: "G S" },
];

/** Colours of a sidebar link (pages and pins): the current page stands out. */
export const sideLinkTone = (active: boolean): string => (active ? "bg-surface-2 text-fg" : "text-muted hover:bg-surface-2/60 hover:text-fg");

/** The phone tab bar's destinations by default, beside "More", which holds everything else. */
export const MOBILE_TABS = ["/", "/top", "/search", "/library"];

/**
 * The links in the order chosen in Settings › Layout, those hidden left out (`layout.nav`, read as
 * stored): never Settings, where hidden pages are shown again, whatever storage says.
 */
export function arrangeNav(order: readonly string[], hidden: readonly string[]): NavItem[] {
	const at = (item: NavItem) => (order.includes(item.to) ? order.indexOf(item.to) : NAV.indexOf(item));
	return NAV.filter((n) => n.to === "/settings" || !hidden.includes(n.to)).sort((a, b) => at(a) - at(b));
}
