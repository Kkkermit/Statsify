/** The part of the start page that start-up holds: whether one is set. */
import { createElement, lazy, Suspense, type ReactNode } from "react";
import { useLocation } from "react-router";
import { asRecord } from "../lib/validate";
import { once } from "../routes";
import { useLayout } from "./layout";

export function hasStart(): boolean {
	const start = asRecord(useLayout.getState().start);
	return Boolean(start) && !(start?.kind === "page" && start.path === "/");
}

export const loadStartPage = once(() => import("./startPage"));
const StartRedirect = lazy(loadStartPage);

/** Decided at the page load's first address: a page chosen later waits for the next load. */
let opens: boolean | undefined;

/**
 * The Overview (`home`) or, on the first address of a page load, the start page. The logo and the
 * Overview link come later, so they always open the Overview.
 */
export function StartRoute({ home }: { home: ReactNode }) {
	const { key, search, hash } = useLocation();
	if (key !== "default" || search || hash) return home;
	opens ??= hasStart();
	return opens ? createElement(Suspense, { fallback: null }, createElement(StartRedirect, { home })) : home;
}
