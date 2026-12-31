import { Mic2 } from "lucide-react";
import { usePlayer } from "../../player/store";
import { useTopArtists } from "../../spotify/queries";
import { MediaCard, Shelf } from "../media/Cards";
import { EmptyState, ErrorState, Skeleton } from "../ui/Feedback";
import { Section } from "../ui/Layout";
import { PERIOD } from "./period";
import type { WidgetProps } from "./registry";

/** The shape of the artists' shelf: one row, scrolling on phones. */
function ShelfSkeleton() {
	return (
		<div
			role="status"
			aria-label="Loading"
			className="-mx-4 flex gap-2 overflow-hidden px-4 pb-2 sm:-mx-6 sm:px-6 lg:mx-0 lg:grid lg:auto-rows-[0] lg:grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] lg:grid-rows-1 lg:gap-y-0 lg:px-0"
		>
			{Array.from({ length: 8 }, (_, i) => (
				<div key={i} className="w-40 shrink-0 p-3 lg:w-auto">
					<Skeleton className="aspect-square w-full rounded-full" />
					{/* A card's two lines, as in CardGridSkeleton. */}
					<div className="mt-3 px-1">
						<Skeleton className="my-1 h-4 w-3/4" />
						<Skeleton className="mt-1.5 mb-0.5 h-3.5 w-1/2" />
					</div>
				</div>
			))}
		</div>
	);
}

export function TopArtistsWidget({ widget, options }: WidgetProps) {
	const { range = "short_term" } = options;
	const artists = useTopArtists(range);
	const playContext = usePlayer((s) => s.playContext);
	const title = `Top artists ${PERIOD[range].title}`;
	return (
		<Section
			id={widget.id}
			title={title}
			description={`Ranked by Spotify over ${PERIOD[range].span}`}
			action={{ to: `/top/artists?range=${range}`, label: "See all" }}
		>
			{artists.isPending ? (
				<ShelfSkeleton />
			) : !artists.data ? (
				<ErrorState error={artists.error} onRetry={() => void artists.refetch()} />
			) : !artists.data.length ? (
				<EmptyState icon={<Mic2 />} title="No top artists yet" className="!py-8">
					Keep listening and your favourite artists will show up here.
				</EmptyState>
			) : (
				<Shelf label={title}>
					{artists.data.slice(0, 20).map((a, i) => (
						<div role="listitem" key={a.id}>
							<MediaCard
								to={`/artist/${a.id}`}
								images={a.images}
								title={a.name}
								subtitle={a.genres[0] ?? "Artist"}
								round
								rank={i + 1}
								onPlay={() => void playContext(a.uri)}
							/>
						</div>
					))}
				</Shelf>
			)}
		</Section>
	);
}
