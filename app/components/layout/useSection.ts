import { useLayoutEffect } from "react";
import { useLocation } from "react-router";
import { NAV } from "./nav";

const LIBRARY = "/library";
/** Pages without a link of their own, by the one they belong to. */
const PARENTS = new Map([
	["playlist", LIBRARY],
	["lyrics", "/now-playing"],
	["updates", "/settings"],
]);
/** By history entry, so Back finds an album's or artist's section again. */
const openedIn = new Map<string, string>();
/** The section on screen last. */
let latest = LIBRARY;

/**
 * The page whose link and tab are marked: the one on screen, the Library for a playlist, and for an album or
 * artist the one it was opened from (the Library when the app opened there).
 */
export function useSection(): { to: string | undefined; current: (to: string) => "page" | "true" | undefined } {
	const { pathname, key } = useLocation();
	const own = NAV.find((n) => pathname === n.to || pathname.startsWith(`${n.to}/`))?.to;
	const first = pathname.split("/")[1];
	const music = first === "album" || first === "artist";
	const to = own ?? PARENTS.get(first) ?? (music ? (openedIn.get(key) ?? latest) : undefined);
	useLayoutEffect(() => {
		if (!to) return;
		latest = to;
		if (music) openedIn.set(key, to);
	}, [to, key, music]);
	return { to, current: (link) => (link !== to ? undefined : link === own ? "page" : "true") };
}
