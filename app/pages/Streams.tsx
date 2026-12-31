import { CalendarRange, ChevronLeft, ChevronRight, Disc3, Upload } from "lucide-react";
import { useDeferredValue, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { ColumnChart, StatTile, type Column } from "../components/charts/Charts";
import { FIGURE } from "../components/charts/figures";
import { ChartFrame } from "../components/charts/ChartFrame";
import { monthTick } from "../components/charts/bucketLabels";
import { SaveStatus } from "../components/history/SaveStatus";
import { HistorySkeleton } from "../components/history/HistorySkeleton";
import { OnlyPodcasts } from "../components/history/OnlyPodcasts";
import { useHistoryPhase } from "../components/history/useHistoryPhase";
import { PlayLog } from "../components/history/PlayLog";
import { Rankings } from "../components/history/Rankings";
import { ButtonLink, IconButton } from "../components/ui/Button";
import { Segmented } from "../components/ui/Controls";
import { EmptyState, ErrorState } from "../components/ui/Feedback";
import { Page, PageHeader } from "../components/ui/Layout";
import { DAY, dayStart, daysEarlier, HOUR, localDay } from "../analytics/calendar";
import {
	bucketFor,
	firstDay,
	fromDateInput,
	previousWindow,
	resolveWindow,
	STREAM_RANGES,
	streamSeries,
	toDateInput,
	windowTotals,
	type StreamBucket,
	type StreamRangeId,
	type Window,
} from "../analytics/streams";
import { hasListening, type Dataset } from "../history/dataset";
import { useHistory } from "../history/store";
import { cn } from "../lib/cn";
import { formatAverage, formatCompact, formatDate, formatListening, formatMinutes, formatNumber, listeningFormat, pluralize } from "../lib/format";
import { useArrival, useInterval } from "../lib/hooks";
import { announce } from "../lib/notify";
import { IS_DESKTOP, IS_MAC } from "../lib/platform";

const isOneDay = (w: Window) => toDateInput(w.from) === toDateInput(w.to - 1);

/**
 * "3:00 PM", with its day where the period has more than one, and its zone when the clocks go back and the hour comes
 * twice.
 */
function hourLabel(t: number, w: Window): string {
	const hour = new Date(t).getHours();
	const twice = [t - HOUR, t + HOUR].some((next) => new Date(next).getHours() === hour);
	return formatDate(t, {
		weekday: isOneDay(w) ? undefined : "short",
		hour: "numeric",
		minute: "2-digit",
		timeZoneName: twice ? "short" : undefined,
	});
}

const bucketLabel: Record<StreamBucket, (t: number, w: Window) => string> = {
	hour: hourLabel,
	day: (t) => formatDate(t, { weekday: "short", day: "numeric", month: "short" }),
	week: (t) => `Week of ${formatDate(t, { day: "numeric", month: "short" })}`,
	month: (t) => formatDate(t, { month: "long", year: "numeric" }),
};
const tickLabel: Record<StreamBucket, (t: number, w: Window) => string> = {
	hour: (t, w) => formatDate(t, { weekday: isOneDay(w) ? undefined : "short", hour: "numeric" }),
	day: (t) => formatDate(t, { day: "numeric", month: "short" }),
	week: (t) => formatDate(t, { day: "numeric", month: "short" }),
	// With the year: months repeat in a period of a year or more.
	month: monthTick,
};

const isRangeId = (v: string | null): v is StreamRangeId => STREAM_RANGES.some((r) => r.id === v);

const DATE_INPUT = "h-9 rounded-full border border-line-strong bg-surface-2 px-3 text-fg [color-scheme:dark] [[data-theme=light]_&]:[color-scheme:light]";

/**
 * One end of a custom range. The field keeps what's typed until it's left: a date typed from the keyboard passes
 * through others (03/11, then 03/15; the years 0002, 0020, 0202), and putting the range's date back at each step would
 * send the rest of it to the wrong part.
 */
function RangeDate({ label, value, max, onChange }: { label: string; value: string; max: string; onChange: (value: string) => void }) {
	const [draft, setDraft] = useState<string | null>(null);
	return (
		<label className="flex items-center gap-2">
			<span className="text-muted">{label}</span>
			<input
				type="date"
				value={draft ?? value}
				max={max}
				onChange={(e) => {
					setDraft(e.target.value);
					onChange(e.target.value);
				}}
				onBlur={() => setDraft(null)}
				className={DATE_INPUT}
			/>
		</label>
	);
}

/** One day, or the first and the last. */
function daysOf(w: Window, between: string): string {
	const first = formatDate(w.from, { dateStyle: "medium" });
	return isOneDay(w) ? first : `${first}${between}${formatDate(w.to - 1, { dateStyle: "medium" })}`;
}

function describeWindow(id: StreamRangeId, w: Window): string {
	const preset = STREAM_RANGES.find((r) => r.id === id);
	if (id !== "custom" && preset) return preset.label;
	return daysOf(w, " – ");
}

function StreamsView({ ds: latest }: { ds: Dataset }) {
	// Each play saved makes a new dataset, and a long history's figures take a while.
	const ds = useDeferredValue(latest);
	const [params, setParams] = useSearchParams();
	const rawRange = params.get("range");
	const rangeId: StreamRangeId = isRangeId(rawRange) ? rawRange : "1w";
	const customFrom = fromDateInput(params.get("from"));
	const customTo = fromDateInput(params.get("to"));
	// Moves on by the minute and with each saved play, but never before the latest play: a device clock running slow would
	// leave out the song that just ended.
	const [tick, setTick] = useState(() => Date.now());
	useInterval(() => setTick(Date.now()), 60_000);
	const now = Math.max(tick, ds.updatedAt, ds.ts.length ? ds.ts[ds.ts.length - 1] + 1 : 0);
	// The play log starts over whenever the range changes.
	const rangeKey = `${rangeId}|${customFrom}|${customTo}`;

	const firstPlay = ds.ts.length ? ds.ts[0] : null;
	const w = useMemo(
		() => resolveWindow(rangeId, now, { from: customFrom, to: customTo }, firstPlay),
		[rangeId, now, customFrom, customTo, firstPlay],
	);
	const deferred = useDeferredValue(w);
	const stale = deferred !== w;
	const range = useMemo(() => ({ from: deferred.from, to: deferred.to }), [deferred]);
	const data = useMemo(() => {
		const bucket = bucketFor(deferred);
		return {
			bucket,
			totals: windowTotals(ds, deferred),
			previous: windowTotals(ds, previousWindow(deferred)),
			series: streamSeries(ds, deferred, bucket),
		};
	}, [ds, deferred]);

	// The address as it is now, not as last drawn: two quick changes (From, then To) mustn't undo each other.
	const current = () => new URLSearchParams(window.location.search);
	const setRange = (id: StreamRangeId) => {
		const next = current();
		next.set("range", id);
		if (id === "custom" && (!customFrom || !customTo)) {
			const fallback = resolveWindow("custom", now);
			next.set("from", toDateInput(fallback.from));
			next.set("to", toDateInput(fallback.to - 1));
		}
		setParams(next, { replace: true });
	};
	const setCustom = (key: "from" | "to", value: string) => {
		if (!fromDateInput(value)) return;
		const next = current();
		next.set("range", "custom");
		next.set(key, value);
		setParams(next, { replace: true });
	};

	// Steps move a custom range by its own length, so that a day opened from the calendar leads to the next.
	const steps = [
		{ by: -1, name: "Previous", icon: ChevronLeft, isLast: (at: Window) => firstPlay === null || at.from <= firstPlay },
		{ by: 1, name: "Next", icon: ChevronRight, isLast: (at: Window) => at.to > now },
	];
	const daysIn = (at: Window) => Math.round((at.to - at.from) / DAY);
	const span = daysIn(w);
	const step = ({ by, isLast }: (typeof steps)[number]) => {
		const next = current();
		const at = resolveWindow("custom", now, { from: fromDateInput(next.get("from")), to: fromDateInput(next.get("to")) });
		if (isLast(at)) return;
		const moved = (days: number) => ({ from: Math.max(daysEarlier(at.from, days), firstDay()), to: daysEarlier(at.to - 1, days) + 1 });
		let to = moved(-by * daysIn(at));
		// The day before is one the calendar skipped, which stands for the day after it: go one further.
		if (to.from === at.from) to = moved(-by * (daysIn(at) + 1));
		next.set("range", "custom");
		next.set("from", toDateInput(to.from));
		next.set("to", toDateInput(to.to - 1));
		setParams(next, { replace: true });
		announce(describeWindow("custom", to));
	};

	const t = data.totals;
	const p = data.previous;
	const delta = (a: number, b: number) =>
		b > 0 && rangeId !== "custom" && rangeId !== "all" ? { value: (a - b) / b, label: "vs the period before" } : null;
	// Days still to come would lower the average.
	const length = (Math.min(deferred.to, dayStart(localDay(now) + 1)) - deferred.from) / DAY;
	// A custom range is whole days, one of them 23 or 25 hours long when the clocks change.
	const days = Math.max(1, rangeId === "custom" ? Math.round(length) : length);
	const columns: Column[] = data.series.map((pt) => ({
		key: String(pt.t),
		label: tickLabel[data.bucket](pt.t, deferred),
		value: pt.streams,
		tooltip: `${bucketLabel[data.bucket](pt.t, deferred)} · ${formatListening(pt.ms)}`,
		soFar: pt.t <= now && pt.end > now,
	}));
	const time = listeningFormat(Math.max(0, ...data.series.map((pt) => pt.ms)));
	const labelEvery = Math.max(1, Math.ceil(columns.length / 8));
	const title = describeWindow(rangeId, deferred);

	return (
		<>
			<div className="mb-6 flex flex-col gap-3 sm:@md:flex-row sm:@md:flex-wrap sm:@md:items-center">
				<Segmented
					label="Time range"
					value={rangeId}
					onChange={setRange}
					options={STREAM_RANGES.map((r) => ({ value: r.id, label: r.short }))}
				/>
				{rangeId === "custom" ? (
					<fieldset className="flex flex-wrap items-center gap-2 text-sm">
						<legend className="sr-only">Custom date range</legend>
						<RangeDate label="From" value={params.get("from") ?? ""} max={toDateInput(now)} onChange={(v) => setCustom("from", v)} />
						<RangeDate label="to" value={params.get("to") ?? ""} max={toDateInput(now)} onChange={(v) => setCustom("to", v)} />
						<span className="flex gap-1">
							{steps.map((s) => (
								<IconButton
									key={s.name}
									size="sm"
									label={`${s.name} ${span === 1 ? "day" : pluralize(span, "day")}`}
									// Not `disabled` at the last one, which would take focus off the button.
									aria-disabled={s.isLast(w) || undefined}
									className="border border-line-strong"
									onClick={() => step(s)}
								>
									<s.icon aria-hidden className="size-4" />
								</IconButton>
							))}
						</span>
					</fieldset>
				) : null}
			</div>

			<div aria-busy={stale || ds !== latest} className={cn("transition-opacity duration-200", stale && "opacity-60")}>
				<h2 className="sr-only">{title}</h2>
				<section aria-label="Totals" className="grid grid-cols-1 gap-4 xs:grid-cols-2 @3xl:grid-cols-4">
					<StatTile
						{...FIGURE.streams}
						value={formatNumber(t.streams)}
						delta={delta(t.streams, p.streams)}
						sub={`${formatAverage(t.streams / days)} a day on average`}
					/>
					<StatTile
						{...FIGURE.time}
						value={formatListening(t.ms)}
						delta={delta(t.ms, p.ms)}
						sub={formatMinutes(t.ms)}
					/>
					<StatTile {...FIGURE.songs} value={formatNumber(t.songs)} />
					<StatTile
						{...FIGURE.artists}
						value={formatNumber(t.artists)}
						sub={t.skipped ? `${pluralize(t.skipped, "skip")} in this period` : undefined}
					/>
				</section>

				{t.plays === 0 ? (
					<EmptyState icon={<CalendarRange />} title="No streams in this period" className="card mt-6">
						Nothing was played{" "}
						{rangeId === "custom"
							? `${isOneDay(deferred) ? "on" : "between"} ${daysOf(deferred, " and ")}`
							: `between ${formatDate(deferred.from, { dateStyle: "medium", timeStyle: "short" })} and ${formatDate(deferred.to, { dateStyle: "medium", timeStyle: "short" })}`}
						. Pick a longer range, or import your
						Spotify history to fill in the past.
					</EmptyState>
				) : (
					<>
						<ChartFrame
							title={`Streams · ${title}`}
							description={`Per ${data.bucket}. A stream is a play of 30 seconds or more, as Spotify counts them.`}
							className="mt-6"
							table={{
								columns: ["When", FIGURE.streams.label, FIGURE.time.label],
								rows: data.series.map((pt) => [
									bucketLabel[data.bucket](pt.t, deferred),
									formatNumber(pt.streams),
									time(pt.ms),
								]),
							}}
						>
							<ColumnChart
								columns={columns}
								label={`Streams per ${data.bucket}, ${title.toLowerCase()}`}
								formatValue={(v) => pluralize(v, "stream")}
								formatShort={formatCompact}
								labelEvery={labelEvery}
								height={220}
							/>
						</ChartFrame>

						<Rankings ds={ds} range={range} rangeLabel={title} now={now} />

						<PlayLog key={rangeKey} ds={ds} window={deferred} range={range} rangeLabel={title} now={now} />
					</>
				)}
			</div>
		</>
	);
}

export default function Streams() {
	const dataset = useHistory((s) => s.dataset);
	const history = useHistoryPhase();
	const arrival = useArrival();

	return (
		<Page title="Streams">
			<PageHeader
				title="Streams"
				description={`How much you've listened over any period. Every play is saved on this device: your imported Spotify history, plus new plays picked up while Statsify is open${IS_DESKTOP ? ` or in the ${IS_MAC ? "menu bar" : "tray"}` : ""}.`}
			>
				<SaveStatus />
			</PageHeader>
			{history.phase === "error" ? (
				<ErrorState error={history.error} onRetry={history.retry} />
			) : history.phase === "loading" ? (
				<HistorySkeleton />
			) : history.phase === "unavailable" ? null : dataset && dataset.ts.length > 0 ? (
				// A day opened from a period starts with its own lists, not the period's filter.
				<StreamsView key={arrival} ds={dataset} />
			) : hasListening(dataset) ? (
				<OnlyPodcasts />
			) : (
				<EmptyState
					icon={<Disc3 />}
					title="No listening history yet"
					className="card"
					action={
						<ButtonLink to="/import" icon={<Upload aria-hidden className="size-4" />}>
							Import your Spotify history
						</ButtonLink>
					}
				>
					New plays are saved automatically while the app runs (Spotify shares your last 50). To see your full past,
					request your data from Spotify and import it.
				</EmptyState>
			)}
		</Page>
	);
}
