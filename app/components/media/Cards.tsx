import { Play } from "lucide-react";
import { Children, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Link } from "react-router";
import { cn } from "../../lib/cn";
import { usePressed } from "../../player/usePressed";
import type { SpotifyImage } from "../../spotify/types";
import { PressIcon } from "../player/PressIcon";
import { Skeleton } from "../ui/Feedback";
import { Artwork } from "./Artwork";
import { TILT_LIMITS, usePointerTilt } from "./tilt";
import { TiltSurface } from "./TiltCover";

export function MediaCard({
	to,
	images,
	title,
	subtitle,
	round,
	rank,
	onPlay,
	badge,
	priority,
	menu,
}: {
	to: string;
	images: SpotifyImage[];
	title: string;
	subtitle?: ReactNode;
	round?: boolean;
	rank?: number;
	onPlay?: () => void;
	badge?: ReactNode;
	priority?: boolean;
	/** Over the artwork's top right corner, on hover and keyboard focus. */
	menu?: ReactNode;
}) {
	const cardRef = useRef<HTMLDivElement>(null);
	const coverRef = useRef<HTMLDivElement>(null);
	usePointerTilt(cardRef, TILT_LIMITS.gentle, coverRef);
	const [pressed, press] = usePressed();
	const working = pressed !== null;
	return (
		// The title's link covers the card, so the card shows its focus.
		<div ref={cardRef} className="group card-interactive relative rounded-2xl p-3 hover:bg-surface-2 has-[[data-card-link]:focus-visible]:bg-surface-2 has-[[data-card-link]:focus-visible]:outline-2 has-[[data-card-link]:focus-visible]:outline-offset-2 has-[[data-card-link]:focus-visible]:outline-accent-text">
			<div ref={coverRef} className="@container relative">
				<TiltSurface className={round ? "rounded-full" : "rounded-xl"}>
					<Artwork images={images} size={200} round={round} priority={priority} className={cn("aspect-square w-full shadow-card", round ? "rounded-full" : "rounded-xl")} />
				</TiltSurface>
				{rank !== undefined ? (
					<span className="absolute top-2 left-2 grid min-w-7 place-items-center rounded-full bg-black/70 px-2 py-0.5 text-xs font-bold text-white tabular-nums">
						{rank}
					</span>
				) : null}
				{menu ? <div className="absolute top-1 right-1 z-10 opacity-0 @min-[8rem]:top-2 @min-[8rem]:right-2 transition-opacity duration-150 group-hover:opacity-100 focus-within:opacity-100 has-[[aria-expanded=true]]:opacity-100 [@media(hover:none)]:opacity-100">{menu}</div> : null}
				{/* Always shown on touch: unseen, it would still take a tap meant for the card. */}
				{onPlay ? (
					<button
						type="button"
						aria-label={`Play ${title}`}
						data-tip="Play"
						aria-busy={working || undefined}
						onClick={(e) => {
							e.preventDefault();
							press("", onPlay);
						}}
						className="absolute right-1 bottom-1 z-10 grid size-8 translate-y-2 @min-[8rem]:right-2 @min-[8rem]:bottom-2 @min-[8rem]:size-12 place-items-center rounded-full bg-accent text-accent-ink opacity-0 shadow-pop transition-[opacity,translate,scale] duration-200 group-hover:translate-y-0 group-hover:opacity-100 hover:scale-105 focus-visible:translate-y-0 focus-visible:opacity-100 aria-busy:translate-y-0 aria-busy:opacity-100 [@media(hover:none)]:translate-y-0 [@media(hover:none)]:opacity-100"
					>
						<PressIcon working={working}>
							<Play aria-hidden className="size-4 translate-x-px fill-current @min-[8rem]:size-5" />
						</PressIcon>
					</button>
				) : null}
			</div>
			<div className="mt-3 min-w-0 px-1">
				<Link to={to} data-card-link className="block truncate font-semibold text-fg after:absolute after:inset-0 after:rounded-2xl focus-visible:outline-none">
					{title}
				</Link>
				{/* Padded for links 24 px high (ArtistNames), which it would cut off. */}
				{subtitle ? <div className="-mb-0.5 truncate py-0.5 text-sm text-muted">{subtitle}</div> : null}
				{badge ? <div className="mt-2">{badge}</div> : null}
			</div>
		</div>
	);
}

/** `small`: as `dense`, with three cards across a phone rather than two. */
export function CardGrid({ children, dense, small }: { children: ReactNode; dense?: boolean; small?: boolean }) {
	return (
		<div
			className={cn(
				"grid gap-2 sm:gap-3",
				small ? "grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))] sm:grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))]" : dense ? "grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))]" : "grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] sm:grid-cols-[repeat(auto-fill,minmax(11rem,1fr))]",
			)}
		>
			{children}
		</div>
	);
}

/** The cards' own grid, padding and lines, so nothing jumps when they arrive. */
export function CardGridSkeleton({ count = 12, round, small }: { count?: number; round?: boolean; small?: boolean }) {
	return (
		<div role="status" aria-label="Loading">
			<CardGrid small={small}>
				{Array.from({ length: count }, (_, i) => (
					<div key={i} className="p-3">
						<Skeleton className={cn("aspect-square w-full", round ? "rounded-full" : "rounded-xl")} />
						<div className="mt-3 px-1">
							<Skeleton className="my-1 h-4 w-3/4" />
							<Skeleton className="mt-1.5 mb-0.5 h-3.5 w-1/2" />
						</div>
					</div>
				))}
			</CardGrid>
		</div>
	);
}

/** The columns a CSS grid has now (auto-fill counts empty ones too), or null when it isn't a grid. */
function useGridColumns(ref: RefObject<HTMLElement | null>): number | null {
	const [columns, setColumns] = useState<number | null>(null);
	useLayoutEffect(() => {
		const el = ref.current;
		if (!el) return;
		const measure = () => {
			const style = getComputedStyle(el);
			setColumns(style.display === "grid" ? style.gridTemplateColumns.split(" ").filter(Boolean).length : null);
		};
		measure();
		if (typeof ResizeObserver === "undefined") return;
		const ro = new ResizeObserver(measure);
		ro.observe(el);
		return () => ro.disconnect();
	}, [ref]);
	return columns;
}

/** A row of cards: it scrolls sideways on small screens, and on wide ones shows as many as fit, with no gap. */
export function Shelf({ children, label }: { children: ReactNode; label: string }) {
	const ref = useRef<HTMLDivElement>(null);
	const columns = useGridColumns(ref);
	const items = Children.toArray(children);
	return (
		// Without scroll padding as wide as the gutter the row would snap 16 px as it loads, putting the first card
		// against the screen's edge, and that scroll closes any open menu. The padding above is for focus rings.
		<div
			ref={ref}
			role="list"
			aria-label={label}
			className="-mx-4 -mt-1 flex snap-x scroll-px-4 gap-2 overflow-x-auto px-4 pt-1 pb-2 sm:-mx-6 sm:scroll-px-6 sm:px-6 lg:mx-0 lg:grid lg:grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] lg:overflow-visible lg:px-0 [&>*]:w-40 [&>*]:shrink-0 [&>*]:snap-start lg:[&>*]:w-auto"
		>
			{columns ? items.slice(0, columns) : items}
		</div>
	);
}
