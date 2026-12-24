import { CalendarDays } from "lucide-react";
import { useMemo } from "react";
import { onThisDay } from "../../analytics/widgets";
import { useHistory } from "../../history/store";
import { formatDate, formatListening, pluralize } from "../../lib/format";
import { EntityArt } from "../history/EntityArt";
import { openEntity } from "../history/sheetStore";
import { EmptyState, Skeleton } from "../ui/Feedback";
import { Section } from "../ui/Layout";
import { HistoryGate } from "./HistoryGate";
import type { WidgetProps } from "./registry";

/** Earlier years' plays on today's date: at most five, newest first, each with its song (its cover fetched only for these rows). */
function Years({ day }: { day: number }) {
	const dataset = useHistory((s) => s.dataset);
	const years = useMemo(() => (dataset ? onThisDay(dataset, day) : []), [dataset, day]);
	if (!years.length) {
		const since = dataset?.ts.length ? formatDate(dataset.ts[0], { month: "long", year: "numeric" }) : null;
		return (
			<EmptyState icon={<CalendarDays />} title="Nothing on this date in earlier years" className="card !py-8">
				{since ? `Your history goes back to ${since}. ` : null}Plays from this day in other years show up here.
			</EmptyState>
		);
	}
	return (
		<ol className="card grid grid-cols-1 gap-1 p-2">
			{years.map((y) => (
				<li key={y.year}>
					<button
						type="button"
						onClick={() => openEntity({ ref: { kind: "track", track: y.top.index } })}
						className="flex w-full items-center gap-3 rounded-xl p-2 text-left transition-colors hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:-outline-offset-2"
					>
						<EntityArt
							row={{ ref: { kind: "track", track: y.top.index }, uri: y.top.uri, image: y.top.image, name: y.top.name }}
							size={48}
							className="size-12 rounded-lg"
						/>
						<span className="min-w-0 flex-1">
							<span className="block truncate font-semibold text-fg">{y.top.name}</span>
							<span className="block truncate text-sm text-muted">{y.top.artist}</span>
						</span>
						<span className="shrink-0 text-right text-sm">
							<span className="block font-semibold text-fg tabular-nums">{y.year}</span>
							<span className="block text-muted">
								{formatListening(y.ms)} · {pluralize(y.streams, "play")}
							</span>
						</span>
					</button>
				</li>
			))}
		</ol>
	);
}

/** What you played on today's date in earlier years: the song you listened to longest each year. */
export function OnThisDayWidget({ widget, day }: WidgetProps) {
	return (
		<Section
			id={widget.id}
			title="On this day"
			description={`${formatDate(day, { day: "numeric", month: "long" })} in earlier years`}
		>
			<HistoryGate
				prompt="On this day looks back through your listening history. Import your Spotify data export to see what you played on this date in years gone by."
				skeleton={
					<div className="card grid grid-cols-1 gap-1 p-2">
						{Array.from({ length: 3 }, (_, i) => (
							<div key={i} className="flex items-center gap-3 p-2">
								<Skeleton className="size-12 shrink-0 rounded-lg" />
								<div className="flex-1 space-y-2">
									<Skeleton className="h-4 w-2/5" />
									<Skeleton className="h-3.5 w-1/4" />
								</div>
							</div>
						))}
					</div>
				}
			>
				<Years day={day} />
			</HistoryGate>
		</Section>
	);
}
