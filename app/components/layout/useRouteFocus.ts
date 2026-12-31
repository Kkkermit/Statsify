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
/** How often Back looks for the control it left by, on a page still loading. */
const LOOK_MS = 100;

const CONTROLS = "a, button, input";

/** A control of the page, by where it leads or its name, and by its place: Back draws the page, and it, anew. */
interface Spot {
	name: string;
	x: number;
	y: number;
}

const nameOf = (el: Element) => el.tagName + (el.getAttribute("href") ?? el.getAttribute("aria-label") ?? el.textContent);

function spotOf(el: Element, scroller: Element): Spot {
	const { left, top } = el.getBoundingClientRect();
	return { name: nameOf(el), x: left, y: top + scroller.scrollTop };
}

/**
 * The control at `spot`. Of several alike (an artist's name in many rows) the nearest, and none more than a screen
 * away: a long list may not have drawn its row yet.
 */
function controlAt(spot: Spot, scroller: Element): HTMLElement | undefined {
	let nearest: HTMLElement | undefined;
	let least = scroller.clientHeight;
	for (const el of scroller.querySelectorAll<HTMLElement>(CONTROLS)) {
		if (nameOf(el) !== spot.name) continue;
		const { x, y } = spotOf(el, scroller);
		const away = Math.hypot(x - spot.x, y - spot.y);
		if (away > least) continue;
		nearest = el;
		least = away;
	}
	return nearest;
}

/** Not a slider, checkbox or button that happens to be an input. */
function isTextField(el: Element | null): boolean {
	if (el instanceof HTMLTextAreaElement || (el instanceof HTMLElement && el.isContentEditable)) return true;
	return el instanceof HTMLInputElement && ["text", "search", "email", "url", "tel", "number", "password"].includes(el.type);
}

interface Place {
	top: number;
	/** What was used last in the page, unless something beside it was used since. */
	used?: Spot;
}

/**
 * A link opens a page at its top; Back and Forward return to where it was left. Browsers do that only for pages
 * that scroll the window, and here `<main>` scrolls. Returns the page on screen.
 */
function useScrollPlaces(scrollRef: RefObject<HTMLElement | null>): RefObject<Place> {
	const { key, pathname } = useLocation();
	const type = useNavigationType();
	/** By history entry. */
	const places = useRef(new Map<string, Place>());
	/** `restoring` while it is on its way back to `top`. */
	const shown = useRef<Place & { key: string; pathname: string; restoring: boolean }>({ key, pathname, top: 0, restoring: false });
	const stopRestoring = useRef(() => {});
	useEffect(() => {
		const scroller = scrollRef.current;
		// Noted as it scrolls: by the time a shorter page is in, the position has been cut short.
		const note = () => {
			if (scroller && !shown.current.restoring) shown.current.top = scroller.scrollTop;
		};
		const noteUsed = ({ target }: Event) => {
			// Menus and dialogs close as the page goes: what opened them counts.
			if (!scroller || !(target instanceof Element) || target.closest("dialog") || !target.closest("[data-shell]")) return;
			const control = target.closest(CONTROLS);
			if (!scroller.contains(target)) shown.current.used = undefined;
			else if (control) shown.current.used = spotOf(control, scroller);
		};
		scroller?.addEventListener("scroll", note, { passive: true });
		window.addEventListener("focusin", noteUsed);
		// WebKit doesn't focus what is pressed.
		window.addEventListener("click", noteUsed, true);
		return () => {
			scroller?.removeEventListener("scroll", note);
			window.removeEventListener("focusin", noteUsed);
			window.removeEventListener("click", noteUsed, true);
			stopRestoring.current();
		};
	}, [scrollRef]);
	useLayoutEffect(() => {
		const scroller = scrollRef.current;
		const left = shown.current;
		if (!scroller || left.key === key) return;
		places.current.set(left.key, { top: left.top, used: left.used });
		// A page's own changes to its address (a tab, a search as it is typed) leave it where it is.
		if (type === "REPLACE" && left.pathname === pathname) {
			left.key = key;
			return;
		}
		stopRestoring.current();
		const { top: place, used } = (type === "POP" && places.current.get(key)) || { top: 0 };
		const page = { key, pathname, top: place, restoring: place > 0, used };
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
	return shown;
}

/**
 * On navigation: scrolls the page into place, and moves focus to its heading, which screen readers read out, also
 * when a link leads to the page it's on. Back and Forward give it to what the page was left by, once that is here
 * again. Focus in a text field stays there (Search focuses its own, and the top bar's can be focused while a slow
 * page arrives). Wherever focus isn't on the heading, the page is announced instead.
 */
export function useRouteFocus(scrollRef: RefObject<HTMLElement | null>): void {
	const { pathname } = useLocation();
	const arrival = useArrival();
	const first = useRef(true);
	const shown = useScrollPlaces(scrollRef);
	// A layout effect: as this page shows, the one before may no longer take the focus.
	useLayoutEffect(() => {
		if (first.current) {
			first.current = false;
			return;
		}
		const scroller = scrollRef.current;
		const leftBy = shown.current.used;
		const returnFocus = () => {
			const control = leftBy && scroller ? controlAt(leftBy, scroller) : undefined;
			control?.focus({ preventScroll: true });
			return Boolean(control);
		};
		let id = window.setTimeout(() => {
			const active = document.activeElement;
			const inPage = Boolean(scroller?.contains(active));
			// An open menu hears Esc and the arrow keys only with focus in it.
			const taken = Boolean(active?.closest('[role="menu"]')) || (!inPage && isTextField(active));
			const returned = !taken && returnFocus();
			// A link within the page has put focus where it leads (lib/landing.ts).
			if (!returned && window.location.hash && active?.hasAttribute("data-found")) return;
			// The customise bar's heading before the page's: it takes focus as it appears.
			const heading = taken || returned || (inPage && isTypingTarget(active))
				? null
				: (document.querySelector<HTMLElement>("[data-customise-bar] h2") ??
					document.querySelector<HTMLElement>("[data-folder-heading]") ??
					document.querySelector<HTMLElement>("[data-page-heading]"));
			heading?.focus({ preventScroll: true });
			// Announcing the page as well as focusing its heading would say it twice.
			if (document.activeElement !== heading) announce(document.title.replace(" · Statsify", ""));
			if (!leftBy || !heading) return;
			const until = Date.now() + RESTORE_MS;
			const look = () => {
				// Focus elsewhere: the reader has moved on. On nothing: the heading was drawn anew.
				if (document.activeElement !== heading && document.activeElement !== document.body) return;
				if (!returnFocus() && Date.now() < until) id = window.setTimeout(look, LOOK_MS);
			};
			look();
		}, SETTLE_MS);
		return () => window.clearTimeout(id);
	}, [pathname, arrival, scrollRef, shown]);
}
