import { Play } from "lucide-react";
import { createContext, useContext, type ComponentProps, type ReactNode } from "react";
import { Link } from "react-router";
import { cn } from "../../lib/cn";
import type { CardOptions } from "../../settings/layout";
import { Artwork } from "../media/Artwork";
import { CardGrid, CardGridSkeleton, MediaCard } from "../media/Cards";
import { Skeleton } from "../ui/Feedback";

/** Inside a `CardView` shown as a list: its size. Outside one, or in a grid: null. */
const ListSize = createContext<CardOptions["size"] | null>(null);

/**
 * A page's cards as its View options lay them out: a grid of large or small cards, or a list of
 * rows. Its items are `CardItem`s (or `MediaRow`s in a list). In this file rather
 * than with the cards, so the list's code loads with the pages that offer it, not at start-up.
 */
export function CardView({ options, children }: { options: CardOptions; children: ReactNode }) {
	if (options.view === "grid") return <CardGrid dense={options.size === "small"}>{children}</CardGrid>;
	return (
		<ListSize.Provider value={options.size}>
			<div className="grid grid-cols-1 gap-1">{children}</div>
		</ListSize.Provider>
	);
}

type CardProps = ComponentProps<typeof MediaCard>;

/** One item of a `CardView`: a `MediaCard` in a grid, a row in a list. */
export function CardItem(props: CardProps) {
	const size = useContext(ListSize);
	return size ? <MediaRow {...props} size={size} /> : <MediaCard {...props} />;
}

/**
 * A card as a row: its link covers the row (so the row shows its keyboard focus), Play sits on the
 * cover (as on a card) and the menu at the end. A rank leads; a badge goes under the subtitle.
 */
export function MediaRow({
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
						onClick={onPlay}
						className="absolute inset-0 z-10 m-auto grid size-8 place-items-center rounded-full bg-accent text-accent-ink opacity-0 shadow-pop transition-opacity group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
					>
						<Play aria-hidden className="size-3.5 translate-x-px fill-current" />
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
				{subtitle ? <div className="truncate text-sm text-muted">{subtitle}</div> : null}
				{badge ? <div className="mt-1">{badge}</div> : null}
			</div>
			{menu ? <div className="relative z-10 shrink-0">{menu}</div> : null}
		</div>
	);
}

/** Cards on their way, laid out as they will arrive: the grid's cards or the list's rows. */
export function CardViewSkeleton({
	options,
	count = 12,
	round,
}: {
	options: CardOptions;
	count?: number;
	round?: boolean;
}) {
	if (options.view === "grid") return <CardGridSkeleton count={count} round={round} dense={options.size === "small"} />;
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
