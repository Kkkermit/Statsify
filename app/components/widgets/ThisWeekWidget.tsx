import { Clock3, Mic2, Music2 } from "lucide-react";
import { useMemo } from "react";
import { thisWeek } from "../../analytics/widgets";
import { useHistory } from "../../history/store";
import { formatCompact, formatListening, WEEKDAYS_SHORT } from "../../lib/format";
import { useNow } from "../../lib/hooks";
import { ChartFrame } from "../charts/ChartFrame";
import { ColumnChart, StatTile, StatTileSkeleton } from "../charts/Charts";
import { openEntity } from "../history/sheetStore";
import { playsLink } from "../history/playsLink";
import { Section } from "../ui/Layout";
import { HistoryGate } from "./HistoryGate";
import type { WidgetProps } from "./registry";

const versus = (a: number, b: number) => (b > 0 ? { value: (a - b) / b, label: "vs this time last week" } : null);

function Week() {
	const dataset = useHistory((s) => s.dataset);
	// Each minute (paused while hidden), for the comparison's "this time last week"; the newest play
	// counts as soon as it's saved, even between ticks.
	const clock = useNow(60_000);
	const last = dataset?.ts.length ? dataset.ts[dataset.ts.length - 1] : 0;
	const week = useMemo(() => (dataset ? thisWeek(dataset, Math.max(clock, last)) : null), [dataset, clock, last]);
	if (!week) return null;
	const days = week.days.map((ms, i) => ({
		key: WEEKDAYS_SHORT[i],
		label: WEEKDAYS_SHORT[i],
		value: ms ?? 0,
		tooltip: ms === null ? `${WEEKDAYS_SHORT[i]}: still to come` : WEEKDAYS_SHORT[i],
	}));
	return (
		<div className="grid grid-cols-1 gap-4">
			<div className="grid grid-cols-1 gap-4 @lg:grid-cols-3">
				<StatTile
					label="Listening time"
					icon={<Clock3 />}
					value={formatListening(week.ms)}
					delta={versus(week.ms, week.previous.ms)}
				/>
				<StatTile
					label="Plays"
					icon={<Music2 />}
					value={formatCompact(week.streams)}
					delta={versus(week.streams, week.previous.streams)}
					lead={week.streams ? { to: playsLink(week.from, clock), hint: "every play this week" } : null}
				/>
				<StatTile
					label="Top artist"
					icon={<Mic2 />}
					value={week.topArtist?.name ?? "–"}
					sub={week.topArtist ? formatListening(week.topArtist.ms) : "Nothing played yet"}
					lead={
						week.topArtist && {
							onSelect: () => openEntity({ ref: { kind: "artist", artist: dataset!.artists.indexOf(week.topArtist!.name) } }),
							hint: "your stats",
						}
					}
				/>
			</div>
			<ChartFrame
				title="Day by day"
				description="Listening time, Monday to Sunday"
				table={{
					columns: ["Day", "Minutes"],
					rows: week.days.map((ms, i) => [WEEKDAYS_SHORT[i], ms === null ? "–" : Math.round(ms / 60_000)]),
				}}
			>
				<ColumnChart
					label="Listening time this week, by day"
					formatValue={formatListening}
					columns={days}
					height={160}
				/>
			</ChartFrame>
		</div>
	);
}

/** This week so far, from Monday, next to the same time last week: listening time, plays, top artist, and day by day. */
export function ThisWeekWidget({ widget }: WidgetProps) {
	return (
		<Section id={widget.id} title="This week" description="Monday to today, from your listening history">
			{/* Three tiles in a row when the widget has room for them: full width, or half on a wide screen. */}
			<div className="@container">
				<HistoryGate
					prompt="This week comes from your listening history. Import your Spotify data export, or keep Statsify running: it saves new plays as you listen."
					skeleton={
						<div className="grid grid-cols-1 gap-4 @lg:grid-cols-3">
							<StatTileSkeleton />
							<StatTileSkeleton />
							<StatTileSkeleton />
						</div>
					}
				>
					<Week />
				</HistoryGate>
			</div>
		</Section>
	);
}
