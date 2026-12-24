/**
 * Customise mode: which page is being laid out, and its layout when the mode began (for Cancel).
 * Everything else of it (the bar, the edit frames, the editors) is one chunk of code,
 * `loadCustomise`, fetched when a Customise button is hovered or focused: none of it loads at
 * start-up.
 */
import { create } from "zustand";
import { couldNotOpen } from "../../lib/onDemand";
import { once } from "../../routes";
import { loadReorder } from "./useReorder";
import type { LayoutState, SectionsPage } from "../../settings/layout";

export type CustomisePage = "overview" | SectionsPage;

/** The part of the layout customise mode changes on a page: the Overview's widgets, or the pages' sections. */
export type LayoutPart = Pick<LayoutState, "overview"> | Pick<LayoutState, "sections">;

interface CustomiseState {
	/** The page being customised, or null. */
	page: CustomisePage | null;
	/** Where it began: going anywhere else ends it. */
	path: string;
	/** The page's layout when it began, for Cancel. */
	before: LayoutPart | null;
}

export const useCustomise = create<CustomiseState>()(() => ({ page: null, path: "", before: null }));

/** Whether this page is being customised. */
export const useCustomising = (page: CustomisePage): boolean => useCustomise((s) => s.page === page);

/** Customise mode's code: one chunk, shared by the bar and the editors. */
export const loadCustomise = once(() => import("./editor"));

/**
 * Lay out `page` (at `path`) once customise mode's code is here (usually it is: a Customise button
 * fetches it on hover or focus); changes are saved as they're made. Someone who has gone to another
 * page by then isn't customising any more, and finds the page as it was when they come back.
 */
export function startCustomise(page: CustomisePage, path: string): void {
	const from = window.location.pathname;
	// The moves' code too: an Alt + ↑ / ↓ pressed before it arrived, then Esc, would go unmade.
	void loadReorder().catch(() => undefined);
	loadCustomise().then(
		(m) => {
			// Still on the page it was asked for, or where it was asked from (Settings, whose link is
			// opening the Overview).
			const now = window.location.pathname;
			if (now === path || now === from) m.begin(page, path);
		},
		() => couldNotOpen("customise mode", () => startCustomise(page, path)),
	);
}

/** Leave customise mode, keeping the changes (Cancel, which puts them back, is the bar's). */
export const endCustomise = (): void => useCustomise.setState({ page: null, before: null });
