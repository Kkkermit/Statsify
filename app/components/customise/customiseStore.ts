/** The part of customise mode that start-up holds; the rest is one chunk (customiseMode.ts). */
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
	/** For Cancel. */
	putBack: (() => void) | null;
}

export const useCustomise = create<CustomiseState>()(() => ({ page: null, path: "", putBack: null }));

export const useCustomising = (page: CustomisePage): boolean => useCustomise((s) => s.page === page);

/** Fetched as a Customise button is hovered or focused. */
export const loadCustomise = once(() => import("./customiseMode"));

/** Begins once customise mode's code is here, unless the user has gone to another page by then. */
export function startCustomise(page: CustomisePage, path: string): void {
	const from = window.location.pathname;
	// Fetched too: an Alt + ↑ / ↓ pressed before it arrived, then Esc, would go unmade.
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

/** Keeps the changes. */
export const endCustomise = (): void => useCustomise.setState({ page: null, putBack: null });
