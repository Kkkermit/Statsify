import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { useLocation, useNavigationType } from "react-router";

/** The time, moving on every `ms` while `active` and the page is visible. */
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
 * The time, moving on only when the date or the time zone changes: for figures too heavy to work out every minute
 * whose periods ("last 30 days") follow the date, on a page that can stay open for days.
 */
export function useDailyNow(): number {
	const clock = useNow(60_000);
	const date = new Date(clock);
	const day = `${date.toDateString()} ${date.getTimezoneOffset()}`;
	const [kept, setKept] = useState({ day, now: clock });
	if (kept.day !== day) setKept({ day, now: clock });
	return kept.now;
}

/**
 * Closes a dialog once the app has moved to another address, by a link in it or Back. Not on the
 * link's click: the link would be gone before the router handled it, and the browser would load
 * the whole app again. A page still on its way as the dialog opened is no such move.
 */
export function useClosesOnMove(open: boolean, close: () => void): void {
	// Every move has a new key, even one to the same page.
	const { key } = useLocation();
	const openedAt = useRef<string | null>(null);
	const closes = useEffectEvent(close);
	useEffect(() => {
		if (!open) openedAt.current = null;
		// The browser's history is ahead of the page on show while the next page's code downloads.
		else if (openedAt.current === null) openedAt.current = (window.history.state as { key?: string } | null)?.key ?? key;
		else if (openedAt.current !== key) closes();
	}, [open, key]);
}

/**
 * Closes a cover over the app that isn't a `<dialog>` at Android's Back, which would otherwise leave the page. Esc
 * comes here too where it's a close request, once the page's own listeners have had it.
 */
export function useClosesOnBack(open: boolean, close: () => void): void {
	const closes = useEffectEvent(close);
	useEffect(() => {
		if (!open || !("CloseWatcher" in window)) return;
		const watcher = new CloseWatcher();
		watcher.onclose = () => closes();
		return () => watcher.destroy();
	}, [open]);
}

/**
 * The history entry a page was opened at, by a link, Back or Forward. The page's own changes to
 * its address (a tab, a search as it's typed) replace the entry and don't count.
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
 * Gives the keys that scroll to the page while nothing has focus. By default they would scroll the
 * window, which never scrolls here: `<main>` does.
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

/** Puts focus on the heading of a page outside the app shell, when reached from another page. */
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

/** Runs a callback on an interval, always its latest version. */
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
 * For a box that scrolls with its scrollbar hidden: sets `data-more` (sideways) or `data-more-y` to
 * the sides that hide content, whose edges styles/index.css fades. It also keeps in view the chosen
 * option or the current page's link, each time `key` or the box's size along `axis` changes, and what
 * takes keyboard focus: Chromium leaves a control mostly hidden when a sliver of it shows. `key` is
 * anything that changes with the content, or with what's chosen.
 */
export function useScrollMore(ref: RefObject<HTMLElement | null>, key: unknown, axis: "x" | "y" = "x"): void {
	useEffect(() => {
		const box = ref.current;
		if (!box) return;
		const x = axis === "x";
		const [from, to, scroll, size] = x
			? (["left", "right", "scrollLeft", "clientWidth"] as const)
			: (["top", "bottom", "scrollTop", "clientHeight"] as const);
		const update = () => {
			const start = box[scroll] > 1;
			const end = box[scroll] + box[size] < (x ? box.scrollWidth : box.scrollHeight) - 1;
			const more = start && end ? "both" : start ? "start" : end ? "end" : "";
			const attr = x ? "more" : "moreY";
			if (more) box.dataset[attr] = more;
			else delete box.dataset[attr];
		};
		const reveal = (el: Element | null) => {
			if (!el) return;
			const b = box.getBoundingClientRect();
			const r = el.getBoundingClientRect();
			// Room for the faded edge.
			if (r[from] < b[from]) box[scroll] -= b[from] - r[from] + 24;
			else if (r[to] > b[to]) box[scroll] += r[to] - b[to] + 24;
		};
		// Keyboard focus only: a press mustn't slide the row out from under the pointer.
		const onFocus = (e: FocusEvent) => {
			if (e.target instanceof Element && e.target.matches(":focus-visible")) reveal(e.target);
		};
		const findChosen = () => box.querySelector('[aria-checked="true"], [aria-current="page"]') ?? box.querySelector("a[aria-current]");
		let chosen = findChosen();
		reveal(chosen);
		update();
		box.addEventListener("scroll", update, { passive: true });
		box.addEventListener("focusin", onFocus);
		let room = box[size];
		const observer = new ResizeObserver(() => {
			const now = findChosen();
			if (box[size] !== room || now !== chosen) reveal(now);
			chosen = now;
			room = box[size];
			update();
		});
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
 * Whether a keyboard event comes from a text field, which shortcuts leave alone. A slider isn't
 * one: a click on the seek bar leaves focus there, and Space after it is Pause.
 */
export function isTypingTarget(target: EventTarget | null): boolean {
	if (!(target instanceof HTMLElement) || (target instanceof HTMLInputElement && target.type === "range")) return false;
	const tag = target.tagName;
	return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}
