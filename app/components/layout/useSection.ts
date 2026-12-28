import { useLayoutEffect } from "react";
import { useLocation } from "react-router";
import { NAV } from "./nav";

const LIBRARY = "/library";
/** Pages the sidebar has no link of their own for, by the one they belong to. */
const PARENTS: Record<string, string> = { playlist: LIBRARY, lyrics: "/now-playing", updates: "/settings" };
/** The section each album and artist page was opened in, by its history entry, so Back finds it again. */
const openedIn = new Map<string, string>();
let latest = LIBRARY;

/**
 * The sidebar's page the one on screen is part of (its link and tab stay marked): the page itself,
 * the Library for a playlist, and for an album or artist the section it was opened from, or the
 * Library when the app opened there. None for an address outside all of them.
 */
export function useSection(): { to: string | undefined; current: (to: string) => "page" | "true" | undefined } {
	const { pathname, key } = useLocation();
	const own = NAV.find((n) => pathname === n.to || pathname.startsWith(`${n.to}/`))?.to;
	const first = pathname.split("/")[1];
	const music = first === "album" || first === "artist";
	const to = own ?? PARENTS[first] ?? (music ? (openedIn.get(key) ?? latest) : undefined);
	useLayoutEffect(() => {
		if (!to) return;
		latest = to;
		if (music) openedIn.set(key, to);
	}, [to, key, music]);
	return { to, current: (link) => (link !== to ? undefined : link === own ? "page" : "true") };
}
