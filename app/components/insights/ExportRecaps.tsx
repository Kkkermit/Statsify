/** Spotify's own recaps on Insights' Spotify data tab: Wrapped, year by year, and Sound Capsule's months. */
import { CalendarHeart, Clock3, Mic2, Music2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { withName } from "../../accountData/insights";
import type { CapsuleMonth, RecapEntry, Wrapped } from "../../accountData/types";
import { formatDate, formatListening, formatNumber, pluralize } from "../../lib/format";
import { useLinkNames } from "../../media/art";
import { monthTick } from "../charts/bucketLabels";
import { ChartFrame } from "../charts/ChartFrame";
import { BarList, ColumnChart, StatTile } from "../charts/Charts";
import { MoreRows } from "../history/MoreRows";
import { dayLead } from "../history/playsLink";
import { LinkArt } from "../history/SongRows";
import { Segmented, Select } from "../ui/Controls";
import { Section } from "../ui/Layout";
import { Cards } from "./Cards";
import type { ExportInsightsData } from "./exportInsightsData";
import { monthName, tileGrid, useOpen } from "./exportShared";

type RecapKind = "song" | "artist" | "genre";

/** A recap's top songs, artists or genres; one that came as a link alone is named by the history, or asked for. */
function RecapList({
	title,
	kind,
	entries,
	data,
}: {
	title: string;
	kind: RecapKind;
	entries: RecapEntry[];
	data: ExportInsightsData;
}) {
	return (
		<ChartFrame title={title}>
			<MoreRows count={entries.length} first={5} step={10} what={title.toLowerCase()}>
				{(shown) => (
					<RecapBars
						title={title}
						kind={kind}
						entries={entries.slice(0, shown)}
						most={Math.max(0, ...entries.map((e) => e.streams ?? 0)) || undefined}
						data={data}
					/>
				)}
			</MoreRows>
		</ChartFrame>
	);
}

function RecapBars({
	title,
	kind,
	entries,
	most,
	data,
}: {
	title: string;
	kind: RecapKind;
	entries: RecapEntry[];
	/** The scale stays the same as more rows show. */
	most?: number;
	data: ExportInsightsData;
}) {
	const open = useOpen();
	const known = entries.map((e) => withName(e, data.names));
	const found = useLinkNames(known.flatMap((e) => (e.name === null && e.uri ? e.uri : [])));
	return (
		<BarList
			label={title}
			max={most}
			items={known.map((e, i) => {
				const asked = e.name === null && e.uri ? found.get(e.uri) : undefined;
				const name = e.name ?? asked?.name;
				const artist = e.artist ?? asked?.artist ?? null;
				const { uri } = e;
				return {
					key: `${uri ?? name ?? ""}${i}`,
					label: name ?? (asked === null ? `Couldn't look up this ${kind}` : "Looking up its name…"),
					sublabel: kind === "song" ? (artist ?? undefined) : undefined,
					value: e.streams ?? undefined,
					display: e.streams !== null ? pluralize(e.streams, "play") : e.ms !== null ? formatListening(e.ms) : "",
					leading:
						kind === "genre" ? undefined : <LinkArt uri={uri} artist={kind === "artist" ? (name ?? "") : undefined} />,
					onSelect:
						!name || kind === "genre"
							? undefined
							: () => (kind === "song" ? open.song({ name, artist, uri }) : open.artist({ name, uri })),
				};
			})}
		/>
	);
}

function RecapLists({
	recap: { topSongs, topArtists },
	genres,
	data,
}: {
	recap: Pick<CapsuleMonth, "topSongs" | "topArtists">;
	genres: ReactNode;
	data: ExportInsightsData;
}) {
	return (
		<Cards>
			{topSongs.length ? <RecapList title="Top songs" kind="song" entries={topSongs} data={data} /> : null}
			{topArtists.length ? <RecapList title="Top artists" kind="artist" entries={topArtists} data={data} /> : null}
			{genres}
		</Cards>
	);
}

/** Spotify's minutes for a year beside the history's, and why the two differ. */
function wrappedAndHistory({ year, ms }: Wrapped, { years, coverage, now }: ExportInsightsData): string | null {
	const history = years.get(year);
	if (!history || ms === null) return null;
	const soFar = year === new Date(now).getFullYear() ? " so far" : "";
	const words = `Your listening history has ${pluralize(history.ms / 60_000, "minute")} for ${year}${soFar}`;
	const monthOf = (t: number) => formatDate(t, { month: "long" });
	const to = new Date(coverage?.to ?? now);
	const partly = [
		history.from === null ? null : `starts in ${monthOf(history.from)}`,
		// Up to December, it has all that Wrapped counts.
		coverage?.to && to.getFullYear() === year && to.getMonth() < 11
			? `was imported up to ${monthOf(coverage.to)}`
			: null,
	].filter(Boolean);
	if (partly.length) return `${words}: it ${partly.join(" and ")}.`;
	return history.ms > ms ? `${words}. Wrapped stops counting weeks before the year ends.` : `${words}.`;
}

export function WrappedSection({ data }: { data: ExportInsightsData }) {
	const years = data.wrapped;
	const [chosen, setChosen] = useState<number | null>(null);
	const recap = years.find((w) => w.year === chosen) ?? years[0];
	if (!recap) return null;
	const { topDay } = recap;
	const [, month, day] = topDay?.day.split("-").map(Number) ?? [];
	const topTime = new Date(recap.year, month - 1, day).getTime();
	const covered = data.coverage && topTime >= data.coverage.from && topTime <= (data.coverage.to ?? Infinity);
	const tiles = [
		recap.ms !== null && {
			label: "Minutes",
			icon: <Clock3 />,
			value: formatNumber(recap.ms / 60_000),
			sub: formatListening(recap.ms),
		},
		recap.songs !== null && { label: "Different songs", icon: <Music2 />, value: formatNumber(recap.songs) },
		recap.artists !== null && {
			label: "Different artists",
			icon: <Mic2 />,
			value: formatNumber(recap.artists),
			sub: recap.genres ? `In ${pluralize(recap.genres, "genre")}` : undefined,
		},
		topDay && {
			label: "Top day",
			icon: <CalendarHeart />,
			value: formatDate(topTime, { day: "numeric", month: "short" }),
			sub: topDay.ms !== null ? formatListening(topDay.ms) : undefined,
			lead: covered ? dayLead(topTime) : null,
		},
	].filter((t) => t !== false && t !== null);
	const compared = wrappedAndHistory(recap, data);
	return (
		<Section
			id="wrapped"
			title={`Wrapped ${recap.year}`}
			description="Your year as Spotify counted it"
			action={
				years.length > 1 ? (
					<Segmented
						size="sm"
						label="Wrapped year"
						value={String(recap.year)}
						onChange={(y) => setChosen(Number(y))}
						options={years.map((w) => ({ value: String(w.year), label: String(w.year) }))}
					/>
				) : null
			}
		>
			{tiles.length ? (
				<div className={tileGrid(tiles.length)}>
					{tiles.map((t) => (
						<StatTile key={t.label} {...t} />
					))}
				</div>
			) : null}
			{compared ? <p className="mt-3 text-sm text-muted">{compared}</p> : null}
			{/* Another year starts its lists afresh. */}
			<div key={recap.year} className="mt-6 empty:hidden">
				<RecapLists
					recap={recap}
					data={data}
					genres={
						recap.topGenres.length ? (
							<ChartFrame title="Top genres">
								{/* Names alone: Wrapped doesn't say how much of each. */}
								<ol aria-label="Top genres" className="flex flex-wrap gap-2">
									{recap.topGenres.map((name, i) => (
										<li
											key={name}
											className="flex max-w-full gap-2 rounded-full bg-surface-2 px-3 py-1.5 text-sm font-semibold"
										>
											<span className="text-subtle tabular-nums">{i + 1}</span>
											<span className="min-w-0 truncate">{name}</span>
										</li>
									))}
								</ol>
							</ChartFrame>
						) : null
					}
				/>
			</div>
		</Section>
	);
}

/** Months the chart has room for; with more kept it shows the latest. */
const CAPSULE_MONTHS = 24;

const monthStart = (month: string) => new Date(Number(month.slice(0, 4)), Number(month.slice(5)) - 1, 1).getTime();

export function SoundCapsuleSection({ data }: { data: ExportInsightsData }) {
	const [chosen, setChosen] = useState<string | null>(null);
	const tops = data.months.filter((m) => m.topSongs.length || m.topArtists.length || m.topGenres.length);
	const month = tops.find((m) => m.month === chosen) ?? tops.at(0);
	if (!data.months.length) return null;
	const all = data.months.filter((m) => m.ms !== null);
	const timed = all.slice(0, CAPSULE_MONTHS).reverse();
	return (
		<Section id="sound-capsule" title="Sound Capsule" description="Spotify's monthly recaps of your listening">
			{timed.length ? (
				<ChartFrame
					title="Minutes per month"
					description={all.length > CAPSULE_MONTHS ? `The last ${CAPSULE_MONTHS} months` : undefined}
					table={{
						columns: ["Month", "Minutes", "Plays"],
						rows: timed.map((m) => [
							monthName(monthStart(m.month)),
							Math.round((m.ms ?? 0) / 60_000),
							m.streams ?? "–",
						]),
					}}
				>
					<ColumnChart
						label="Minutes per month"
						formatValue={(v) => `${formatNumber(v)} min`}
						columns={timed.map((m) => ({
							key: m.month,
							label: monthTick(monthStart(m.month)),
							value: Math.round((m.ms ?? 0) / 60_000),
							tooltip: monthName(monthStart(m.month)),
							highlight: m === month,
						}))}
					/>
				</ChartFrame>
			) : null}
			{month ? (
				<>
					<div className="mt-6 mb-4 flex flex-wrap items-center justify-between gap-3 first:mt-0">
						<h3 className="text-lg font-bold">Top of the month</h3>
						<Select
							label="Month"
							value={month.month}
							onChange={setChosen}
							options={tops.map((m) => ({ value: m.month, label: monthName(monthStart(m.month)) }))}
						/>
					</div>
					<RecapLists
						key={month.month}
						recap={month}
						data={data}
						genres={
							month.topGenres.length ? (
								<RecapList title="Top genres" kind="genre" entries={month.topGenres} data={data} />
							) : null
						}
					/>
				</>
			) : null}
		</Section>
	);
}
