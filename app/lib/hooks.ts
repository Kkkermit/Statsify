import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { useLocation, useNavigationType } from "react-router";

/**
 * Re-render every `ms` while `active` and the page is visible: hidden or in the tray, nobody sees
 * the clock move, and it catches up on coming back.
 */
export function useNow(ms: number, active = true): number {
	const [now, setNow] = useState(() => Date.now());
	const running = usePageVisible() && active;
	useEffect(() => {
		if (!running) return;
		const tick = () => setNow(Date.now());
		const first = window.setTimeout(tick, 0);
		const id = window.setInterval(tick, ms);
		return () => {
			window.clearTimeout(first);
			window.clearInterval(id);
		};
	}, [ms, running]);
	return now;
}

/**
 * The time, moving on only when the date changes (checked each minute): for figures too heavy to
 * work out every minute whose windows ("last 30 days") follow the date, on a page that can stay
 * open for days in the tray.
 */
export function useDailyNow(): number {
	const clock = useNow(60_000);
	const [now, setNow] = useState(clock);
	if (new Date(clock).toDateString() !== new Date(now).toDateString()) setNow(clock);
	return now;
}

/**
 * Closes a dialog once the app has moved to another address, by a link in it or Back (on a phone the
 * page would change unseen behind it). Not on the link's click: that would take the link away before
 * the router handled it, and the browser would load the whole app again.
 */
export function useClosesOnMove(open: boolean, close: () => void): void {
	const { key } = useLocation();
	// Every move has a new key, even one to the same page.
	const openedAt = useRef(key);
	const closes = useEffectEvent(close);
	useEffect(() => {
		if (open && openedAt.current !== key) closes();
		openedAt.current = key;
	}, [open, key]);
}

/**
 * The history entry a page was opened at, by a link or Back and Forward, even one to the page it's
 * on. The page's own changes to its address (a tab, a search as it's typed) replace it and count for none.
 */
export function useArrival(): string {
	const { key } = useLocation();
	const own = useNavigationType() === "REPLACE";
	const [arrival, setArrival] = useState(key);
	if (!own && arrival !== key) setArrival(key);
	return arrival;
}

export function useDebounced<T>(value: T, ms = 250): T {
	const [debounced, setDebounced] = useState(value);
	useEffect(() => {
		const id = window.setTimeout(() => setDebounced(value), ms);
		return () => window.clearTimeout(id);
	}, [value, ms]);
	return debounced;
}

const SCROLL_KEYS = ["PageDown", "PageUp", "ArrowDown", "ArrowUp", "Home", "End", " "];

/**
 * Give the keys that scroll to the page while nothing has focus: when the app has just opened, or
 * what had focus is gone. They scroll what has focus, or else the window, which never scrolls here.
 */
export function useScrollKeys(): void {
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (!SCROLL_KEYS.includes(e.key) || e.defaultPrevented || (document.activeElement ?? document.body) !== document.body) return;
			// Not to the page behind the phone's More sheet.
			if (document.querySelector('[aria-modal="true"]')) return;
			document.getElementById("main")?.focus({ preventScroll: true });
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, []);
}

/** Put focus on the heading of a page outside the app shell, reached from another page: screen readers read it out. */
export function useArrivalFocus(heading: RefObject<HTMLElement | null>): void {
	const { key } = useLocation();
	const arrive = useEffectEvent(() => {
		if (key !== "default") heading.current?.focus({ preventScroll: true });
	});
	useEffect(() => arrive(), []);
}

export function useMediaQuery(query: string): boolean {
	return useSyncExternalStore(
		(onChange) => {
			const mql = window.matchMedia(query);
			mql.addEventListener("change", onChange);
			return () => mql.removeEventListener("change", onChange);
		},
		() => window.matchMedia(query).matches,
		() => false,
	);
}

export function usePageVisible(): boolean {
	return useSyncExternalStore(
		(onChange) => {
			document.addEventListener("visibilitychange", onChange);
			return () => document.removeEventListener("visibilitychange", onChange);
		},
		() => document.visibilityState === "visible",
		() => true,
	);
}

export function useDocumentTitle(title: string | undefined): void {
	useEffect(() => {
		if (title) document.title = `${title} · Statsify`;
	}, [title]);
}

/** Runs a callback on an interval, always calling the latest version of it. */
export function useInterval(callback: () => void, ms: number | null): void {
	const saved = useRef(callback);
	useEffect(() => {
		saved.current = callback;
	});
	useEffect(() => {
		if (ms === null) return;
		const id = window.setInterval(() => saved.current(), ms);
		return () => window.clearInterval(id);
	}, [ms]);
}

/**
 * For a box that scrolls with its scrollbar hidden: sets `data-more` (sideways) or `data-more-y`
 * on it to "start", "end" or "both" while content is hidden on that side (styles/index.css fades
 * that edge). Sideways, it also scrolls the checked option (or current link) into view whenever
 * `key` changes, so a choice restored from the address is never off-screen, and brings what takes
 * keyboard focus into view: Chromium leaves a control tabbed to there mostly hidden when a sliver
 * of it shows. Pass anything that changes with the content as `key` to measure again.
 */
export function useScrollMore(ref: RefObject<HTMLElement | null>, key: unknown, axis: "x" | "y" = "x"): void {
	useEffect(() => {
		const box = ref.current;
		if (!box) return;
		const x = axis === "x";
		const update = () => {
			const pos = x ? box.scrollLeft : box.scrollTop;
			const start = pos > 1;
			const end = pos + (x ? box.clientWidth : box.clientHeight) < (x ? box.scrollWidth : box.scrollHeight) - 1;
			const more = start && end ? "both" : start ? "start" : end ? "end" : "";
			const attr = x ? "more" : "moreY";
			if (more) box.dataset[attr] = more;
			else delete box.dataset[attr];
		};
		const reveal = (el: Element | null) => {
			if (!el || box.scrollWidth <= box.clientWidth) return;
			const b = box.getBoundingClientRect();
			const r = el.getBoundingClientRect();
			// Leave room for the faded edge, so the choice isn't half hidden under it.
			if (r.left < b.left) box.scrollLeft -= b.left - r.left + 24;
			else if (r.right > b.right) box.scrollLeft += r.right - b.right + 24;
		};
		// Keyboard focus only: a press shouldn't slide the row out from under the pointer.
		const onFocus = (e: FocusEvent) => {
			if (e.target instanceof Element && e.target.matches(":focus-visible")) reveal(e.target);
		};
		if (x) reveal(box.querySelector('[aria-checked="true"], [aria-current="page"]'));
		update();
		box.addEventListener("scroll", update, { passive: true });
		if (x) box.addEventListener("focusin", onFocus);
		const observer = new ResizeObserver(update);
		observer.observe(box);
		for (const child of Array.from(box.children)) observer.observe(child);
		return () => {
			box.removeEventListener("scroll", update);
			box.removeEventListener("focusin", onFocus);
			observer.disconnect();
		};
	}, [ref, key, axis]);
}

/**
 * True for keyboard events that originate from a text field (so shortcuts stay out of the way).
 * A slider isn't one: a click on the seek bar leaves focus there, and Space after it is Pause.
 */
export function isTypingTarget(target: EventTarget | null): boolean {
	if (!(target instanceof HTMLElement) || (target instanceof HTMLInputElement && target.type === "range")) return false;
	const tag = target.tagName;
	return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}
