/**
 * Putting things in another order: by dragging (mouse or pen), from each item's menu, or with
 * Alt + ↑ / ↓. The sidebar's pins, the sidebar editor in Settings and customise mode all use it.
 *
 * Items are the list's children carrying `data-reorder-key`. Dragged, they move live as the pointer
 * passes the middle of a neighbour, and Esc puts the item back where it started. Touch is left to
 * scrolling: on a touch screen the menus do the moving (WCAG 2.5.7 asks for a single-pointer way
 * anyway). Pointer events, not HTML drag and drop, which has no mouse-only mode and no Esc to
 * cancel.
 *
 * This is the part that loads at start-up (the sidebar's pins use it): it notes presses and keys,
 * and hands them to `reorder.ts`, fetched when a pointer first comes over such a list, or with the
 * idle preload, so it's normally here before anything moves.
 */
import {
	useEffect,
	useRef,
	useState,
	type DragEvent,
	type KeyboardEvent,
	type MouseEvent,
	type PointerEvent as ReactPointerEvent,
	type RefObject,
} from "react";
import { once } from "../../routes";
import type * as Working from "./reorder";

/** The working half (`reorder.ts`). */
export const loadReorder = once(() => import("./reorder"));
const prefetch = () => void loadReorder().catch(() => undefined);

export interface ReorderOptions {
	/** The list: its children with `data-reorder-key` are the items. */
	listRef: RefObject<HTMLElement | null>;
	/** The items' keys, in their order now. */
	keys: readonly string[];
	/** Put the item at this position (0 is the first), shifting the others. */
	move: (key: string, index: number) => void;
	/** What the item is called, for the announcement ("Moved Focus Flow to position 2 of 3"). */
	nameOf: (key: string) => string;
	/** "y": one column. "grid": rows of one or two, in reading order (left to right, then down). */
	axis?: "y" | "grid";
	/** Only a press inside this part of an item (its header) starts a drag. */
	handle?: string;
}

/** What `reorder.ts` works with. */
export interface Reorder {
	listRef: RefObject<HTMLElement | null>;
	latest: { current: ReorderOptions };
	setDragging: (key: string | null) => void;
	swallowClick: { current: boolean };
}

/** A press in the list, as it was. */
export interface Press {
	target: Element;
	x: number;
	y: number;
}

export function useReorder(options: ReorderOptions) {
	// Only for the highlight: the drag itself lives outside React, so fast pointer moves that arrive
	// before React re-renders are never missed.
	const [dragging, setDragging] = useState<string | null>(null);
	const latest = useRef(options);
	const swallowClick = useRef(false);
	useEffect(() => {
		latest.current = options;
	});
	const { listRef } = options;
	const run = (work: (m: typeof Working, r: Reorder) => void) =>
		void loadReorder().then(
			(m) => work(m, { listRef, latest, setDragging, swallowClick }),
			() => undefined,
		);

	/** Move an item to a position, or one place "up" or "down" (focus stays with the control that has it). */
	const moveTo = (key: string, to: number | "up" | "down") => {
		const focused = document.activeElement;
		run((m, r) => m.moveTo(r, key, to, focused));
	};

	return {
		/** The key of the item being dragged, for its highlight. */
		dragging,
		moveTo,
		/** Spread on each item. `drag` only where its menu offers the same moves (WCAG 2.5.7). */
		itemProps: (key: string, drag = true) => ({ "data-reorder-key": key, "data-reorder-drag": drag || undefined }),
		/** Spread on the list. */
		listProps: {
			onPointerEnter: prefetch,
			onPointerDown: (e: ReactPointerEvent) => {
				if (e.pointerType === "touch" || e.button !== 0) return;
				const p: Press = { target: e.target as Element, x: e.clientX, y: e.clientY };
				run((m, r) => m.press(r, p));
			},
			onKeyDown: (e: KeyboardEvent) => {
				if (!e.altKey || e.ctrlKey || e.metaKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
				// The item it was pressed in, not one inside another (a playlist in a pinned folder).
				const item = (e.target as Element).closest<HTMLElement>("li, [data-reorder-key]");
				const key = item?.parentElement === e.currentTarget ? item.dataset.reorderKey : undefined;
				if (!key) return;
				e.preventDefault();
				moveTo(key, e.key === "ArrowUp" ? "up" : "down");
			},
			// The press that ends a drag also clicks what's under it; that click must not open a link.
			onClickCapture: (e: MouseEvent) => {
				if (!swallowClick.current) return;
				swallowClick.current = false;
				e.preventDefault();
				e.stopPropagation();
			},
			// Links and pictures are natively draggable; that would cancel ours.
			onDragStart: (e: DragEvent) => e.preventDefault(),
		},
	};
}
