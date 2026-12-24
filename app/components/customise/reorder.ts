/**
 * The working half of `useReorder`, fetched when a pointer first comes over a list that can be
 * reordered, on the first press or Alt + arrow there, or with the idle preload: following a press
 * until it becomes a drag, moving the item live as the pointer passes the middle of a neighbour,
 * scrolling near the edge, Esc, and the moves from a menu or the keyboard with what they announce
 * and where focus goes. Most sessions never reorder anything, so none of it loads at start-up.
 */
import { announce } from "../../lib/notify";
import { TIP_FOLLOW } from "../ui/tips";
import type { Press, Reorder } from "./useReorder";

/** How far the pointer must move before a press becomes a drag (a click otherwise). */
const THRESHOLD_PX = 6;
/** Closer than this to the top or bottom of the box that scrolls, a drag scrolls it. */
const EDGE_PX = 40;
/** How far back the pointer must come before a drag undoes the move it just made. */
const BACK_PX = 12;

let dragging = 0;
/** Whether an item is being dragged right now: Esc then cancels the drag, and nothing else. */
export const reorderActive = (): boolean => dragging > 0;

/** `list` with the item at `from` taken out and put back at `to`. */
export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
	const out = [...list];
	if (from < 0 || from >= out.length) return out;
	const [item] = out.splice(from, 1);
	out.splice(Math.max(0, Math.min(out.length, to)), 0, item);
	return out;
}

const items = (list: HTMLElement | null) => Array.from(list?.children ?? []) as HTMLElement[];
/** An item by its key, matched by value: a key from storage could hold quotes that break a selector. */
const itemFor = (list: HTMLElement | null, key: string) => items(list).find((el) => el.dataset.reorderKey === key);

/** The box that scrolls the list: a drag near its edge scrolls it. */
function scroller(el: Element | null): HTMLElement | null {
	for (let node = el?.parentElement; node; node = node.parentElement)
		if (/auto|scroll/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight) return node;
	return null;
}

/**
 * Where the dragged item belongs: after every other item that comes before the pointer. In a
 * column, an item comes before it when its middle is above it. In a grid (rows of one or two),
 * when its row is above the pointer's, or it's in the pointer's row and its middle is to the left;
 * a row of one item counts as in a column.
 */
export function targetIndex(
	rects: Pick<DOMRect, "top" | "bottom" | "left" | "width" | "height">[],
	from: number,
	x: number,
	y: number,
	grid: boolean,
): number {
	let to = 0;
	rects.forEach((r, i) => {
		if (i === from) return;
		const shared = grid && rects.some((o, j) => j !== i && j !== from && o.top < r.bottom && o.bottom > r.top);
		if (shared ? y > r.bottom || (y >= r.top && x > r.left + r.width / 2) : y > r.top + r.height / 2) to++;
	});
	return to;
}

/** Put the item at `index` and note it at once, so a second move before the page draws the first starts from there. */
function place(r: Reorder, key: string, from: number, index: number) {
	const now = r.latest.current;
	now.move(key, index);
	r.latest.current = { ...now, keys: moveItem(now.keys, from, index) };
}

/**
 * Move an item to `to` (a position, or one place up or down), say where it went, and give focus
 * back to `focused` if it was in the item (moving an element in the page can drop focus), or else
 * to the item's menu button.
 */
export function moveTo(r: Reorder, key: string, to: number | "up" | "down", focused: Element | null): void {
	const { keys, nameOf } = r.latest.current;
	const from = keys.indexOf(key);
	const index = to === "up" ? from - 1 : to === "down" ? from + 1 : to;
	if (from < 0 || index < 0 || index >= keys.length || index === from) return;
	const keep = itemFor(r.listRef.current, key)?.contains(focused) ? (focused as HTMLElement) : null;
	place(r, key, from, index);
	announce(`Moved ${nameOf(key)} to position ${index + 1} of ${keys.length}`);
	requestAnimationFrame(() => {
		const control = keep?.isConnected
			? keep
			: itemFor(r.listRef.current, key)?.querySelector<HTMLElement>('[aria-haspopup="menu"]');
		if (!control) return;
		control.focus({ preventScroll: true });
		// A control that kept focus as its item moved isn't scrolled to (it was focused already), so
		// one moved down past the window's edge would be out of sight. "nearest" goes by the list's
		// scroll padding, which keeps it clear of the sticky customise bar (WCAG 2.4.11). Its tooltip
		// moves with it.
		control.scrollIntoView({ block: "nearest" });
		window.dispatchEvent(new Event(TIP_FOLLOW));
	});
}

/**
 * Follow a press on an item (mouse or pen) until it's let go: a drag once it has moved 6 px. A
 * press let go before this code arrived (no button held any more) was a click. Presses on a button
 * or field, outside the item's handle, or on an item inside another (a playlist in a pinned
 * folder) are left alone.
 */
