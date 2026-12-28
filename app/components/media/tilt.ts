/**
 * Covers that turn to face the pointer, slide a little toward it and catch a sheen, then ease back when it
 * leaves. The pointer becomes CSS variables, at most once a frame and without a React render, which the `tilt:`
 * variant in styles/index.css applies where motion is welcome. Nothing captures the pointer, so clicks and
 * drags work as ever.
 */
import { useEffect, type RefObject } from "react";

interface TiltLimits {
	/** Largest turn on each axis, in degrees. */
	tilt: number;
	/** Largest slide toward the pointer, in px; smaller covers slide less. */
	shift: number;
}

/** `gentle`: for grids, so that a row of covers stays calm. */
export const TILT_LIMITS = {
	full: { tilt: 7, shift: 6 },
	gentle: { tilt: 4, shift: 3 },
} satisfies Record<string, TiltLimits>;

interface TiltPose {
	/** Degrees; positive turns the top edge away. */
	rx: number;
	/** Degrees; positive turns the right edge away. */
	ry: number;
	tx: number;
	ty: number;
	/** Where the sheen sits, in % of the cover's size. */
	gx: number;
	gy: number;
}

export const REST: TiltPose = { rx: 0, ry: 0, tx: 0, ty: 0, gx: 50, gy: 50 };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
// `|| 0` turns -0 into 0.
const round = (v: number, digits = 2) => Number(v.toFixed(digits)) || 0;

/**
 * The pose for a pointer at (x, y) in the viewport: the side under it turns away from the viewer, and the cover
 * slides toward it by at most 3 % of its size. Outside the box it holds the pose at the edge.
 */
export function tiltToward(
	x: number,
	y: number,
	box: Pick<DOMRect, "left" | "top" | "width" | "height">,
	limits: TiltLimits,
): TiltPose {
	if (!(box.width > 0 && box.height > 0)) return REST;
	// -1 at the left (top) edge, 0 in the middle, 1 at the right (bottom) edge.
	const nx = clamp(((x - box.left) / box.width) * 2 - 1, -1, 1);
	const ny = clamp(((y - box.top) / box.height) * 2 - 1, -1, 1);
	const shift = Math.min(limits.shift, Math.min(box.width, box.height) * 0.03);
	return {
		rx: round(-ny * limits.tilt),
		ry: round(nx * limits.tilt),
		tx: round(nx * shift),
		ty: round(ny * shift),
		gx: round((nx + 1) * 50, 1),
		gy: round((ny + 1) * 50, 1),
	};
}

/** Perspective in proportion to the cover, so that a big one doesn't bulge toward the viewer. */
export function tiltDepth(box: Pick<DOMRect, "width" | "height">): number {
	return Math.round(Math.max(600, 4 * Math.max(box.width, box.height)));
}

/** Read at event time, so a changed setting applies at once. */
export function tiltAllowed(pointerType: string): boolean {
	if (pointerType === "touch") return false;
	const root = document.documentElement.dataset;
	if (root.motion === "reduced" || root.perf === "true") return false;
	return window.matchMedia("(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)").matches;
}

const FOLLOW_MS = 120;
const SETTLE_MS = 600;

/**
 * Leans the cover inside `ref`'s element while a pointer moves over that element. `boxRef` is what the pointer
 * is measured against: never the part that moves, or the cover would slide from under the pointer and flicker.
 */
export function usePointerTilt(
	ref: RefObject<HTMLElement | null>,
	{ tilt, shift }: TiltLimits,
	boxRef: RefObject<HTMLElement | null> = ref,
): void {
	useEffect(() => {
		const el = ref.current;
		if (!el) return;
		const box = () => (boxRef.current ?? el).getBoundingClientRect();
		let frame = 0;
		let settle = 0;
		let pointer: { x: number; y: number } | null = null;
		const write = (pose: TiltPose, sheen = true) => {
			el.style.setProperty("--tilt-rx", `${pose.rx}deg`);
			el.style.setProperty("--tilt-ry", `${pose.ry}deg`);
			el.style.setProperty("--tilt-tx", `${pose.tx}px`);
			el.style.setProperty("--tilt-ty", `${pose.ty}px`);
			if (!sheen) return;
			el.style.setProperty("--tilt-gx", `${pose.gx}%`);
			el.style.setProperty("--tilt-gy", `${pose.gy}%`);
		};
		const draw = () => {
			frame = 0;
			if (pointer) write(tiltToward(pointer.x, pointer.y, box(), { tilt, shift }));
		};
		const leave = () => {
			if (!pointer) return;
			pointer = null;
			cancelAnimationFrame(frame);
			frame = 0;
			// The sheen fades where it was rather than sliding to the middle.
			write(REST, false);
			el.style.setProperty("--tilt-glow", "0");
			el.style.setProperty("--tilt-ms", `${SETTLE_MS}ms`);
			// Once settled the transform goes, so a resting cover costs nothing.
			settle = window.setTimeout(() => delete el.dataset.tilt, SETTLE_MS + 50);
		};
		const move = (e: PointerEvent) => {
			if (!tiltAllowed(e.pointerType)) return leave();
			if (!pointer) {
				window.clearTimeout(settle);
				if (!el.dataset.tilt) write(REST);
				el.style.setProperty("--tilt-depth", `${tiltDepth(box())}px`);
				el.style.setProperty("--tilt-glow", "1");
				el.style.setProperty("--tilt-ms", `${FOLLOW_MS}ms`);
				el.dataset.tilt = "on";
			}
			pointer = { x: e.clientX, y: e.clientY };
			if (!frame) frame = requestAnimationFrame(draw);
		};
		el.addEventListener("pointermove", move);
		el.addEventListener("pointerleave", leave);
		return () => {
			el.removeEventListener("pointermove", move);
			el.removeEventListener("pointerleave", leave);
			cancelAnimationFrame(frame);
			window.clearTimeout(settle);
			delete el.dataset.tilt;
		};
	}, [ref, boxRef, tilt, shift]);
}
