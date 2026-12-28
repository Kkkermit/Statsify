import { CheckCheck, Heart, Upload } from "lucide-react";
import { useDeferredValue, useMemo } from "react";
import { coverageOf, notPlayed } from "../../accountData/insights";
import { useKeptData } from "../../accountData/store";
import type { Parts } from "../../accountData/types";
import { useHistory } from "../../history/store";
import { formatDate, formatNumber } from "../../lib/format";
import { SongRows } from "../history/SongRows";
import { InstantPlaylist } from "../library/InstantPlaylist";
import { ButtonLink } from "../ui/Button";
import { EmptyState, ErrorState, SkeletonRows } from "../ui/Feedback";
import { Section } from "../ui/Layout";
import { HistoryGate } from "./HistoryGate";
import type { WidgetProps } from "./registry";

const ROWS = 5;
const holdsSongs = (parts?: Partial<Parts>) => Boolean(parts?.library?.songs.length || parts?.playlists?.songs.length);

function Nudge({ title, children }: { title: string; children: string }) {
	return (
		<EmptyState
			icon={<Heart />}
			title={title}
			className="card !py-8"
			action={
				<ButtonLink to="/import" variant="outline" size="sm" icon={<Upload aria-hidden className="size-4" />}>
					Import
				</ButtonLink>
			}
		>
			{children}
		</EmptyState>
	);
}

function Songs({ day }: { day: number }) {
	const { data, loading, error, retry } = useKeptData();
	const ds = useHistory((s) => s.dataset);
	const kept = useMemo(() => ({ parts: data?.parts, ds }), [data, ds]);
	const ready = useDeferredValue(kept, null);
	const coverage = coverageOf(ds);
	const never = useMemo(
		() =>
			ready?.ds && (ready.parts?.library ?? ready.parts?.playlists)
				? notPlayed(ready.ds, ready.parts, day).never
				: null,
		[ready, day],
	);
	const uris = useMemo(() => (never ?? []).map((s) => s.song.uri), [never]);
	if (error) return <ErrorState error={error} onRetry={retry} />;
	if (!loading && !holdsSongs(data?.parts))
		return (
			<Nudge title="Nothing to compare yet">
				Import Spotify's Account data and keep your library or playlists. The songs in them you've never played show
				here.
			</Nudge>
		);
	if (!coverage)
		return (
			<Nudge title="Your history is missing">
				Import your listening history too: the plays Statsify saves itself can't say what you've never played.
			</Nudge>
		);
	if (!never)
		return (
			<div className="card p-2">
				<SkeletonRows rows={ROWS} />
			</div>
		);
	const since = formatDate(coverage.from, { month: "long", year: "numeric" });
	if (!never.length)
		return (
			<EmptyState icon={<CheckCheck />} title="You've played them all" className="card !py-8">
				Every song you saved is in your listening history since {since}.
			</EmptyState>
		);
	return (
		<div className="card p-5">
			<p className="mb-3 text-sm text-muted">
				{coverage.full
					? `${formatNumber(never.length)} in all, checked against your history since ${since}`
					: `${formatNumber(never.length)} not played since ${since}, as far back as your history goes`}
			</p>
			<SongRows
				label="Saved, never played"
				rows={never
					.slice(0, ROWS)
					.map(({ song }) => ({ key: song.uri ?? `${song.name}\u0001${song.artist}`, song, meta: null }))}
			/>
			<div className="mt-4">
				<InstantPlaylist title="Saved, never played" playlistName="Saved, never played" uris={uris} />
			</div>
		</div>
	);
}

/** Songs from the library and playlists kept from a Spotify export that the history has never seen. */
export function NeverPlayedWidget({ widget, day }: WidgetProps) {
	const kept = useKeptData().data?.parts;
	return (
		<Section
			id={widget.id}
			title="Saved, never played"
			description="Songs you liked or put in a playlist"
			action={holdsSongs(kept) ? { to: "/insights?tab=export", label: "See all" } : undefined}
		>
			<HistoryGate
				prompt="Saved, never played compares your saved songs with your listening history. Import your Spotify data export to see the ones you never got to."
				skeleton={
					<div className="card p-2">
						<SkeletonRows rows={ROWS} />
					</div>
				}
			>
				<Songs day={day} />
			</HistoryGate>
		</Section>
	);
}
