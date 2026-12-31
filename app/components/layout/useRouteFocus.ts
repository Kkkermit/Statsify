import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { useLocation, useNavigationType } from "react-router";
import { isTypingTarget, useArrival } from "../../lib/hooks";
import { announce } from "../../lib/notify";

/** How long Back and Forward wait for a page still loading to be as long as where it was left. */
const RESTORE_MS = 5_000;
/** Once the reader scrolls or presses something, a late page leaves them where they are. */
const INPUT_EVENTS = ["wheel", "touchstart", "pointerdown", "keydown"];

/** Time for a page to render before focus moves to it. */
const SETTLE_MS = 120;

/** Not a slider, checkbox or button that happens to be an input. */
function isTextField(el: Element | null): boolean {
	if (el instanceof HTMLTextAreaElement || (el instanceof HTMLElement && el.isContentEditable)) return true;
	return el instanceof HTMLInputElement && ["text", "search", "email", "url", "tel", "number", "password"].includes(el.type);
}

/**
 * A link opens a page at its top; Back and Forward return to where it was left. Browsers do that only for pages
 * that scroll the window, and here `<main>` scrolls.
 */
function useScrollPlaces(scrollRef: RefObject<HTMLElement | null>): void {
	const { key, pathname } = useLocation();
	const type = useNavigationType();
	/** By history entry. */
	const places = useRef(new Map<string, number>());
	/** `restoring` while it is on its way back to `top`. */
	const shown = useRef({ key, pathname, top: 0, restoring: false });
	const stopRestoring = useRef(() => {});
	useEffect(() => {
		const scroller = scrollRef.current;
		// Noted as it scrolls: by the time a shorter page is in, the position has been cut short.
		const note = () => {
			if (scroller && !shown.current.restoring) shown.current.top = scroller.scrollTop;
		};
		scroller?.addEventListener("scroll", note, { passive: true });
		return () => {
			scroller?.removeEventListener("scroll", note);
			stopRestoring.current();
		};
	}, [scrollRef]);
	useLayoutEffect(() => {
		const scroller = scrollRef.current;
		const left = shown.current;
		if (!scroller || left.key === key) return;
		places.current.set(left.key, left.top);
		// A page's own changes to its address (a tab, a search as it is typed) leave it where it is.
		if (type === "REPLACE" && left.pathname === pathname) {
			left.key = key;
			return;
		}
		stopRestoring.current();
		const place = (type === "POP" && places.current.get(key)) || 0;
		const page = { key, pathname, top: place, restoring: place > 0 };
		shown.current = page;
		scroller.scrollTo({ top: 0 });
		if (!place) return;
		const until = Date.now() + RESTORE_MS;
		let frame = 0;
		const stop = () => {
			page.restoring = false;
			cancelAnimationFrame(frame);
			for (const event of INPUT_EVENTS) window.removeEventListener(event, stop);
		};
		const restore = () => {
			if (scroller.scrollHeight - scroller.clientHeight >= place) {
				scroller.scrollTo({ top: place });
				stop();
			} else if (Date.now() < until) frame = requestAnimationFrame(restore);
			else stop();
		};
		stopRestoring.current = stop;
		for (const event of INPUT_EVENTS) window.addEventListener(event, stop, { passive: true });
		restore();
	}, [key, pathname, type, scrollRef]);
}

/**
 * On navigation: scrolls the page into place, and moves focus to its heading, which screen readers read out, also
 * when a link leads to the page it's on. Focus in a text field stays there (Search focuses its own, and the
 * top bar's can be focused while a slow page arrives), and the page is announced instead.
 */
export function useRouteFocus(scrollRef: RefObject<HTMLElement | null>): void {
	const { pathname } = useLocation();
	const arrival = useArrival();
	const first = useRef(true);
	useScrollPlaces(scrollRef);
	// A layout effect: as this page shows, the one before may no longer take the focus.
	useLayoutEffect(() => {
		if (first.current) {
			first.current = false;
			return;
		}
		const id = window.setTimeout(() => {
			const active = document.activeElement;
			// An open menu hears Esc and the arrow keys only with focus in it.
			const inMenu = Boolean(active?.closest('[role="menu"]'));
			const typing = (isTypingTarget(active) && Boolean(scrollRef.current?.contains(active))) || isTextField(active);
			// The customise bar's heading before the page's: it takes focus as it appears.
			const heading = typing || inMenu
				? null
				: (document.querySelector<HTMLElement>("[data-customise-bar] h2") ??
					document.querySelector<HTMLElement>("[data-folder-heading]") ??
					document.querySelector<HTMLElement>("[data-page-heading]"));
			heading?.focus({ preventScroll: true });
			// Announcing the page as well as focusing its heading would say it twice.
			if (document.activeElement !== heading) announce(document.title.replace(" · Statsify", ""));
		}, SETTLE_MS);
		return () => window.clearTimeout(id);
	}, [pathname, arrival, scrollRef]);
}