export function press(r: Reorder, { target, x, y }: Press): void {
	const { handle, axis } = r.latest.current;
	const item = target.closest<HTMLElement>("li, [data-reorder-key]");
	const key = item?.parentElement === r.listRef.current ? item.dataset.reorderKey : undefined;
	if (
		!key ||
		!item?.dataset.reorderDrag ||
		target.closest("button, input, select") ||
		(handle && !target.closest(handle))
	)
		return;
	const startIndex = r.latest.current.keys.indexOf(key);
	const done = new AbortController();
	let point = { x, y };
	let active = false;
	let box: HTMLElement | null = null;
	let frame = 0;
	/** Which way the item last went (1: later, -1: earlier), and the furthest the pointer has been that way since. */
	let way = 0;
	let far = { x, y };

	const follow = () => {
		const els = items(r.listRef.current);
		const from = els.findIndex((el) => el.dataset.reorderKey === key);
		const to = targetIndex(
			els.map((el) => el.getBoundingClientRect()),
			from,
			point.x,
			point.y,
			axis === "grid",
		);
		// Half-width items pair up anew with every move, and in some spots the new rows put the pointer
		// where the item had just left: it would jump to and fro as long as the pointer stayed there. So
		// it only goes back once the pointer does (in the page: scrolling counts).
		const at = { x: point.x, y: point.y + (box?.scrollTop ?? 0) };
		const furthest = way < 0 ? Math.min : Math.max;
		far = { x: furthest(far.x, at.x), y: furthest(far.y, at.y) };
		if (from < 0 || to === from) return;
		const next = Math.sign(to - from);
		if (next === -way && Math.abs(far.x - at.x) < BACK_PX && Math.abs(far.y - at.y) < BACK_PX) return;
		way = next;
		far = at;
		place(r, key, from, to);
	};
	// Held near the top or bottom of the box that scrolls, the list scrolls, and the item follows.
	const edgeScroll = () => {
		frame = 0;
		const rect = box?.getBoundingClientRect();
		const by =
			!active || !box || !rect ? 0 : point.y < rect.top + EDGE_PX ? -12 : point.y > rect.bottom - EDGE_PX ? 12 : 0;
		if (!by || !box) return;
		box.scrollTop += by;
		follow();
		frame = requestAnimationFrame(edgeScroll);
	};
	const stop = () => {
		done.abort();
		cancelAnimationFrame(frame);
		if (active) dragging--;
		active = false;
		if (box) box.style.overflowAnchor = "";
		document.body.style.cursor = "";
		r.setDragging(null);
	};
	const finish = (cancelled: boolean) => {
		const was = active;
		stop();
		if (!was) return;
		const { keys, nameOf } = r.latest.current;
		if (cancelled) {
			// Back where it started, as if it had never moved.
			const at = keys.indexOf(key);
			if (startIndex >= 0 && at >= 0 && at !== startIndex) place(r, key, at, startIndex);
			announce(`Move cancelled. ${nameOf(key)} is back at position ${startIndex + 1}`);
			return;
		}
		// The press that ends a drag also clicks what's under it; that click must not open a link.
		r.swallowClick.current = true;
		window.setTimeout(() => (r.swallowClick.current = false), 0);
		const at = keys.indexOf(key);
		if (at >= 0) announce(`Moved ${nameOf(key)} to position ${at + 1} of ${keys.length}`);
	};

	const options = { signal: done.signal };
	window.addEventListener(
		"pointermove",
		(e) => {
			point = { x: e.clientX, y: e.clientY };
			if (!(e.buttons & 1)) return finish(true);
			if (!active) {
				if (Math.hypot(e.clientX - x, e.clientY - y) < THRESHOLD_PX) return;
				active = true;
				dragging++;
				box = scroller(r.listRef.current);
				// Chromium's scroll anchoring keeps what's on screen still as items change places above it. In
				// a drag it would scroll the page back by the height of each neighbour passed: the item would
				// never come nearer the pointer, so one nudge up sent it past every widget to the page's top.
				if (box) box.style.overflowAnchor = "none";
				r.setDragging(key);
				document.body.style.cursor = "grabbing";
			}
			follow();
			if (!frame) frame = requestAnimationFrame(edgeScroll);
		},
		options,
	);
	window.addEventListener("pointerup", () => finish(false), options);
	window.addEventListener("pointercancel", () => finish(true), options);
	// Capture phase, the key's default prevented: Esc that cancels a drag mustn't also leave full
	// screen or customise mode (both check defaultPrevented).
	window.addEventListener(
		"keydown",
		(e) => {
			if (e.key !== "Escape" || !active) return;
			e.preventDefault();
			e.stopPropagation();
			finish(true);
		},
		{ ...options, capture: true },
	);
}
