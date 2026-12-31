import { Clock3 } from "lucide-react";
import { useMemo } from "react";
import { startOfLastDays } from "../../analytics/calendar";
import { hourly } from "../../analytics/history";
import { recentSummary } from "../../analytics/topLists";
import { useHistory } from "../../history/store";
import { hourLabel, listeningFormat } from "../../lib/format";
import { useRecentlyPlayed } from "../../spotify/queries";
import { ChartFrame } from "../charts/ChartFrame";
import { ColumnChart } from "../charts/Charts";
import { EmptyState, ErrorState, Skeleton } from "../ui/Feedback";
import { Section } from "../ui/Layout";
import type { WidgetProps } from "./registry";

/** Listening time by hour of day: the last 90 days of the history, or the last 50 plays without one. */
export function ListeningClockWidget({ widget, day }: WidgetProps) {
	const dataset = useHistory((s) => s.dataset);
	const recent = useRecentlyPlayed();
	const history = useMemo(
		() => (dataset?.ts.length ? hourly(dataset, { from: startOfLastDays(day, 90) }) : null),
		[dataset, day],
	);
	const recentHours = useMemo(() => (recent.data ? recentSummary(recent.data).hours : null), [recent.data]);
	const hours: number[] = history ?? recentHours ?? Array<number>(24).fill(0);
	const noHours = hours.every((ms) => ms === 0);
	return (
		<Section
			id={widget.id}
			title="When you listen"
			description={`Listening time by hour of day, from ${history ? "the last 90 days" : "your last 50 plays"}`}
		>
			<ChartFrame
				title="Listening clock"
				description={history ? "Last 90 days" : "Based on recently played"}
				table={
					noHours
						? undefined
						: { columns: ["Hour", "Minutes"], rows: hours.map((ms, h) => [hourLabel(h), Math.round(ms / 60000)]) }
				}
			>
				{/* Without a history the clock waits for recently played: "no listening" only once that has come. */}
				{!history && recent.isPending ? (
					<div role="status" aria-label="Loading">
						<Skeleton className="h-[200px] w-full rounded-lg" />
					</div>
				) : !history && recent.isError ? (
					<ErrorState error={recent.error} onRetry={() => void recent.refetch()} />
				) : noHours ? (
					<EmptyState icon={<Clock3 />} title={history ? "Nothing in the last 90 days" : "No listening data yet"} className="!py-8">
						Once you've played some music, this shows the hours you listen most.
					</EmptyState>
				) : (
					<ColumnChart
						label="Listening time by hour of day"
						formatValue={listeningFormat(Math.max(...hours))}
						labelEvery={3}
						columns={hours.map((ms, h) => ({
							key: String(h),
							label: hourLabel(h),
							value: ms,
							tooltip: `${hourLabel(h)}–${hourLabel((h + 1) % 24)}`,
						}))}
					/>
				)}
			</ChartFrame>
		</Section>
	);
}
