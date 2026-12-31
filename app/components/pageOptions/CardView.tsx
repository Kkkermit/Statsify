import { Play } from "lucide-react";
import { Children, createContext, startTransition, useContext, useEffect, useMemo, useState, type ComponentProps, type ReactNode } from "react";
import { Link } from "react-router";
import { cn } from "../../lib/cn";
import { usePressed } from "../../player/usePressed";
import type { CardOptions } from "../../settings/layout";
import { Artwork } from "../media/Artwork";
import { CardGrid, CardGridSkeleton, MediaCard } from "../media/Cards";
import { PressIcon } from "../player/PressIcon";
import { Skeleton } from "../ui/Feedback";

/** The size of the rows in a `CardView` shown as a list; null in a grid, or outside one. */
const ListSize = createContext<CardOptions["size"] | null>(null);

/** The first screens' worth, drawn at once; then as many at a time as don't hold up a slow computer. */
const AT_ONCE = 60;

/**
 * How many of `count` items to draw: the first ones at once, the rest a few at a time, between which the page
 * answers. They all end up on the page, for its scrollbar, the keyboard and Find.
 */
function useDrawn(count: number): number {
	const [drawn, setDrawn] = useState(AT_ONCE);
	const most = Math.max(count, AT_ONCE);
	// A filter cleared brings the rest back in the same way.
	if (drawn > most) setDrawn(most);
	useEffect(() => {
		if (drawn < count) startTransition(() => setDrawn(drawn + 100));
	}, [drawn, count]);
	return Math.min(drawn, count);
}

/** A page's `CardItem`s as its View options lay them out. Not in Cards.tsx, which loads at start-up. */
export function CardView({ options, children }: { options: CardOptions; children: ReactNode }) {
	const cards = useMemo(() => Children.toArray(children), [children]);
	const drawn = useDrawn(cards.length);
	const shown = drawn < cards.length ? cards.slice(0, drawn) : cards;
	if (options.view === "grid") return <CardGrid small={options.size === "small"}>{shown}</CardGrid>;
	return (
		<ListSize.Provider value={options.size}>
			<div className="grid grid-cols-1 gap-1">{shown}</div>
		</ListSize.Provider>
	);
}

type CardProps = ComponentProps<typeof MediaCard>;

export function CardItem(props: CardProps) {
	const size = useContext(ListSize);
	return size ? <MediaRow {...props} size={size} /> : <MediaCard {...props} />;
}

function MediaRow({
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
	size,
}: CardProps & { size: CardOptions["size"] }) {
	const [pressed, press] = usePressed();
	const working = pressed !== null;
	return (
		<div className="group relative flex min-h-14 items-center gap-3 rounded-xl px-2 py-1.5 transition-colors hover:bg-surface-2 has-[[data-card-link]:focus-visible]:bg-surface-2 has-[[data-card-link]:focus-visible]:outline-2 has-[[data-card-link]:focus-visible]:outline-offset-2 has-[[data-card-link]:focus-visible]:outline-accent-text sm:px-3">
			{rank !== undefined ? (
				<span className="w-6 shrink-0 text-center text-sm text-muted tabular-nums">{rank}</span>
			) : null}
			<div className="relative shrink-0">
				<Artwork
					images={images}
					size={64}
					round={round}
					priority={priority}
					className={cn(round ? "rounded-full" : "rounded-md", size === "large" ? "size-14" : "size-10")}
				/>
				{onPlay ? (
					<button
						type="button"
						aria-label={`Play ${title}`}
						data-tip="Play"
						aria-busy={working || undefined}
						onClick={() => press("", onPlay)}
						className="absolute inset-0 z-10 m-auto grid size-8 place-items-center rounded-full bg-accent text-accent-ink opacity-0 shadow-pop transition-opacity group-hover:opacity-100 focus-visible:opacity-100 aria-busy:opacity-100 [@media(hover:none)]:opacity-100"
					>
						<PressIcon working={working}>
							<Play aria-hidden className="size-3.5 translate-x-px fill-current" />
						</PressIcon>
					</button>
				) : null}
			</div>
			<div className="min-w-0 flex-1">
				<Link
					to={to}
					data-card-link
					className="block truncate font-semibold text-fg after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none"
				>
					{title}
				</Link>
				{subtitle ? <div className="-my-0.5 truncate py-0.5 text-sm text-muted">{subtitle}</div> : null}
				{badge ? <div className="mt-1">{badge}</div> : null}
			</div>
			{menu ? <div className="relative z-10 shrink-0">{menu}</div> : null}
		</div>
	);
}

export function CardViewSkeleton({
	options,
	count = 12,
	round,
}: {
	options: CardOptions;
	count?: number;
	round?: boolean;
}) {
	if (options.view === "grid") return <CardGridSkeleton count={count} round={round} small={options.size === "small"} />;
	return (
		<div role="status" aria-label="Loading" className="grid grid-cols-1 gap-1">
			{Array.from({ length: count }, (_, i) => (
				<div key={i} className="flex min-h-14 items-center gap-3 px-2 py-1.5 sm:px-3">
					<Skeleton
						className={cn(
							"shrink-0",
							round ? "rounded-full" : "rounded-md",
							options.size === "large" ? "size-14" : "size-10",
						)}
					/>
					<div className="min-w-0 flex-1 space-y-2">
						<Skeleton className="h-3.5 w-2/5" />
						<Skeleton className="h-3 w-1/4" />
					</div>
				</div>
			))}
		</div>
	);
}
