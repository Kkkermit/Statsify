/**
 * Customise mode, as start-up holds it: whether a page is being laid out. The rest (the bar, the
 * frames, the editors) is one chunk, fetched as a Customise button is hovered or focused.
 */
import { create } from "zustand";
import { couldNotOpen } from "../../lib/onDemand";
import { once } from "../../routes";
import { loadReorder } from "./useReorder";
import type { SectionsPage } from "../../settings/layout";

export type CustomisePage = "overview" | SectionsPage;

interface CustomiseState {
	page: CustomisePage | null;
	/** Where it began: going anywhere else ends it. */
	path: string;
	/** Puts the page's layout back as it was when it began, for Cancel. */
	putBack: (() => void) | null;
}

export const useCustomise = create<CustomiseState>()(() => ({ page: null, path: "", putBack: null }));

export const useCustomising = (page: CustomisePage): boolean => useCustomise((s) => s.page === page);

export const loadCustomise = once(() => import("./editor"));

/**
 * Lay out `page` (at `path`) once customise mode's code is here. Someone who has gone to another
 * page by then finds it as it was when they come back.
 */
export function startCustomise(page: CustomisePage, path: string): void {
	const from = window.location.pathname;
	// The moves' code too: an Alt + ↑ / ↓ pressed before it arrived, then Esc, would go unmade.
	void loadReorder().catch(() => undefined);
	loadCustomise().then(
		(m) => {
			// Or still where it was asked from: Settings, whose link is opening the Overview.
			const now = window.location.pathname;
			if (now === path || now === from) m.begin(page, path);
		},
		() => couldNotOpen("customise mode", () => startCustomise(page, path)),
	);
}

/** Leave customise mode, keeping the changes (Cancel, which puts them back, is the bar's). */
export const endCustomise = (): void => useCustomise.setState({ page: null, putBack: null });
