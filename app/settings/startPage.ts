import { createElement, useEffect, type ReactNode } from "react";
import { Navigate, useNavigate } from "react-router";
import { useShelfStore } from "../library/shelf";
import { useAuth } from "../spotify/auth";
import { useLayout } from "./layout";
import { sanitizeStart, startGone } from "./start";

function startAccount(): string | null {
	const { status, tokens } = useAuth.getState();
	if (status === "demo") return "demo";
	return status === "signed-in" && tokens?.account ? `user:${tokens.account}` : null;
}

/**
 * Where Statsify opens now, and the name of a folder this account no longer has. Another account's
 * item, or one whose account isn't known yet, opens the Overview and stays chosen.
 */
function startTarget(): { path: string; gone?: string } {
	const start = sanitizeStart(useLayout.getState().start);
	if (start.kind === "page") return { path: start.path };
	if (start.account !== startAccount()) return { path: "/" };
	if (start.kind !== "folder") return { path: `/${start.kind}/${start.id}` };
	// Safe as a key: the account is "demo" or `user:<id>`, never a name every object has.
	const folders = useShelfStore.getState().byAccount[start.account]?.folders ?? [];
	return folders.some((f) => f.id === start.id)
		? { path: `/library?folder=${start.id}` }
		: { path: "/", gone: start.name };
}

/** The address to open for `path`: the start page's in place of the Overview's own. */
export function resolveStartPath(path = "/"): string {
	return path === "/" ? startTarget().path : path;
}

/** The `location.state` of a page opened as the start page, which says so if its item has gone. */
export const START_STATE = { start: true } as const;

/** Decided once per page load, on its first address. */
let first: { path: string; gone?: string } | undefined;

export default function StartRedirect({ home }: { home: ReactNode }) {
	first ??= startTarget();
	const gone = first.gone;
	const navigate = useNavigate();
	useEffect(() => {
		// Another start page may have been chosen since: that one stays.
		if (gone && sanitizeStart(useLayout.getState().start).kind === "folder") startGone(gone, navigate);
	}, [gone, navigate]);
	return first.path === "/" ? home : createElement(Navigate, { to: first.path, replace: true, state: START_STATE });
}
