import { Disc3, Play } from "lucide-react";
import { useMemo } from "react";
import { Link } from "react-router";
import { topAlbumsFromTracks } from "../../analytics/topLists";
import { usePlayer } from "../../player/store";
import { useTopTracks } from "../../spotify/queries";
import { TIME_RANGES } from "../../spotify/types";
import { Artwork } from "../media/Artwork";
import { IconButton } from "../ui/Button";
import { EmptyState, ErrorState, SkeletonRows } from "../ui/Feedback";
import { Section } from "../ui/Layout";
import type { WidgetProps } from "./registry";

/**
 * Albums ranked from your top tracks for the widget's period (Spotify has no top albums list): those
 * with more, higher-ranked tracks first. The same top tracks the Top charts use, so no request of
 * its own.
 */
export function TopAlbumsWidget({ widget, options }: WidgetProps) {
	const { range = "short_term", rows = 6 } = options;
	const period = TIME_RANGES.find((r) => r.value === range)?.label.toLowerCase();
	const tracks = useTopTracks(range);
	const playContext = usePlayer((s) => s.playContext);
	const albums = useMemo(() => (tracks.data ? topAlbumsFromTracks(tracks.data) : []), [tracks.data]);
	return (
		<Section
			id={widget.id}
			title="Top albums"
			description={`Ranked from your top tracks over the ${period}`}
			action={{ to: "/top/albums", label: "See all" }}
		>
			{tracks.isPending ? (
				<div className="card p-2">
					<SkeletonRows rows={rows} />
				</div>
			) : tracks.isError ? (
				<ErrorState error={tracks.error} onRetry={() => void tracks.refetch()} />
			) : !albums.length ? (
				<EmptyState icon={<Disc3 />} title="No top albums yet" className="card !py-8">
					Albums are ranked from your top tracks. Listen a bit more, or pick a longer period from the widget's options.
				</EmptyState>
			) : (
				<ol aria-label="Top albums" className="card grid grid-cols-1 gap-1 p-2">
					{albums.slice(0, rows).map((a, i) => (
						<li
							key={a.id || a.name}
							className="relative flex items-center gap-3 rounded-xl p-2 hover:bg-surface-2 has-[[data-row-link]:focus-visible]:bg-surface-2 has-[[data-row-link]:focus-visible]:outline-2 has-[[data-row-link]:focus-visible]:outline-offset-[-2px] has-[[data-row-link]:focus-visible]:outline-accent-text"
						>
							<span className="w-5 shrink-0 text-right text-sm text-subtle tabular-nums">{i + 1}</span>
							<Artwork images={a.images} size={48} className="size-12 shrink-0 rounded-lg" />
							<div className="min-w-0 flex-1">
								{a.id ? (
									<Link
										to={`/album/${a.id}`}
										data-row-link
										className="block truncate font-semibold text-fg after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none"
									>
										{a.name}
									</Link>
								) : (
									<p className="truncate font-semibold text-fg">{a.name}</p>
								)}
								<p className="truncate text-sm text-muted">
									{a.artist}
									{a.releaseYear ? ` · ${a.releaseYear}` : ""} ·{" "}
									{a.tracks === 1 ? "1 top track" : `${a.tracks} top tracks`}
								</p>
							</div>
							{a.uri ? (
								<IconButton label={`Play ${a.name}`} className="z-10 shrink-0" onClick={() => void playContext(a.uri)}>
									<Play aria-hidden className="size-4 fill-current" />
								</IconButton>
							) : null}
						</li>
					))}
				</ol>
			)}
		</Section>
	);
}
