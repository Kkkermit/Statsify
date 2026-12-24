/** The page Statsify opens on, checked as it's read: here, so this loads with what reads it and not with every start-up. */
import { useMemo } from "react";
import type { NavigateFunction } from "react-router";
import { toast } from "../lib/notify";
import {
	isItemId,
	record,
	setLayout,
	useLayout,
	type StartItemKind,
	type StartPage,
	type StartPath,
} from "./layout";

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
const text = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;

/** The start page from whatever storage holds: the Overview unless it's well formed. */
export function sanitizeStart(raw: unknown): StartPage {
	const r = record(raw) ?? {};
	if (r.kind === "page")
		return START_PATHS.includes(r.path as StartPath) ? { kind: "page", path: r.path as StartPath } : HOME;
	if (
		ITEM_KINDS.includes(r.kind as StartItemKind) &&
		isItemId(r.id) &&
		text(r.name, 300) &&
		text(r.account, 80)
	)
		return { kind: r.kind as StartItemKind, id: r.id, name: r.name, account: r.account };
	return HOME;
}

export function useStart(): StartPage {
	const raw = useLayout((s) => s.start);
	return useMemo(() => sanitizeStart(raw), [raw]);
}
export const setStart = (start: StartPage): void => setLayout({ start: sanitizeStart(start) });

/** The start page has gone (`name`, deleted on Spotify or here): open on the Overview from now on, and say so. */
export function startGone(name: string, navigate: NavigateFunction): void {
	setStart(HOME);
	toast(`${name} isn't available any more`, {
		description: "Statsify will open on Overview",
		action: { label: "Choose another", run: () => void navigate("/settings#layout") },
	});
}
