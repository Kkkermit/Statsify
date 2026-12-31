/** Sound Capsule: Spotify's recaps of the last weeks or months, and what it pointed out about them. */
import { AudioLines, ListMusic, Sparkles } from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { momentKey } from "../../accountData/parts";
import type { Capsule, Moment, MomentKind } from "../../accountData/types";
import type { EntityKind } from "../../analytics/entities";
import { useBackState } from "../../lib/backState";
import { formatListening, formatNumber, formatPercent, pluralize, shortListeningFormat } from "../../lib/format";
import { BUCKET_LABEL, BUCKET_TICK } from "../charts/bucketLabels";
import { ChartFrame } from "../charts/ChartFrame";
import { ColumnChart } from "../charts/Charts";
import { FIGURE } from "../charts/figures";
import { EntityArt } from "../history/EntityArt";
import { MoreRows } from "../history/MoreRows";
import { openEntity } from "../history/sheetStore";
import { Segmented, Select } from "../ui/Controls";
import { Section } from "../ui/Layout";
import { CardRow } from "./CardRow";
import type { ExportInsightsData } from "./exportInsightsData";
import { RecapList } from "./ExportRecapLists";
import { dayStart } from "./exportShared";

type Every = "week" | "month";
interface Period {
	id: string;
	from: number;
	to: number;
	/** "Week of 14 Dec 2026", "December 2026". */
	name: string;
	recap: Capsule;
}

/** What the charts have room for: the latest of them show. */
const CHARTED = 24;

/** "2026-12", or a week's Monday, by the clock here. */
function periodOf(id: string, every: Every, recap: Capsule): Period {
	const from = dayStart(id);
	const start = new Date(from);
	const to = every === "week" ? dayStart(id, 7) : new Date(start.getFullYear(), start.getMonth() + 1, 1).getTime();
	return { id, from, to, name: BUCKET_LABEL[every](from), recap };
}

const has = ({ topSongs, topArtists, topGenres }: Capsule) =>
	topSongs.length + topArtists.length + topGenres.length > 0;

export function SoundCapsuleSection({ data }: { data: ExportInsightsData }) {
	const { months, weeks, moments } = data;
	const all = useMemo(
		() => ({
			week: weeks.map((w) => periodOf(w.week, "week", w)),
			month: months.map((m) => periodOf(m.month, "month", m)),
		}),
		[weeks, months],
	);
	const [asked, setAsked] = useBackState<Every | null>("capsule-by", null);
	const every = asked && all[asked].length ? asked : weeks.length ? "week" : "month";
	const periods = all[every];
	if (!periods.length && !moments.length) return null;
	return (
		<Section
			id="sound-capsule"
			title="Sound Capsule"
			description="Spotify's own look at your last weeks and months"
			action={
				weeks.length && months.length ? (
					<Segmented
						size="sm"
						label="Recaps by"
						value={every}
						onChange={setAsked}
						options={[
							{ value: "week", label: "Weeks" },
							{ value: "month", label: "Months" },
						]}
					/>
				) : null
			}
		>
			<div className="grid grid-cols-1 gap-6">
				{periods.length ? <Periods key={every} every={every} periods={periods} data={data} /> : null}
				{moments.length ? <Moments data={data} /> : null}
			</div>
		</Section>
	);
}

