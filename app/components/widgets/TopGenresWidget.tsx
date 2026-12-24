import { Tags } from "lucide-react";
import { useMemo } from "react";
import { genreBreakdown } from "../../analytics/topLists";
import { formatPercent } from "../../lib/format";
import { useTopArtists } from "../../spotify/queries";
import { TIME_RANGES } from "../../spotify/types";
import { BarList } from "../charts/Charts";
import { EmptyState, ErrorState, SkeletonRows } from "../ui/Feedback";
import { Section } from "../ui/Layout";
import type { WidgetProps } from "./registry";

/** The genres of your top artists for the widget's period, weighted by how high each artist ranks. */
export function TopGenresWidget({ widget, options }: WidgetProps) {
	const { range = "short_term" } = options;
	const period = TIME_RANGES.find((r) => r.value === range)?.label.toLowerCase();
	const artists = useTopArtists(range);
	const genres = useMemo(() => (artists.data ? genreBreakdown(artists.data, 8) : []), [artists.data]);
	return (
		<Section
			id={widget.id}
			title="Top genres"
			description={`From your top artists over the ${period}`}
			action={{ to: "/top/genres", label: "See all" }}
		>
			<div className="card p-5">
				{artists.isPending ? (
					<SkeletonRows rows={4} />
				) : artists.isError ? (
					<ErrorState error={artists.error} onRetry={() => void artists.refetch()} />
				) : !artists.data?.length ? (
					<EmptyState icon={<Tags />} title="Not enough listening yet" className="!py-6">
						Genres come from your top artists, which Spotify builds from a few days of listening.
					</EmptyState>
				) : !genres.length ? (
					<EmptyState icon={<Tags />} title="No genre data" className="!py-6">
						Spotify didn't return genres for your top artists. This happens for some apps since Spotify's 2026 API
						changes.
					</EmptyState>
				) : (
					<BarList
						label="Top genres"
						items={genres.map((g) => ({
							key: g.name,
							label: g.name,
							value: g.weight,
							display: formatPercent(g.weight),
							sublabel: `${g.count} of your top artists`,
						}))}
					/>
				)}
			</div>
		</Section>
	);
}
