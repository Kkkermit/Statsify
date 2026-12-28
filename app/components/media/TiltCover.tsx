import { useRef, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { TILT_LIMITS, usePointerTilt } from "./tilt";

/**
 * The part of a cover that leans (tilt.ts), under its sheen. At rest it has no transform, so a grid of covers
 * costs no compositing layers. `className` gives it the artwork's rounding, which the sheen follows.
 */
export function TiltSurface({ children, className }: { children: ReactNode; className?: string }) {
	return (
		<div
			className={cn(
				"relative transition-transform ease-out tilt:duration-(--tilt-ms) tilt:transform-[perspective(var(--tilt-depth,1000px))_translate3d(var(--tilt-tx,0px),var(--tilt-ty,0px),0)_rotateX(var(--tilt-rx,0deg))_rotateY(var(--tilt-ry,0deg))]",
				className,
			)}
		>
			{children}
			<span
				aria-hidden
				className="pointer-events-none absolute inset-0 rounded-[inherit] bg-[image:radial-gradient(circle_at_var(--tilt-gx,50%)_var(--tilt-gy,50%),var(--tilt-sheen),transparent_62%)] opacity-0 transition-opacity tilt:opacity-(--tilt-glow) tilt:duration-(--tilt-ms)"
			/>
		</div>
	);
}

/** `className` places and sizes the cover, and must carry the artwork's rounding. */
export function TiltCover({ children, className }: { children: ReactNode; className?: string }) {
	const ref = useRef<HTMLDivElement>(null);
	usePointerTilt(ref, TILT_LIMITS.full);
	return (
		<div ref={ref} className={className}>
			<TiltSurface className="rounded-[inherit]">{children}</TiltSurface>
		</div>
	);
}
