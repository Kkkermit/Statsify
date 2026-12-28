/** The working half of `useReorder`, fetched when needed: most sessions never reorder anything. */
import { announce } from "../../lib/notify";
import { TIP_FOLLOW } from "../ui/tips";
import type { Press, Reorder } from "./useReorder";

/** A press that moves less than this is a click. */
const THRESHOLD_PX = 6;
/** Closer than this to an edge of the box that scrolls, a drag scrolls it. */
const EDGE_PX = 40;
/** How far the pointer must come back before a drag undoes its last move. */
const BACK_PX = 12;

let dragging = 0;
/** While true, Esc cancels the drag and nothing else. */
export const reorderActive = (): boolean => dragging > 0;

export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
	const out = [...list];
	if (from < 0 || from >= out.length) return out;
	const [item] = out.splice(from, 1);
	out.splice(Math.max(0, Math.min(out.length, to)), 0, item);
	return out;
}

const items = (list: HTMLElement | null) => Array.from(list?.children ?? []) as HTMLElement[];
/** Matched by value: a key from storage could hold quotes that break a selector. */
const itemFor = (list: HTMLElement | null, key: string) => items(list).find((el) => el.dataset.reorderKey === key);

/** The nearest box around the list that scrolls. */
function scroller(el: Element | null): HTMLElement | null {
	for (let node = el?.parentElement; node; node = node.parentElement)
		if (/auto|scroll/.test(getComputedStyle(node).overflowY) && node.scrollHeight > node.clientHeight) return node;
	return null;
}

/**
 * After every other item that comes before the pointer: one whose middle is above it, or, for two items sharing
 * a row in a grid, one in a row above or to the left in the same row.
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

/** Notes the move at once, so that a second one before the page draws the first starts from there. */
function place(r: Reorder, key: string, from: number, index: number) {
	const now = r.latest.current;
	now.move(key, index);
	r.latest.current = { ...now, keys: moveItem(now.keys, from, index) };
}

/** `focused` keeps focus if it was in the item (moving an element can drop it); otherwise the item's menu button takes it. */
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
		// Focusing what already has focus doesn't scroll to it. "nearest" goes by the list's scroll padding,
		// which keeps it clear of the sticky customise bar (WCAG 2.4.11).
		control.scrollIntoView({ block: "nearest" });
		window.dispatchEvent(new Event(TIP_FOLLOW));
	});
}

/**
 * Follows a press until it's let go: a drag once it has moved THRESHOLD_PX. Presses on a button or field,
 * outside the handle, or on an item inside another (a playlist in a pinned folder) are left alone.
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
	/** Which way the item last went (1: later, -1: earlier), and the furthest the pointer has been that way. */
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
		// Half-width items pair up anew with every move, which can put the pointer where the item had just been,
		// and it would jump to and fro. It only goes back once the pointer does (scrolling counts).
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
	// Keeps scrolling while the pointer rests near an edge.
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
			// Back where it started.
			const at = keys.indexOf(key);
			if (startIndex >= 0 && at >= 0 && at !== startIndex) place(r, key, at, startIndex);
			announce(`Move cancelled. ${nameOf(key)} is back at position ${startIndex + 1}`);
			return;
		}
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
			// Let go before this code arrived, or outside the window.
			if (!(e.buttons & 1)) return finish(true);
			if (!active) {
				if (Math.hypot(e.clientX - x, e.clientY - y) < THRESHOLD_PX) return;
				active = true;
				dragging++;
				box = scroller(r.listRef.current);
				// Chromium's scroll anchoring would scroll back by the height of each neighbour passed, and the
				// item would never come nearer the pointer.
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
	// In the capture phase with the default prevented: this Esc mustn't also leave full screen or customise mode.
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
