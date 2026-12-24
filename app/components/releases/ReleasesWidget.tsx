import { Play } from "lucide-react";
import { Link } from "react-router";
import { pluralize } from "../../lib/format";
import { useNow } from "../../lib/hooks";
import { usePlayer } from "../../player/store";
import { useReleasesPrefs } from "../../releases/prefs";
import { kindLabel, visibleReleases } from "../../releases/releases";
import { refreshReleases, useReleases } from "../../releases/useReleases";
import { Artwork } from "../media/Artwork";
import { IconButton } from "../ui/Button";
import { ErrorState, SkeletonRows } from "../ui/Feedback";
import { Section } from "../ui/Layout";
import { ReleaseDate } from "./ReleaseCard";

/**
 * The newest releases from the user's artists, for the Overview: the latest few of the period and
 * kinds chosen on the New releases page, which "See all" opens. Showing it checks for new ones
 * when what's kept is a day old, as the page does.
 */
export function ReleasesWidget({ rows = 6 }: { rows?: number }) {
	const view = useReleases();
	const days = useReleasesPrefs((p) => p.days);
	const kinds = useReleasesPrefs((p) => p.kinds);
	const playContext = usePlayer((s) => s.playContext);
	const now = useNow(60_000);
	const all = visibleReleases(view.releases, days, kinds, now);
	const shown = all.slice(0, rows);

	let body;
	if (!view.ready || (!shown.length && view.progress)) body = <SkeletonRows rows={Math.min(rows, 4)} />;
	else if (view.error && !view.releases.length)
		body = <ErrorState error={view.error} onRetry={() => view.account && void refreshReleases(view.account)} />;
	else if (!shown.length)
		body = (
			<p className="card p-5 text-sm text-muted">Nothing new from your artists in the last {pluralize(days, "day")}.</p>
		);
	else
		body = (
			<ul className="card grid grid-cols-1 gap-1 p-2">
				{shown.map((r) => (
					<li
						key={r.id}
						className="relative flex items-center gap-3 rounded-xl p-2 hover:bg-surface-2 has-[[data-row-link]:focus-visible]:bg-surface-2 has-[[data-row-link]:focus-visible]:outline-2 has-[[data-row-link]:focus-visible]:outline-offset-[-2px] has-[[data-row-link]:focus-visible]:outline-accent-text"
					>
						<Artwork images={r.images} size={48} className="size-12 shrink-0 rounded-lg" />
						<div className="min-w-0 flex-1">
							<Link
								to={`/album/${r.id}`}
								data-row-link
								className="block truncate font-semibold text-fg after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none"
							>
								{r.name}
							</Link>
							<p className="truncate text-sm text-muted">
								{r.artists.map((a) => a.name).join(", ")} · {kindLabel(r.kind)} · <ReleaseDate release={r} />
							</p>
						</div>
						<IconButton label={`Play ${r.name}`} className="z-10 shrink-0" onClick={() => void playContext(r.uri)}>
							<Play aria-hidden className="size-4 fill-current" />
						</IconButton>
					</li>
				))}
			</ul>
		);

	return (
		<Section
			id="new-releases"
			title="New releases"
			description={`From your artists, the ${days === 14 ? "last 2 weeks" : `last ${days} days`}`}
			action={{ to: "/releases", label: "See all" }}
		>
			{body}
		</Section>
	);
}
