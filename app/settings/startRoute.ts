/** The part of the start page that start-up holds: whether one is set. The rest (startPage.ts) loads when one is. */
import { createElement, lazy, Suspense, type ReactNode } from "react";
import { useLocation } from "react-router";
import { once } from "../routes";
import { record, useLayout } from "./layout";

/** As stored: startPage.ts checks it. */
export function hasStart(): boolean {
	const start = record(useLayout.getState().start);
	return Boolean(start) && !(start?.kind === "page" && start.path === "/");
}

export const loadStartPage = once(() => import("./startPage"));
const StartRedirect = lazy(loadStartPage);

/**
 * Whether a start page was set when the page load's first address was shown. One chosen later
 * waits for the next load: Back to that address still means the Overview.
 */
let opens: boolean | undefined;

/**
 * The Overview (`home`), or on the first address of a page load, the start page: after signing in
 * on the desktop too, whose landing page was at "/". The logo and the Overview link come later.
 */
export function StartRoute({ home }: { home: ReactNode }) {
	const { key, search, hash } = useLocation();
	if (key !== "default" || search || hash) return home;
	opens ??= hasStart();
	return opens ? createElement(Suspense, { fallback: null }, createElement(StartRedirect, { home })) : home;
}