function Periods({ every, periods, data }: { every: Every; periods: Period[]; data: ExportInsightsData }) {
	const { recapsAt } = data;
	const [chosen, setChosen] = useBackState<string | null>(`capsule-${every}`, null);
	const tops = periods.filter((p) => has(p.recap));
	// The one the export was made in has only just begun.
	const latest = tops.find((p) => p.to <= recapsAt) ?? tops.at(0);
	const period = tops.find((p) => p.id === chosen) ?? latest;
	const label = (p: Period) => (p.to > recapsAt ? `${p.name}, so far` : p.name);

	const timed = periods.filter((p) => p.recap.ms !== null);
	const charted = timed.slice(0, CHARTED).reverse();
	const counted = charted.some((p) => p.recap.streams !== null);
	const minutes = ({ recap }: Period) => Math.round((recap.ms ?? 0) / 60_000);
	const lists = period && { data, range: { from: period.from, to: period.to, label: period.name } };
	return (
		<>
			{charted.length ? (
				<ChartFrame
					title={`${FIGURE.time.label} per ${every}`}
					description={timed.length > CHARTED ? `The last ${CHARTED} ${every}s` : undefined}
					table={{
						columns: [every === "week" ? "Week" : "Month", "Minutes", ...(counted ? [FIGURE.streams.label] : [])],
						rows: charted.map((p) => [label(p), minutes(p), ...(counted ? [p.recap.streams ?? "–"] : [])]),
					}}
				>
					<ColumnChart
						label={`${FIGURE.time.label} per ${every}`}
						formatValue={(v) => `${formatNumber(v)} min`}
						formatShort={(v) => shortListeningFormat(Math.max(...charted.map(minutes)) * 60_000)(v * 60_000)}
						columns={charted.map((p) => ({
							key: p.id,
							label: BUCKET_TICK[every](p.from),
							value: minutes(p),
							tooltip: p.name,
							highlight: p === period,
							soFar: p.to > recapsAt,
						}))}
					/>
				</ChartFrame>
			) : null}
			{period && lists ? (
				<div>
					<div className="mb-4 flex flex-wrap items-center justify-between gap-3">
						<h3 className="text-lg font-bold">Top of the {every}</h3>
						{tops.length > 1 ? (
							<Select
								label={every === "week" ? "Week" : "Month"}
								value={period.id}
								onChange={setChosen}
								options={tops.map((p) => ({ value: p.id, label: label(p) }))}
							/>
						) : (
							<p className="text-sm text-muted">{label(period)}</p>
						)}
					</div>
					{/* By key, so another period's lists start short again. */}
					<CardRow key={period.id}>
						{period.recap.topSongs.length ? (
							<RecapList title="Top songs" kind="song" entries={period.recap.topSongs} {...lists} />
						) : null}
						{period.recap.topArtists.length ? (
							<RecapList title="Top artists" kind="artist" entries={period.recap.topArtists} {...lists} />
						) : null}
						{period.recap.topGenres.length ? (
							<RecapList title="Top genres" kind="genre" entries={period.recap.topGenres} {...lists} />
						) : null}
					</CardRow>
				</div>
			) : null}
		</>
	);
}

const countries = new Intl.DisplayNames("en-GB", { type: "region" });
/** " (United Kingdom)": in a sentence some countries would need "the". */
function inBrackets(code: string | null): string {
	try {
		return code ? ` (${countries.of(code)})` : "";
	} catch {
		return "";
	}
}

/** "A", "A and B", "A, B and C". */
const list = new Intl.ListFormat("en-GB", { type: "conjunction" });

interface MomentText {
	title: string;
	detail: string | null;
}

