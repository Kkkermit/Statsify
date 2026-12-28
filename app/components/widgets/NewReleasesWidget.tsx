import { formatReleaseDate, pluralize } from "../../lib/format";
import { useNow } from "../../lib/hooks";
import { kindLabel, visibleReleases } from "../../releases/releases";
import { refreshReleases, useReleases } from "../../releases/useReleases";
import { useReleasesPrefs } from "../../settings/pageOptions";
import { ArtistNames } from "../media/ArtistNames";
import { ErrorState, SkeletonRows } from "../ui/Feedback";
import { Section } from "../ui/Layout";
import { AlbumRow } from "./AlbumRow";
import type { WidgetProps } from "./registry";

/**
 * The newest releases from the user's artists: the latest few of the period and kinds chosen on the
 * New releases page. Showing it checks for new ones once a day, as the page does.
 */
export function NewReleasesWidget({ widget, options }: WidgetProps) {
	const { rows = 6 } = options;
	const view = useReleases();
	const { days, kinds } = useReleasesPrefs();
	const now = useNow(60_000);
	const shown = visibleReleases(view.releases, days, kinds, now).slice(0, rows);

	let body;
	if (!view.ready || (!shown.length && view.progress)) body = <SkeletonRows rows={Math.min(rows, 4)} />;
	else if (view.error && !view.releases.length)
		body = (
			<ErrorState error={view.error} onRetry={() => view.account && void refreshReleases(view.account, "retry")} />
		);
	else if (!shown.length)
		body = (
			<p className="card p-5 text-sm text-muted">
				{view.unfinished
					? `Nothing new so far, with ${view.checked} of your ${pluralize(view.artists, "artist")} checked.`
					: `Nothing new from your artists in the last ${pluralize(days, "day")}.`}
			</p>
		);
	else
		body = (
			<ul className="card grid grid-cols-1 gap-1 p-2">
				{shown.map((r) => (
					<AlbumRow
						key={r.id}
						album={r}
						facts={[
							r.artists.length > 0 && <ArtistNames key="artists" artists={r.artists} />,
							kindLabel(r.kind),
							<time key="date" dateTime={r.date}>
								{formatReleaseDate(r.date)}
							</time>,
						]}
					/>
				))}
			</ul>
		);

	return (
		<Section
			id={widget.id}
			title="New releases"
			description={`From your artists, the ${days === 14 ? "last 2 weeks" : `last ${days} days`}`}
			action={{ to: "/releases", label: "See all" }}
		>
			{body}
		</Section>
	);
}
