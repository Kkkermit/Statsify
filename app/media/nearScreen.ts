import { useCallback, useState, type RefCallback } from "react";

/** About a screen's third of rows above and below, so what they need is here as they come into view. */
const MARGIN = "300px 0px";

const reports = new WeakMap<Element, (near: boolean) => void>();
let observer: IntersectionObserver | undefined;

function watch(el: Element, report: (near: boolean) => void): () => void {
	observer ??= new IntersectionObserver(
		(entries) => {
			for (const e of entries) reports.get(e.target)?.(e.isIntersecting);
		},
		// The page scrolls inside <main>, which `rootMargin` doesn't reach. Without `scrollMargin` (an older
		// WebView) a row counts as near once it's in view.
		{ rootMargin: MARGIN, scrollMargin: MARGIN } as IntersectionObserverInit,
	);
	reports.set(el, report);
	observer.observe(el);
	return () => {
		observer?.unobserve(el);
		reports.delete(el);
	};
}

/** Whether the element given `ref` is on screen or close to it, followed only while `needed`. */
export function useNearScreen(needed: boolean): { ref: RefCallback<Element> | undefined; near: boolean } {
	const [near, setNear] = useState(false);
	const follow = useCallback((el: Element | null) => (el ? watch(el, setNear) : undefined), []);
	return { ref: needed ? follow : undefined, near };
}
