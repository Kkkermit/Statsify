import { Award, BookOpen, Headphones, Podcast, Repeat, Timer } from "lucide-react";
import { InstantPlaylist } from "../library/InstantPlaylist";
import type { ReactNode } from "react";
import { findEntity, type EntityRef, type EntityRow } from "../../analytics/entities";
import { dayStart, nextBucket } from "../../analytics/calendar";
import type * as H from "../../analytics/history";
import type { Dataset } from "../../history/dataset";
import { cn } from "../../lib/cn";
import { formatCompact, formatDate, formatListening, formatMinutes, formatNumber, formatPercent, hourLabel, listeningFormat, pluralize, shortListeningFormat, WEEKDAYS_SHORT } from "../../lib/format";
import { BUCKET_LABEL, BUCKET_TICK, inBucket, monthTick } from "../charts/bucketLabels";
import { ChartFrame } from "../charts/ChartFrame";
import { AreaChart, BarList, ColumnChart, SplitBar, StatTile } from "../charts/Charts";
import { FIGURE, playsLead, streamsNote } from "../charts/figures";
import { CalendarHeatmap, WeekHeatmap } from "../charts/Heatmaps";
import { EntityArt } from "../history/EntityArt";
import { dayLead, streakLead } from "../history/playsLink";
import { openEntity } from "../history/sheetStore";
import { Segmented } from "../ui/Controls";
import { Notice } from "../ui/Feedback";
import { Section } from "../ui/Layout";
import { LeadMark, LeadText, type Lead } from "../ui/Lead";
import type { HistoryInsightsData } from "./historyInsightsData";

type OpenEntity = (ref: EntityRef) => void;

const timeIn = (rows: { ms: number }[]) => listeningFormat(Math.max(0, ...rows.map((r) => r.ms)));

export function SummarySection({ s }: { s: H.Summary }) {
	const plays = s.firstTs && s.lastTs ? playsLead(s.firstTs, s.lastTs, "in this period") : null;
	return (
		<>
			<section aria-label="Summary" className="grid grid-cols-2 gap-3 xs:gap-4 @3xl:grid-cols-4">
				<StatTile
					className="col-span-2"
					{...FIGURE.time}
					value={formatListening(s.totalMs)}
					sub={`${formatMinutes(s.totalMs)} · ${pluralize(s.totalMs / 3_600_000, "hour")}`}
					lead={plays}
				/>
				<StatTile {...FIGURE.streams} value={formatCompact(s.streams)} sub={streamsNote(s.plays)} lead={plays} />
				<StatTile
					{...FIGURE.days}
					value={formatNumber(s.activeDays)}
					sub={`${formatListening(s.avgMsPerActiveDay)} on an average day`}
				/>
				<StatTile {...FIGURE.songs} value={formatCompact(s.uniqueTracks)} />
				<StatTile {...FIGURE.artists} value={formatCompact(s.uniqueArtists)} />
				<StatTile
					{...FIGURE.longestStreak}
					value={pluralize(s.longestStreak.days, "day")}
					sub={s.longestStreak.start ? `From ${formatDate(s.longestStreak.start)}` : undefined}
					lead={streakLead(s.longestStreak)}
				/>
				<StatTile
					{...FIGURE.skipRate}
					value={s.skipRate != null ? formatPercent(s.skipRate) : "–"}
					sub={s.skipRate != null ? "Of your extended history" : "Needs extended history"}
				/>
			</section>

			{s.estimatedShare > 0.5 ? (
				<Notice className="mt-4">
					Most plays in this range were logged by the app from “recently played”, so listening time assumes each song
					was played in full.
				</Notice>
			) : null}
		</>
	);
}

/** With little listening the steps are quarters: rounded to one decimal, "0.3, 0.5, 0.8" would look uneven. */
const axisHours = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });

