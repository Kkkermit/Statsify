/**
 * Opening Statsify on the start page (`start` in `ss.layout`, start.ts). Only the first address of
 * a page load moves: the Overview's, with nothing after it. The logo, the Overview link and every
 * other address (a deep link, a bookmark) open what they say. Loaded only when a start page is set
 * (`StartRoute`, startRoute.ts), and writes nothing but a folder start page whose folder has gone.
 */
import { createElement, useEffect, type ReactNode } from "react";
import { Navigate, useNavigate } from "react-router";
import { toast } from "../lib/notify";
import { useShelfStore } from "../library/shelf";
import { useAuth } from "../spotify/auth";
import { useLayout } from "./layout";
import { HOME, sanitizeStart, setStart } from "./start";

/** The account an item start page must belong to: the demo, or the signed-in Spotify account once known. */
function startAccount(): string | null {
	const { status, tokens } = useAuth.getState();
	if (status === "demo") return "demo";
	return status === "signed-in" && tokens?.account ? `user:${tokens.account}` : null;
}

/**
 * Where Statsify opens now, and the name of the start page's folder if this account no longer has it.
 * Another account's item (or one whose account isn't known yet) opens the Overview and stays chosen.
 */
function startTarget(): { path: string; gone?: string } {
	const start = sanitizeStart(useLayout.getState().start);
	if (start.kind === "page") return { path: start.path };
	if (start.account !== startAccount()) return { path: "/" };
	if (start.kind !== "folder") return { path: `/${start.kind}/${start.id}` };
	// The account is the demo or `user:<id>`: never a name an object has already.
	const folders = useShelfStore.getState().byAccount[start.account]?.folders ?? [];
	return folders.some((f) => f.id === start.id)
		? { path: `/library?folder=${start.id}` }
		: { path: "/", gone: start.name };
}

/** The address to open for `path`: the start page's for the Overview's own address, otherwise `path`. */
export function resolveStartPath(path = "/"): string {
	return path === "/" ? startTarget().path : path;
}

/** How a page knows it was opened as the start page (`location.state.start`): if its item has gone, it says so. */
export const START_STATE = { start: true } as const;

/** Decided once per page load, on its first address. */
let first: { path: string; gone?: string } | undefined;

/** On the first address of a page load, the start page in place of the Overview (`home`). */
export default function StartRedirect({ home }: { home: ReactNode }) {
	first ??= startTarget();
	const gone = first.gone;
	const navigate = useNavigate();
	useEffect(() => {
		// Once only, and never another start page chosen since.
		if (!gone || sanitizeStart(useLayout.getState().start).kind !== "folder") return;
		setStart(HOME);
		// As `useStartGone` says it for a playlist, an album or an artist.
		toast(`${gone} isn't available any more`, {
			description: "Statsify will open on Overview",
			action: { label: "Choose another", run: () => void navigate("/settings#layout") },
		});
	}, [gone, navigate]);
	return first.path === "/" ? home : createElement(Navigate, { to: first.path, replace: true, state: START_STATE });
}
