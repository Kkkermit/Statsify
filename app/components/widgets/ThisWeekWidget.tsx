import { useMemo } from "react";
import { thisWeek } from "../../analytics/widgets";
import { useHistory } from "../../history/store";
import { formatCompact, formatListening, shortListeningFormat, WEEKDAYS_SHORT } from "../../lib/format";
import { useNow } from "../../lib/hooks";
import { ChartFrame } from "../charts/ChartFrame";
import { ColumnChart, StatTile, StatTileSkeleton } from "../charts/Charts";
import { FIGURE, playsLead } from "../charts/figures";
import { openEntity } from "../history/sheetStore";
import { Section } from "../ui/Layout";
import { HistoryGate } from "./HistoryGate";
import type { WidgetProps } from "./registry";

const versus = (a: number, b: number) => (b > 0 ? { value: (a - b) / b, label: "vs this time last week" } : null);

function Week() {
	const dataset = useHistory((s) => s.dataset);
	// The comparison is with this time last week. A play just saved can be newer than the clock's last tick.
	const clock = useNow(60_000);
	const last = dataset?.ts.length ? dataset.ts[dataset.ts.length - 1] : 0;
	const week = useMemo(() => (dataset ? thisWeek(dataset, Math.max(clock, last)) : null), [dataset, clock, last]);
	if (!week) return null;
	const plays = week.streams ? playsLead(week.from, clock, "this week") : null;
	const today = week.days.filter((ms) => ms !== null).length - 1;
	const days = week.days.map((ms, i) => ({
		key: WEEKDAYS_SHORT[i],
		label: WEEKDAYS_SHORT[i],
		value: ms ?? 0,
		tooltip: ms === null ? `${WEEKDAYS_SHORT[i]}: still to come` : WEEKDAYS_SHORT[i],
		soFar: i === today,
	}));
	return (
		<div className="grid grid-cols-1 gap-4">
			<div className="grid grid-cols-2 gap-3 @lg:grid-cols-3 @lg:gap-4">
				<StatTile
					{...FIGURE.time}
					value={formatListening(week.ms)}
					delta={versus(week.ms, week.previous.ms)}
					lead={plays}
				/>
				<StatTile
					{...FIGURE.streams}
					value={formatCompact(week.streams)}
					delta={versus(week.streams, week.previous.streams)}
					lead={plays}
				/>
				<StatTile
					{...FIGURE.topArtist}
					className="col-span-2 @lg:col-span-1"
					value={week.topArtist?.name ?? "–"}
					sub={week.topArtist ? formatListening(week.topArtist.ms) : "Nothing played yet"}
					lead={
						week.topArtist && {
							onSelect: () =>
								openEntity({
									ref: { kind: "artist", artist: dataset!.artists.indexOf(week.topArtist!.name) },
									range: { from: week.from },
									rangeLabel: "This week",
								}),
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
					formatShort={shortListeningFormat(Math.max(...days.map((d) => d.value)))}
					columns={days}
					height={160}
				/>
			</ChartFrame>
		</div>
	);
}

/** Monday to now, next to the same time last week. */
export function ThisWeekWidget({ widget }: WidgetProps) {
	return (
		<Section id={widget.id} title="This week" description="Monday to today, from your listening history">
			<div className="@container">
				<HistoryGate
					prompt="This week comes from your listening history. Import your Spotify data export, or keep Statsify running: it saves new plays as you listen."
					skeleton={
						<div className="grid grid-cols-2 gap-3 @lg:grid-cols-3 @lg:gap-4">
							<StatTileSkeleton />
							<StatTileSkeleton />
							<StatTileSkeleton className="col-span-2 @lg:col-span-1" />
						</div>
					}
				>
					<Week />
				</HistoryGate>
			</div>
		</Section>
	);
}