export function ChartsSection({ data, now }: { data: HistoryInsightsData; now: number }) {
	const calendar = data.calendar;
	return (
		<section aria-labelledby="charts-heading" className="mt-8 grid gap-6">
			{/* Without it the headings would jump from the page's h1 to the charts' h3. */}
			<h2 id="charts-heading" className="sr-only">
				Listening patterns
			</h2>
			<ChartFrame
				title="Listening over time"
				description={`Listening time per ${data.bucket}`}
				table={{
					columns: [data.bucket[0].toUpperCase() + data.bucket.slice(1), "Minutes", "Streams"],
					rows: data.series.map((p) => [BUCKET_LABEL[data.bucket](p.t), Math.round(p.ms / 60000), p.plays]),
				}}
			>
				<AreaChart
					label="Listening time over time"
					points={data.series.map((p) => ({ t: p.t, v: p.ms / 3_600_000 }))}
					formatX={BUCKET_LABEL[data.bucket]}
					when={(t) => inBucket(data.bucket, t)}
					formatTick={BUCKET_TICK[data.bucket]}
					formatValue={(v) => formatListening(v * 3_600_000)}
					formatAxis={(v) => (v === 0 ? "0" : `${axisHours.format(v)} h`)}
				/>
			</ChartFrame>

			<ChartFrame
				title="When you listen"
				description="Each square is one hour of the week, added up over the period, in your local time. Hollow squares had no listening."
				table={{
					columns: ["Day", ...Array.from({ length: 24 }, (_, h) => `${hourLabel(h)} (min)`)],
					rows: data.heat.ms.map((row, d) => [WEEKDAYS_SHORT[d], ...row.map((ms) => Math.round(ms / 60000))]),
				}}
			>
				<WeekHeatmap detail={data.heat} label="Listening by day of the week and hour" />
			</ChartFrame>

			{calendar ? (
				<ChartFrame
					title="Listening calendar"
					description="Every day of the period, a column per week. A stronger colour means more listening; hollow squares are days without any. Select a day to see what you played."
					table={{
						columns: ["Date", "Minutes", "Streams"],
						rows: Array.from(calendar.ms, (ms, i) => ({ ms, i }))
							.filter((d) => d.ms > 0)
							.reverse()
							.map(({ ms, i }) => [
								formatDate(dayStart(calendar.firstDay + i), { weekday: "short", day: "numeric", month: "short", year: "numeric" }),
								Math.round(ms / 60000),
								calendar.plays[i],
							]),
					}}
				>
					<CalendarHeatmap days={calendar} label="Listening calendar" now={now} />
				</ChartFrame>
			) : null}
		</section>
	);
}

export function TopListsSection({
	data,
	periodLabel,
	rankBy,
	onRankBy,
	shownBy,
	open,
}: {
	data: HistoryInsightsData;
	periodLabel: string;
	/** What the switch shows. */
	rankBy: H.RankBy;
	onRankBy: (by: H.RankBy) => void;
	/** What the lists are ranked by: `rankBy`, a moment later. */
	shownBy: H.RankBy;
	open: OpenEntity;
}) {
	const rankItems = (rows: EntityRow[], sub: (r: EntityRow) => string) => {
		const time = timeIn(rows);
		return rows.map((r) => ({
			key: r.key,
			label: r.name,
			sublabel: sub(r),
			value: shownBy === "ms" ? r.ms : r.streams,
			display: shownBy === "ms" ? time(r.ms) : pluralize(r.streams, "stream"),
			leading: <EntityArt row={r} />,
			onSelect: () => open(r.ref),
		}));
	};
	return (
		<Section
			id="top"
			title="Your top lists"
			description={periodLabel}
			action={
				<Segmented
					size="sm"
					label="Rank by"
					value={rankBy}
					onChange={onRankBy}
					options={[
						{ value: "ms", label: "Time" },
						{ value: "plays", label: "Streams" },
					]}
				/>
			}
		>
			<div className="grid grid-cols-1 gap-6 @2xl:grid-cols-2 @6xl:grid-cols-3">
				<ChartFrame
					title="Top artists"
					table={{
						columns: ["Artist", "Minutes", "Streams"],
						rows: data.artists.map((a) => [a.name, Math.round(a.ms / 60000), a.streams]),
					}}
				>
					<BarList label="Top artists" items={rankItems(data.artists, (a) => pluralize(a.songs, "song"))} />
				</ChartFrame>
				<ChartFrame
					title="Top tracks"
					table={{
						columns: ["Song", "Artist", "Minutes", "Streams"],
						rows: data.tracks.map((t) => [t.name, t.artist, Math.round(t.ms / 60000), t.streams]),
					}}
				>
					<BarList label="Top tracks" items={rankItems(data.tracks, (t) => t.artist)} />
					<div className="mt-4">
						<InstantPlaylist title="Top tracks" playlistName={`Top songs · ${periodLabel}`} uris={data.playlists.top} />
					</div>
				</ChartFrame>
				<ChartFrame
					title="Top albums"
					// Alone on its row where there are two columns.
					className="@2xl:col-span-2 @6xl:col-span-1"
					table={{
						columns: ["Album", "Minutes", "Streams"],
						rows: data.albums.map((a) => [`${a.name} (${a.artist})`, Math.round(a.ms / 60000), a.streams]),
					}}
				>
					{data.albums.length ? (
						<BarList label="Top albums" items={rankItems(data.albums, (a) => `${a.artist} · ${pluralize(a.songs, "song")}`)} />
					) : (
						<p className="text-sm text-muted">Album names come with the extended streaming history.</p>
					)}
				</ChartFrame>
			</div>
		</Section>
	);
}