const MOMENT: Record<MomentKind, (m: Moment, names: string[]) => MomentText> = {
	milestone: ({ value }, names) => {
		const time = value === null ? "A lot" : formatListening(value);
		return names.length === 1
			? { title: `${time} of ${names[0]}`, detail: null }
			: { title: `${time} in one week`, detail: `Most of it ${list.format(names.slice(0, 3))}` };
	},
	time: ({ about, of }) => {
		const [first, ...others] = about.map((a) => (a.ms === null ? a.name : `${a.name} (${formatListening(a.ms)})`));
		const what = of ? `Your longest played ${of} that week` : "Where most of your week went";
		const { name, ms } = about[0];
		return {
			title: ms === null ? first : `${formatListening(ms)} of ${name}`,
			detail: others.length ? `${what}, then ${list.format(others)}` : what,
		};
	},
	repeat: ({ value }, names) => ({
		title: `${names[0]} on repeat`,
		detail: value === null ? null : `${pluralize(value, "stream")} that week`,
	}),
	share: ({ value }, names) => ({
		title: names[0],
		detail: value === null ? "A lot of your week" : `${formatPercent(value / 100)} of what you played that week`,
	}),
	early: ({ value, country }, names) => ({
		title: `Early to ${names[0]}`,
		detail:
			value === null
				? "You were one of the first to play it"
				: `You were listener number ${formatNumber(value)}${inBrackets(country)}`,
	}),
	streak: ({ value }, names) => ({
		title: value === null ? `${names[0]}, day after day` : `${names[0]}, ${pluralize(value, "day")} in a row`,
		detail: null,
	}),
	pair: (_, names) => ({ title: list.format(names), detail: "An unlikely pair for one week" }),
	standout: ({ value, usual, country }, names) => ({
		title: `Far more ${names[0]} than most`,
		detail:
			value === null
				? null
				: `${formatListening(value)} that week${
						usual === null ? "" : `, when the average was ${formatListening(usual)}${inBrackets(country)}`
					}`,
	}),
};

/** What Spotify's names can be of, likeliest first. */
const KINDS: Record<MomentKind, EntityKind[]> = {
	milestone: ["artist", "track"],
	time: ["album"],
	repeat: ["track"],
	// Playlists, which the history doesn't know.
	share: [],
	early: ["track"],
	streak: ["track", "artist"],
	pair: ["artist", "track"],
	standout: ["artist"],
};

function Moments({ data }: { data: ExportInsightsData }) {
	const { moments } = data;
	return (
		<ChartFrame title="Highlights" description="What Spotify thought was worth pointing out">
			<MoreRows count={moments.length} first={6} step={12} what="highlights">
				{(shown) => (
					<ul aria-label="Highlights" className="-mx-2 grid grid-cols-1 gap-x-6 gap-y-1 @3xl:grid-cols-2">
						{moments.slice(0, shown).map((m) => (
							<MomentRow key={momentKey(m)} moment={m} data={data} />
						))}
					</ul>
				)}
			</MoreRows>
		</ChartFrame>
	);
}

function MomentRow({ moment, data }: { moment: Moment; data: ExportInsightsData }) {
	const { kind, about, day, of } = moment;
	// Its week, which ends on `day`.
	const range = { from: dayStart(day, -6), to: dayStart(day, 1) };
	// A mood isn't in the history. Nor is a playlist, which a milestone about one thing is of.
	const unknown = (kind === "time" && of !== "album") || (kind === "milestone" && about.length === 1);
	const found = unknown ? null : data.find(about[0].name, KINDS[kind], range);
	const { title, detail } = MOMENT[kind](
		moment,
		about.map((a) => a.name),
	);
	const icon: ReactNode =
		kind === "time" ? <AudioLines /> : kind === "share" || kind === "milestone" ? <ListMusic /> : <Sparkles />;
	const content = (
		<>
			{found ? (
				<EntityArt row={found} size={48} className="size-12 rounded-md" />
			) : (
				<span
					aria-hidden
					className="grid size-12 shrink-0 place-items-center rounded-md bg-surface-3 text-muted [&_svg]:size-5"
				>
					{icon}
				</span>
			)}
			<span className="min-w-0 flex-1">
				<span className="line-clamp-2 text-sm font-semibold break-words text-fg">{title}</span>
				{detail ? <span className="line-clamp-3 text-sm break-words text-muted">{detail}</span> : null}
				<span className="block text-xs text-subtle">{BUCKET_LABEL.week(range.from)}</span>
			</span>
		</>
	);
	return (
		<li>
			{found ? (
				<button
					type="button"
					onClick={() => openEntity({ ref: found.ref, range, rangeLabel: BUCKET_LABEL.week(range.from) })}
					className="flex w-full items-start gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-surface-2 focus-visible:bg-surface-2"
				>
					{content}
				</button>
			) : (
				<div className="flex items-start gap-3 px-2 py-2">{content}</div>
			)}
		</li>
	);
}
