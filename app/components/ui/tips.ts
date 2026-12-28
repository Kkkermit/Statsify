/** What the tooltip layer (Tooltips.tsx) shows, and where. */
import { isSingleKey, keyLabel, keysOf, workingShortcuts } from "./shortcutKeys";

/** Sent on the window by code that moves a control without the page scrolling, for its tooltip to follow it. */
export const TIP_FOLLOW = "ss:tip-follow";

/** The key chips of an element's tip: steps pressed one after another, each a set of keys pressed together. */
export function tipKeys(el: Element, singleKeys: boolean): string[][] {
	const sequence = el.getAttribute("data-tip-keys");
	if (sequence !== null) {
		const steps = sequence.trim().split(/\s+/).filter(Boolean);
		// One single-key step stops the whole sequence working while those are off.
		if (!singleKeys && steps.some(isSingleKey)) return [];
		return steps.map((step) => keysOf(step).map(keyLabel));
	}
	const first = workingShortcuts(el.getAttribute("aria-keyshortcuts"), singleKeys)?.split(" ")[0];
	return first ? [keysOf(first).map(keyLabel)] : [];
}

const squash = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();

function textOf(ids: string | null, doc: Document): string {
	return (ids ?? "")
		.split(/\s+/)
		.map((id) => (id ? (doc.getElementById(id)?.textContent ?? "") : ""))
		.join(" ");
}

/** Whether a tip says nothing beyond the element's accessible name and description (near enough). */
export function tipRepeatsName(el: Element, text: string): boolean {
	const doc = el.ownerDocument;
	const labels = el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement ? Array.from(el.labels ?? [], (l) => l.textContent ?? "").join(" ") : "";
	const name = el.getAttribute("aria-labelledby") ? textOf(el.getAttribute("aria-labelledby"), doc) : (el.getAttribute("aria-label") ?? `${labels} ${el.textContent ?? ""}`);
	const description = `${el.getAttribute("aria-description") ?? ""} ${textOf(el.getAttribute("aria-describedby"), doc)}`;
	return squash(`${name} ${description}`).includes(squash(text));
}

export type TipSide = "top" | "bottom" | "left" | "right";

const OPPOSITE: Record<TipSide, TipSide> = { top: "bottom", bottom: "top", left: "right", right: "left" };
/** Between the tip and its element. */
const GAP = 8;
/** Between the tip and the window's edges. */
const MARGIN = 8;

interface Rect {
	top: number;
	left: number;
	right: number;
	bottom: number;
	width: number;
	height: number;
}

interface TipPlacement {
	side: TipSide;
	left: number;
	top: number;
	/** Where the arrow sits along the edge facing the element, from that edge's start. */
	arrow: number;
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max));

/**
 * On the preferred side if the tip fits, else the opposite one, else any that fits; then shifted along it to
 * stay inside the window, with the arrow still pointing at the element's centre.
 */
export function placeTip(anchor: Rect, size: { width: number; height: number }, view: { width: number; height: number }, preferred: TipSide = "top"): TipPlacement {
	const fits: Record<TipSide, boolean> = {
		top: anchor.top - GAP - size.height >= MARGIN,
		bottom: anchor.bottom + GAP + size.height <= view.height - MARGIN,
		left: anchor.left - GAP - size.width >= MARGIN,
		right: anchor.right + GAP + size.width <= view.width - MARGIN,
	};
	const order: TipSide[] = [preferred, OPPOSITE[preferred], "top", "bottom", "right", "left"];
	// Nowhere fits (a tiny window): above or below, wherever there's more room.
	const side = order.find((s) => fits[s]) ?? (anchor.top > view.height - anchor.bottom ? "top" : "bottom");
	if (side === "top" || side === "bottom") {
		const center = anchor.left + anchor.width / 2;
		const left = clamp(center - size.width / 2, MARGIN, view.width - MARGIN - size.width);
		const top = clamp(side === "top" ? anchor.top - GAP - size.height : anchor.bottom + GAP, MARGIN, view.height - MARGIN - size.height);
		return { side, left, top, arrow: clamp(center - left, 12, size.width - 12) };
	}
	const middle = anchor.top + anchor.height / 2;
	const top = clamp(middle - size.height / 2, MARGIN, view.height - MARGIN - size.height);
	const left = side === "left" ? anchor.left - GAP - size.width : anchor.right + GAP;
	return { side, left, top, arrow: clamp(middle - top, 10, size.height - 10) };
}