/** `art`: a cover, in place of the icon. */
function RecordCard({ icon, art, label, value, sub, lead }: { icon: ReactNode; art?: ReactNode; label: string; value: string; sub: string; lead?: Lead | null }) {
	return (
		<div className="card card-interactive relative p-5">
			{art ?? (
				<span
					aria-hidden
					className="grid size-10 place-items-center rounded-xl bg-accent-soft text-accent-text [&_svg]:size-5"
				>
					{icon}
				</span>
			)}
			<p className="mt-4 text-sm text-muted">
				{label}
				{lead ? <LeadMark /> : null}
			</p>
			<p className={cn("mt-1 text-2xl font-extrabold tracking-tight", !lead && "truncate")}>
				{lead ? (
					<LeadText lead={lead} className="block truncate">
						{value}
					</LeadText>
				) : (
					value
				)}
			</p>
			<p className="mt-1 line-clamp-2 text-sm text-muted">{sub}</p>
		</div>
	);
}

export function RecordsSection({ data, ds, open }: { data: Pick<HistoryInsightsData, "records">; ds: Dataset; open: OpenEntity }) {
	const r = data.records;
	const song = r.obsession && ds.tracks[r.obsession.track];
	return (
		<Section id="records" title="Records" description="Your personal bests in this period">
			<div className="grid grid-cols-1 gap-4 sm:grid-cols-2 @4xl:grid-cols-4">
				<RecordCard
					icon={<Award />}
					label="Biggest day"
					value={r.biggestDay ? formatListening(r.biggestDay.ms) : "–"}
					sub={r.biggestDay ? formatDate(r.biggestDay.date, { dateStyle: "full" }) : ""}
					lead={r.biggestDay && dayLead(r.biggestDay.date)}
				/>
				<RecordCard
					icon={<Timer />}
					label="Longest session"
					value={r.longestSession ? formatListening(r.longestSession.ms) : "–"}
					sub={r.longestSession ? `${pluralize(r.longestSession.plays, "stream")} on ${formatDate(r.longestSession.start)}` : ""}
					lead={r.longestSession && dayLead(r.longestSession.start, r.longestSession.end)}
				/>
				<RecordCard
					icon={<Repeat />}
					art={r.obsession && song ? <EntityArt row={{ ref: { kind: "track", track: r.obsession.track }, uri: song.u, image: song.i ?? null, name: song.n }} /> : undefined}
					label="Biggest obsession"
					value={r.obsession ? `${r.obsession.plays}× in a day` : "–"}
					sub={r.obsession ? `${r.obsession.name} · ${r.obsession.artist}` : ""}
					lead={r.obsession && { onSelect: () => open({ kind: "track", track: r.obsession!.track }), hint: `your stats for ${r.obsession.name}` }}
				/>
				<RecordCard
					icon={<Headphones />}
					label="Sessions"
					value={formatNumber(r.sessions)}
					sub={`Average ${formatListening(r.avgSessionMs)}`}
				/>
			</div>
		</Section>
	);
}

const regionNames =
	typeof Intl !== "undefined" && "DisplayNames" in Intl ? new Intl.DisplayNames(undefined, { type: "region" }) : null;
