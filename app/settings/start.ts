/**
 * The page Statsify opens on (`start` in `ss.layout`, layout.ts): a page from `START_PATHS`, or a
 * playlist, album, artist or folder of one account. Checked as it's read, here, so this code loads
 * with what reads it rather than with every start-up.
 */
import { record, setLayout, useLayout, type StartItemKind, type StartPage, type StartPath } from "./layout";
import { useMemo } from "react";

export const START_PATHS: readonly StartPath[] = [
	"/",
	"/top/tracks",
	"/streams",
	"/recent",
	"/insights",
	"/library",
	"/search",
	"/now-playing",
	"/releases",
];
/** The Overview: where Statsify opens unless told otherwise. */
export const HOME: StartPage = { kind: "page", path: "/" };
const ITEM_KINDS: readonly StartItemKind[] = ["playlist", "album", "artist", "folder"];
const ITEM_ID = /^[A-Za-z0-9]{1,64}$/;
const text = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;

/** The start page from whatever storage holds: a page from the list, or a well-formed item; otherwise the Overview. */
export function sanitizeStart(raw: unknown): StartPage {
	const r = record(raw) ?? {};
	if (r.kind === "page")
		return START_PATHS.includes(r.path as StartPath) ? { kind: "page", path: r.path as StartPath } : HOME;
	if (
		ITEM_KINDS.includes(r.kind as StartItemKind) &&
		typeof r.id === "string" &&
		ITEM_ID.test(r.id) &&
		text(r.name, 300) &&
		text(r.account, 80)
	)
		return { kind: r.kind as StartItemKind, id: r.id, name: r.name, account: r.account };
	return HOME;
}

/** The page or item Statsify opens on; `sanitizeStart(useLayout.getState().start)` outside React. */
export function useStart(): StartPage {
	const raw = useLayout((s) => s.start);
	return useMemo(() => sanitizeStart(raw), [raw]);
}
export const setStart = (start: StartPage): void => setLayout({ start: sanitizeStart(start) });
