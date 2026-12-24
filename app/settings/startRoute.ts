/**
 * The Overview's route, which opens the start page instead on the first address of a page load
 * (the Overview's own, with nothing after it). Start-up code, so it's only the check whether a
 * start page is set at all: the rest (startPage.ts) loads when one is, which main.tsx starts at once.
 */
import { createElement, lazy, Suspense, type ReactNode } from "react";
import { useLocation } from "react-router";
import { once } from "../routes";
import { record, useLayout } from "./layout";

/** Whether the layout names a start page other than the Overview (as stored: startPage.ts checks it). */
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
 * The Overview (`home`), or on the first address of a page load, the start page. That address is
 * still the first after signing in on the desktop (the landing page was at "/"), so the start page
 * opens then too; the logo and the Overview link come later, and open the Overview.
 */
export function StartRoute({ home }: { home: ReactNode }) {
	const { key, search, hash } = useLocation();
	if (key !== "default" || search || hash) return home;
	opens ??= hasStart();
	return opens ? createElement(Suspense, { fallback: null }, createElement(StartRedirect, { home })) : home;
}