function countryName(code: string): string {
	try {
		return regionNames?.of(code) ?? code;
	} catch {
		return code;
	}
}

export function HabitsSection({ data }: { data: HistoryInsightsData }) {
	const { habits } = data;
	const hasDetail = habits.detailed > 0;
	const [deviceTime, countryTime] = [timeIn(data.platforms), timeIn(data.countries)];
	return (
		<Section id="habits" title="Listening habits">
			<div className="grid grid-cols-1 gap-6 @2xl:grid-cols-2">
				<ChartFrame title="How you listen" description={hasDetail ? "From plays with full details" : undefined}>
					{hasDetail ? (
						<div className="space-y-6">
							<SplitBar
								label="How plays ended"
								parts={[
									{ label: "Played to the end", value: habits.toEnd, tone: "accent" },
									{ label: "Stopped partway", value: habits.partway, tone: "half" },
									{ label: "Skipped", value: habits.skipped, tone: "muted" },
								]}
							/>
							<SplitBar
								label="Shuffle vs in order"
								parts={[
									{ label: "Shuffle", value: habits.shuffle, tone: "accent" },
									{ label: "In order", value: habits.detailed - habits.shuffle, tone: "muted" },
								]}
							/>
							<SplitBar
								label="Online vs offline"
								parts={[
									{ label: "Online", value: habits.detailed - habits.offline, tone: "accent" },
									{ label: "Offline", value: habits.offline, tone: "muted" },
								]}
							/>
						</div>
					) : (
						<p className="text-sm text-muted">
							Skip, shuffle and offline data come with the extended streaming history export.
						</p>
					)}
				</ChartFrame>
				<ChartFrame
					title="By day of week"
					table={{
						columns: ["Day", "Minutes"],
						rows: data.weekdays.map((ms, d) => [WEEKDAYS_SHORT[d], Math.round(ms / 60000)]),
					}}
				>
					<ColumnChart
						label="Listening by day of week"
						formatValue={listeningFormat(Math.max(...data.weekdays))}
						formatShort={shortListeningFormat(Math.max(...data.weekdays))}
						columns={data.weekdays.map((ms, d) => ({
							key: WEEKDAYS_SHORT[d],
							label: WEEKDAYS_SHORT[d],
							value: ms,
							tooltip: WEEKDAYS_SHORT[d],
						}))}
					/>
				</ChartFrame>
				{data.platforms.length ? (
					<ChartFrame
						title="Devices"
						table={{
							columns: ["Device", "Minutes", "Streams"],
							rows: data.platforms.map((p) => [p.name, Math.round(p.ms / 60000), p.plays]),
						}}
					>
						<BarList
							label="Listening by device"
							items={data.platforms.map((p) => ({
								key: p.name,
								label: p.name,
								value: p.ms,
								display: deviceTime(p.ms),
							}))}
						/>
					</ChartFrame>
				) : null}
				{data.countries.length ? (
					<ChartFrame
						title="Countries"
						table={{
							columns: ["Country", "Minutes", "Streams"],
							rows: data.countries.map((c) => [countryName(c.name), Math.round(c.ms / 60000), c.plays]),
						}}
					>
						<BarList
							label="Listening by country"
							items={data.countries
								.slice(0, 8)
								.map((c) => ({
									key: c.name,
									label: countryName(c.name),
									value: c.ms,
									display: countryTime(c.ms),
								}))}
						/>
					</ChartFrame>
				) : null}
			</div>
		</Section>
	);
}

/** What the chart has room for: longer periods show their latest. */
const DISCOVERY_MONTHS = 24;

