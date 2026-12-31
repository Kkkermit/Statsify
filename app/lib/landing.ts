import { useEffectEvent, useLayoutEffect, useRef } from "react";
import { useLocation } from "react-router";

/** On a page just opened, useRouteFocus puts focus on its heading first. */
const OPENING_MS = 200;

/** The history entries landed on since the app opened: Back returns to where those pages were left instead. */
const landedOn = new Set<string>();

/** What the address leads to on this page (`/insights#records`) comes into view, with focus on its name. */
export function useLanding(nameOf: (id: string) => HTMLElement | null | undefined): void {
	const { hash, key } = useLocation();
	const opening = useRef(true);
	const land = useEffectEvent(() => {
		landedOn.add(key);
		const name = nameOf(hash.slice(1));
		if (!name) return;
		name.tabIndex = -1;
		name.dataset.found = "";
		name.focus({ preventScroll: true });
		name.scrollIntoView({ block: /^H\d$/.test(name.tagName) ? "start" : "center" });
	});
	useLayoutEffect(() => {
		if (!hash || landedOn.has(key)) {
			opening.current = false;
			return;
		}
		// Once the shell has scrolled to the top, as it does for every link, and before that is painted.
		if (!opening.current) return queueMicrotask(land);
		const id = window.setTimeout(() => {
			opening.current = false;
			land();
		}, OPENING_MS);
		return () => window.clearTimeout(id);
	}, [hash, key]);
}
