/** The page Statsify opens on, apart from `layout.ts` so that it loads with what reads it. */
import { useMemo } from "react";
import type { NavigateFunction } from "react-router";
import { toast } from "../lib/notify";
import { asRecord } from "../lib/validate";
import {
	isItemId,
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
/** The Overview. */
export const HOME: StartPage = { kind: "page", path: "/" };
const ITEM_KINDS: readonly StartItemKind[] = ["playlist", "album", "artist", "folder"];
const text = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;

/** The start page as stored, or the Overview if it isn't well formed. */
export function sanitizeStart(raw: unknown): StartPage {
	const r = asRecord(raw) ?? {};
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

/** The start page `name` was deleted, on Spotify or here: open on the Overview from now on, and say so. */
export function startGone(name: string, navigate: NavigateFunction): void {
	setStart(HOME);
	toast(`${name} isn't available any more`, {
		description: "Statsify will open on Overview",
		action: { label: "Choose another", run: () => void navigate("/settings#layout") },
	});
}