export function DiscoverySection({ data, now }: { data: Pick<HistoryInsightsData, "discovery">; now: number }) {
	const all = data.discovery;
	const points = all.slice(-DISCOVERY_MONTHS);
	return (
		<Section id="discovery" title="Discovery" description="New artists you heard for the first time each month">
			<ChartFrame
				title="New artists per month"
				description={all.length > points.length ? `The last ${DISCOVERY_MONTHS} months of the period` : undefined}
				table={{
					columns: ["Month", "New artists", "New songs"],
					rows: points.map((d) => [
						formatDate(d.t, { month: "short", year: "numeric" }),
						d.newArtists,
						d.newTracks,
					]),
				}}
			>
				{points.some((d) => d.newArtists > 0) ? (
					<ColumnChart
						label="New artists per month"
						formatValue={(v) => pluralize(v, "new artist")}
						formatShort={formatNumber}
						labelEvery={Math.max(1, Math.ceil(points.length / 8))}
						columns={points.map((d) => ({
							key: String(d.t),
							// With the year: "Nov" could come twice.
							label: monthTick(d.t),
							value: d.newArtists,
							tooltip: formatDate(d.t, { month: "long", year: "numeric" }),
							soFar: nextBucket(d.t, "month") > now,
						}))}
					/>
				) : (
					<p className="text-sm text-muted">{all.length > points.length ? "No new artists in these months." : "No new artists in this period."}</p>
				)}
			</ChartFrame>
		</Section>
	);
}

interface TrackLine {
	key: string;
	title: string;
	sub: string;
	meta: ReactNode;
	art: Pick<EntityRow, "ref" | "uri" | "image" | "name">;
	onSelect: () => void;
}

function TrackLines({ rows, empty }: { rows: TrackLine[]; empty: string }) {
	if (!rows.length) return <p className="text-sm text-muted">{empty}</p>;
	return (
		<ul className="divide-y divide-line">
			{rows.map((r) => (
				<li key={r.key}>
					<button type="button" onClick={r.onSelect} className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-surface-2 focus-visible:bg-surface-2">
						<EntityArt row={r.art} />
						<span className="min-w-0 flex-1">
							{/* Wraps: beside the figures a phone leaves a name little room. */}
							<span className="line-clamp-2 text-sm font-semibold break-words">{r.title}</span>
							<span className="block truncate text-xs text-muted">{r.sub}</span>
						</span>
						<span className="shrink-0 text-right text-xs text-subtle tabular-nums">{r.meta}</span>
					</button>
				</li>
			))}
		</ul>
	);
}

function trackArt(ds: Dataset, t: H.RankedTrack): TrackLine["art"] {
	return { ref: { kind: "track", track: t.index }, uri: t.uri, image: ds.tracks[t.index]?.i ?? null, name: t.name };
}

export function LongTailSection({ data, ds, open, periodLabel }: { data: HistoryInsightsData; ds: Dataset; open: OpenEntity; periodLabel: string }) {
	return (
		<Section id="long-tail" title="Least played & forgotten" description="The other end of the charts">
			<div className="grid grid-cols-1 gap-6 @2xl:grid-cols-2">
				<ChartFrame
					title="Played just once"
					description={`Songs you played once in this period, latest first${data.oneHitArtists ? ` · ${pluralize(data.oneHitArtists, "artist")} heard just once` : ""}`}
				>
					<TrackLines
						rows={data.least.map((t) => ({
							key: `${t.index}`,
							title: t.name,
							sub: t.artist,
							meta: formatDate(t.lastTs),
							art: trackArt(ds, t),
							onSelect: () => open({ kind: "track", track: t.index }),
						}))}
						empty="Everything here has more than one stream."
					/>
				</ChartFrame>
				<ChartFrame title="Forgotten favourites" description="Played a lot, but not in the last 4 months">
					<TrackLines
						rows={data.forgotten.map((t) => ({
							key: `${t.index}`,
							title: t.name,
							sub: t.artist,
							// On two lines, so a phone keeps room for the song's name.
							meta: (
								<>
									<span className="block">{pluralize(t.plays, "stream")}</span>
									<span className="block">last {formatDate(t.lastTs)}</span>
								</>
							),
							art: trackArt(ds, t),
							// Picked from the whole history, so it opens without the period.
							onSelect: () => openEntity({ ref: { kind: "track", track: t.index } }),
						}))}
						empty="No forgotten favourites. You're loyal!"
					/>
					{data.forgotten.length ? (
						<div className="mt-4">
							<InstantPlaylist title="Forgotten favourites" playlistName="Forgotten favourites" uris={data.playlists.forgotten} />
						</div>
					) : null}
				</ChartFrame>
				{data.skips.length ? (
					<ChartFrame
						title="Most skipped"
						description="Songs you skip most often, of those played at least 4 times"
						className="@2xl:col-span-2"
					>
						<BarList
							label="Most skipped songs"
							items={data.skips
								.slice(0, 8)
								.map((t) => {
									const ref = findEntity(ds, "track", t.name, t.artist);
									return {
										key: `${t.name}${t.artist}`,
										label: t.name,
										sublabel: t.artist,
										value: t.rate,
										display: `${formatPercent(t.rate)} of ${pluralize(t.plays, "play")}`,
										leading: ref?.kind === "track" ? <EntityArt row={{ ref, uri: ds.tracks[ref.track].u, image: ds.tracks[ref.track].i ?? null, name: t.name }} /> : undefined,
										onSelect: ref ? () => open(ref) : undefined,
									};
								})}
							max={1}
						/>
						<div className="mt-4">
							<InstantPlaylist title="Most skipped" playlistName={`Most skipped · ${periodLabel}`} uris={data.playlists.skipped} />
						</div>
					</ChartFrame>
				) : null}
			</div>
		</Section>
	);
}

