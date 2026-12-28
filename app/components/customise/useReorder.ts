/**
 * Reordering by dragging (mouse or pen), from each item's menu, or with Alt + ↑ / ↓. Items are the list's
 * children with `data-reorder-key`. Touch is left to scrolling: the menus do the moving there. HTML drag and
 * drop has no mouse-only mode and no Esc to cancel, hence pointer events.
 *
 * Start-up holds this part, for the sidebar's pins; it hands presses and keys to reorder.ts.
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

export const loadReorder = once(() => import("./reorder"));
const prefetch = () => void loadReorder().catch(() => undefined);

interface ReorderOptions {
	listRef: RefObject<HTMLElement | null>;
	keys: readonly string[];
	/** Puts the item at this position, shifting the others. */
	move: (key: string, index: number) => void;
	nameOf: (key: string) => string;
	/** "grid": rows of one or two, in reading order. */
	axis?: "y" | "grid";
	/** Only a press inside this part of an item starts a drag. */
	handle?: string;
}

export interface Reorder {
	listRef: RefObject<HTMLElement | null>;
	latest: { current: ReorderOptions };
	setDragging: (key: string | null) => void;
	swallowClick: { current: boolean };
}

export interface Press {
	target: Element;
	x: number;
	y: number;
}

export function useReorder(options: ReorderOptions) {
	// Only for the highlight: the drag lives outside React, so moves that arrive before a render aren't missed.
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

	const moveTo = (key: string, to: number | "up" | "down") => {
		const focused = document.activeElement;
		run((m, r) => m.moveTo(r, key, to, focused));
	};

	return {
		dragging,
		moveTo,
		/** `drag` only where the item's menu offers the same moves (WCAG 2.5.7). */
		itemProps: (key: string, drag = true) => ({ "data-reorder-key": key, "data-reorder-drag": drag || undefined }),
		listProps: {
			onPointerEnter: prefetch,
			onPointerDown: (e: ReactPointerEvent) => {
				if (e.pointerType === "touch" || e.button !== 0) return;
				const p: Press = { target: e.target as Element, x: e.clientX, y: e.clientY };
				run((m, r) => m.press(r, p));
			},
			onKeyDown: (e: KeyboardEvent) => {
				if (!e.altKey || e.ctrlKey || e.metaKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
				// The item itself, not one inside another (a playlist in a pinned folder).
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
			// The browser's own dragging of links and pictures would cancel ours.
			onDragStart: (e: DragEvent) => e.preventDefault(),
		},
	};
}
