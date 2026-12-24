import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { useLocation, useNavigationType } from "react-router";
import { isTypingTarget } from "../../lib/hooks";
import { announce } from "../../lib/notify";

/** How long Back and Forward wait for a page still loading to be long enough to scroll to where it was left. */
const RESTORE_MS = 5_000;
/** What a person scrolls or presses with: the page is theirs from then on. */
const INPUT_EVENTS = ["wheel", "touchstart", "pointerdown", "keydown"];

/** Wait for the new page to render (lazy pages, first data) before moving focus. */
const SETTLE_MS = 120;

/** A field the user types into (not a slider, checkbox or button that happens to be an input). */
function isTextField(el: Element | null): boolean {
	if (el instanceof HTMLTextAreaElement || (el instanceof HTMLElement && el.isContentEditable)) return true;
	return el instanceof HTMLInputElement && ["text", "search", "email", "url", "tel", "number", "password"].includes(el.type);
}

/**
 * A page opened from a link starts at its top; Back and Forward return to where that page was left,
 * as browsers do for pages that scroll the window (here `<main>` scrolls, which they don't
 * remember): otherwise a look at one song's artist would lose your place in a long playlist.
 */
function useScrollPlaces(scrollRef: RefObject<HTMLElement | null>): void {
	const { key, pathname } = useLocation();
	const type = useNavigationType();
	/** Where each page of this visit was left, by its history entry. */
	const places = useRef(new Map<string, number>());
	/** The page on screen and where it is; `restoring` while it is on its way back to that place. */
	const shown = useRef({ key, pathname, top: 0, restoring: false });
	const stopRestoring = useRef(() => {});
	useEffect(() => {
		const scroller = scrollRef.current;
		// Noted as it scrolls: once the next page is in, a shorter one has already cut the position short.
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
 * On navigation: scroll to the top, or going back, to where the page was left (`useScrollPlaces`),
 * and move focus to the page heading, which screen readers read out (or, for a page opened in
 * customise mode, its customise bar's heading). A page that puts focus in a text field itself
 * (Search) keeps it there, and so does a text field outside the page (the top bar's search, focused
 * while a slow page arrives); the page is announced instead.
 */
export function useRouteFocus(scrollRef: RefObject<HTMLElement | null>): void {
	const { pathname } = useLocation();
	const first = useRef(true);
	useScrollPlaces(scrollRef);
	useEffect(() => {
		if (first.current) {
			first.current = false;
			return;
		}
		const id = window.setTimeout(() => {
			const active = document.activeElement;
			// An open menu (Account's, a pin's) keeps it too: it hears Esc and the arrow keys only with focus in it.
			const inMenu = Boolean(active?.closest('[role="menu"]'));
			const typing = (isTypingTarget(active) && Boolean(scrollRef.current?.contains(active))) || isTextField(active);
			// A page opened in customise mode (Settings › Layout's "Customise Overview") has its
			// customise bar take focus as it appears; its heading stays the place to be, not the page's.
			const heading = typing || inMenu
				? null
				: (document.querySelector<HTMLElement>("[data-customise-bar] h2") ??
					document.querySelector<HTMLElement>("[data-page-heading]"));
			heading?.focus({ preventScroll: true });
			// Screen readers read the heading as it takes focus; announcing the page as well would
			// say it twice. The announcement is for when focus stays put (a text field, no heading).
			if (document.activeElement !== heading) announce(document.title.replace(" · Statsify", ""));
		}, SETTLE_MS);
		return () => window.clearTimeout(id);
	}, [pathname, scrollRef]);
}