export function YearsSection({ data, podcastMs }: { data: Pick<HistoryInsightsData, "years">; podcastMs: number }) {
	const { years } = data;
	const time = timeIn(years);
	return (
		<Section id="years" title="Year by year">
			<ChartFrame
				title="Listening per year"
				table={{
					columns: ["Year", "Hours", "Streams"],
					rows: years.map((y) => [y.year, Math.round(y.ms / 3_600_000), y.plays]),
				}}
			>
				<BarList
					label="Listening per year"
					ranked={false}
					items={[...years]
						.reverse()
						.map((y) => ({
							key: String(y.year),
							label: String(y.year),
							sublabel: pluralize(y.plays, "stream", formatCompact),
							value: y.ms,
							display: time(y.ms),
							href: `/insights?period=y${y.year}`,
						}))}
				/>
			</ChartFrame>
			{podcastMs > 0 ? (
				<p className="mt-3 text-sm text-subtle">
					Plus {formatListening(podcastMs)} of podcasts and audiobooks (not counted above).
				</p>
			) : null}
		</Section>
	);
}

export function PodcastsSection({ podcasts, periodLabel }: { podcasts: H.PodcastSummary; periodLabel: string }) {
	const time = timeIn(podcasts.shows);
	return (
		<Section id="podcasts" title="Podcasts & audiobooks" description={`${periodLabel}. Kept apart from your music stats.`}>
			<div className="grid grid-cols-1 gap-4 xs:grid-cols-3">
				<StatTile {...FIGURE.time} value={formatListening(podcasts.ms)} sub={formatMinutes(podcasts.ms)} />
				<StatTile label="Episodes and chapters" icon={<Headphones />} value={formatCompact(podcasts.plays)} />
				<StatTile
					label="Shows and books"
					icon={<BookOpen />}
					value={formatNumber(podcasts.shows.length)}
					sub={podcasts.audiobookMs ? `${formatListening(podcasts.audiobookMs)} of audiobooks` : undefined}
				/>
			</div>
			<ChartFrame
				title="Top shows"
				className="mt-6"
				table={{ columns: ["Show", "Type", "Minutes", "Plays", "Last played"], rows: podcasts.shows.map((sh) => [sh.name, sh.kind === "audiobook" ? "Audiobook" : "Podcast", Math.round(sh.ms / 60000), sh.plays, formatDate(sh.lastTs)]) }}
			>
				<BarList
					label="Top shows"
					items={podcasts.shows.slice(0, 10).map((sh) => ({
						key: `${sh.kind}${sh.name}`,
						label: sh.name,
						sublabel: `${sh.kind === "audiobook" ? "Audiobook" : "Podcast"} · ${pluralize(sh.plays, sh.kind === "audiobook" ? "chapter" : "episode")} · last ${formatDate(sh.lastTs)}`,
						value: sh.ms,
						display: time(sh.ms),
						leading: (
							<span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-md bg-surface-3 text-accent-text">
								{sh.kind === "audiobook" ? <BookOpen className="size-4" /> : <Podcast className="size-4" />}
							</span>
						),
					}))}
				/>
			</ChartFrame>
		</Section>
	);
}
