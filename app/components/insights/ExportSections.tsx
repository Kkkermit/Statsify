/** The sections of Insights' Spotify data tab: each from a part kept from the export, or null without anything to show. */
import {
	CalendarHeart,
	Clock3,
	ExternalLink,
	Heart,
	History,
	ListMusic,
	Mic2,
	MousePointerClick,
	Music2,
	Search,
	Star,
	Upload,
	Users,
} from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { coveredPeriod, unplayed, withName, type GroupId, type ShelfSong } from "../../accountData/insights";
import type { CapsuleMonth, DatedText, ExportedPlaylist, RecapEntry, SavedSong, Wrapped } from "../../accountData/types";
import { findEntity, findTrack } from "../../analytics/entities";
import { useHistory } from "../../history/store";
import { cn } from "../../lib/cn";
import { SPOTIFY_DATA_REQUEST_URL } from "../../lib/env";
import {
	formatAgo,
	formatAverage,
	formatDate,
	formatListening,
	formatNumber,
	formatPercent,
	hourLabel,
	pluralize,
} from "../../lib/format";
import { openExternal } from "../../lib/platform";
import { artistIdIn, useLinkNames } from "../../media/art";
import { useMyPlaylists } from "../../spotify/queries";
import { monthTick } from "../charts/bucketLabels";
import { ChartFrame } from "../charts/ChartFrame";
import { BarList, ColumnChart, StatTile } from "../charts/Charts";
import { ImportPrompt } from "../history/ImportPrompt";
import { MoreRows } from "../history/MoreRows";
import { dayLead } from "../history/playsLink";
import { openEntity } from "../history/sheetStore";
import { LinkArt, SongRows, type SongRow } from "../history/SongRows";
import { InstantPlaylist } from "../library/InstantPlaylist";
import { Button } from "../ui/Button";
import { Segmented, Select } from "../ui/Controls";
import { Section } from "../ui/Layout";
import type { ExportInsightsData } from "./exportInsightsData";

/** Up to three cards, as many beside each other as the page has room for, and none left with half a row. */
function Cards({ children }: { children: ReactNode[] }) {
	const count = children.filter(Boolean).length;
	if (!count) return null;
	return (
		<div
			className={cn(
				"grid grid-cols-1 gap-6",
				count > 1 && "@2xl:grid-cols-2",
				count > 2 && "@6xl:grid-cols-3 @2xl:[&>:last-child]:col-span-2 @6xl:[&>:last-child]:col-span-1",
			)}
		>
			{children}
		</div>
	);
}

/** Up to four stat tiles, with no gap in a row. */
const tileGrid = (count: number) =>
	cn(
		"grid grid-cols-1 gap-4",
		count > 1 && "xs:grid-cols-2",
		count === 3 && "@3xl:grid-cols-3 xs:[&>:last-child]:col-span-2 @3xl:[&>:last-child]:!col-span-1",
		count === 4 && "@3xl:grid-cols-4",
	);

const searchFor = (...words: (string | null)[]) => `/search?q=${encodeURIComponent(words.filter(Boolean).join(" "))}`;
const searchCount = (n: number) => `${formatNumber(n)} ${n === 1 ? "search" : "searches"}`;
/** The export gives days, not moments: read in UTC, they stay the day they are. */
const formatDay = (t: number, options: Intl.DateTimeFormatOptions) => formatDate(t, { ...options, timeZone: "UTC" });
const monthStart = (month: string) => new Date(Number(month.slice(0, 4)), Number(month.slice(5)) - 1, 1).getTime();
const monthName = (t: number) => formatDate(t, { month: "long", year: "numeric" });

/** Opens a song or an artist: their stats if they've been played, else the artist's page, or a search for them. */
function useOpen() {
	const navigate = useNavigate();
	const history = () => useHistory.getState().dataset;
	return {
		song: (s: { name: string; artist: string | null; uri: string | null }) => {
			const ds = history();
			const ref = ds && findTrack(ds, s.uri, s.name, s.artist ?? undefined);
			if (ref) openEntity({ ref });
			else void navigate(searchFor(s.name, s.artist));
		},
		artist: (a: { name: string; uri: string | null }) => {
			const ds = history();
			const ref = ds && findEntity(ds, "artist", a.name);
			const id = artistIdIn(a.uri);
			if (ref) openEntity({ ref });
			else void navigate(id ? `/artist/${id}` : searchFor(a.name));
		},
	};
}

/** Whole years and months between a day and now, in words. */
function howLong(day: number, now: number): string {
	const [a, b] = [new Date(day), new Date(now)];
	const months =
		(b.getFullYear() - a.getUTCFullYear()) * 12 + b.getMonth() - a.getUTCMonth() - Number(b.getDate() < a.getUTCDate());
	const years = Math.floor(months / 12);
	return [
		years ? pluralize(years, "year") : null,
		months % 12 || !years ? pluralize(Math.max(0, months % 12), "month") : null,
	]
		.filter(Boolean)
		.join(", ");
}

export function KeptSummary({ data: { parts, now } }: { data: ExportInsightsData }) {
	const { profile, library, playlists } = parts;
	const tiles: ReactNode[] = [];
	if (profile?.joinedAt != null)
		tiles.push(
			<StatTile
				key="joined"
				label="On Spotify since"
				icon={<CalendarHeart />}
				value={formatDay(profile.joinedAt, { month: "short", year: "numeric" })}
				sub={howLong(profile.joinedAt, now)}
			/>,
		);
	if (profile && (profile.followers ?? profile.following) != null)
		tiles.push(
			<StatTile
				key="followers"
				label={profile.followers === null ? "Following" : "Followers"}
				icon={<Users />}
				value={formatNumber(profile.followers ?? profile.following ?? 0)}
				sub={
					profile.followers !== null && profile.following !== null
						? `You follow ${formatNumber(profile.following)}`
						: undefined
				}
			/>,
		);
	// The first kind there is: a library can hold podcasts and no songs.
	const saved = library
		? (["songs", "albums", "artists", "shows", "episodes"] as const).find((kind) => library[kind].length)
		: undefined;
	if (library && saved)
		tiles.push(
			<StatTile
				key="saved"
				label={`Saved ${saved === "shows" ? "podcasts" : saved}`}
				icon={<Heart />}
				value={formatNumber(library[saved].length)}
				sub={
					saved === "songs"
						? `${pluralize(library.albums.length, "album")}, ${pluralize(library.artists.length, "artist")}`
						: undefined
				}
				lead={saved === "songs" ? { to: "/library?tab=liked", hint: "your Liked Songs" } : null}
			/>,
		);
	if (playlists?.lists.length)
		tiles.push(
			<StatTile
				key="playlists"
				label="Playlists"
				icon={<ListMusic />}
				value={formatNumber(playlists.lists.length)}
				sub={pluralize(playlists.songs.length, "different song")}
				lead={{ to: "/library", hint: "your library" }}
			/>,
		);
	if (!tiles.length) return null;
	return (
		<section aria-label="Your account" className={tileGrid(tiles.length)}>
			{tiles}
		</section>
	);
}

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
					label: name ?? (asked === null ? `Unknown ${kind}` : "Looking up its name…"),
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
		coverage?.to && to.getFullYear() === year && to.getMonth() < 11 ? `was imported up to ${monthOf(coverage.to)}` : null,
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

const places = ({ liked, lists }: ShelfSong) =>
	[liked ? "Liked" : null, lists ? pluralize(lists, "playlist") : null].filter(Boolean).join(", ");

/** A list of saved songs, to play or save as a playlist. */
function ShelfCard({
	title,
	description,
	playlist,
	rows,
}: {
	title: string;
	description: string;
	playlist: string;
	rows: SongRow[];
}) {
	const uris = useMemo(() => rows.map((r) => r.song.uri), [rows]);
	return (
		<ChartFrame title={title} description={description}>
			<MoreRows count={rows.length} first={8} what={`songs ${title.toLowerCase()}`}>
				{(shown) => <SongRows label={title} rows={rows.slice(0, shown)} />}
			</MoreRows>
			<div className="mt-4">
				<InstantPlaylist title={title} playlistName={playlist} uris={uris} />
			</div>
		</ChartFrame>
	);
}

const songKeyOf = (s: SavedSong) => s.uri ?? `${s.name}\u0001${s.artist}`;

export function NotPlayedSection({ data: { parts, coverage, notPlayed } }: { data: ExportInsightsData }) {
	const never = useMemo(
		() => (notPlayed?.never ?? []).map((s): SongRow => ({ key: songKeyOf(s.song), song: s.song, meta: places(s) })),
		[notPlayed],
	);
	const lapsed = useMemo(
		() =>
			(notPlayed?.lapsed ?? []).map(({ song, track, lastTs }): SongRow => ({
				key: songKeyOf(song),
				song,
				meta: (
					<>
						<span className="block">Last played</span>
						<span className="block">{formatDate(lastTs ?? 0, { month: "short", year: "numeric" })}</span>
					</>
				),
				onSelect: () => openEntity({ ref: { kind: "track", track: track ?? 0 } }),
			})),
		[notPlayed],
	);
	if (!(parts.library?.songs.length || parts.playlists?.songs.length)) return null;
	const which =
		parts.library?.songs.length && parts.playlists?.songs.length
			? "Songs you liked or put in a playlist"
			: parts.library?.songs.length
				? "Songs you liked"
				: "Songs in your playlists";
	if (!coverage || !notPlayed)
		return (
			<Section id="not-played" title="Saved but not played" description={which}>
				<ImportPrompt icon={<History />} buttonIcon={<Upload aria-hidden className="size-4" />}>
					Import your listening history too, and the songs you saved but have never played show here.
				</ImportPrompt>
			</Section>
		);
	const period = coveredPeriod(coverage);
	const year = coverage.to === null ? "the past year" : `the year to ${monthName(coverage.to)}`;
	const missing = [coverage.full ? null : "before", coverage.to === null ? null : "since"].filter(Boolean).join(" or ");
	return (
		<Section
			id="not-played"
			title="Saved but not played"
			description={`${which}, compared with your listening history ${period}${missing ? `. You may have played some of these ${missing}.` : ""}`}
		>
			{never.length || lapsed.length ? (
				<div className={cn("grid grid-cols-1 gap-6", never.length && lapsed.length ? "@2xl:grid-cols-2" : null)}>
					{never.length ? (
						<ShelfCard
							title={coverage.full ? "Never played" : `Not played ${period}`}
							description={`${formatNumber(never.length)} of ${pluralize(notPlayed.saved, "song")}`}
							playlist={`Saved, ${unplayed(coverage)}`}
							rows={never}
						/>
					) : null}
					{lapsed.length ? (
						<ShelfCard
							title={`Not in ${year}`}
							description={`${pluralize(lapsed.length, "song")}, the longest ago first`}
							playlist="Saved, not played in a year"
							rows={lapsed}
						/>
					) : null}
				</div>
			) : (
				<p className="card p-5 text-sm text-muted">Every song you saved was played in {year}.</p>
			)}
		</Section>
	);
}

const inPlaylist = ({ songs, others }: ExportedPlaylist) =>
	pluralize(songs.length + others, others ? "item" : "song");

export function PlaylistsSection({ data: { playlists, now } }: { data: ExportInsightsData }) {
	const open = useOpen();
	// The export has no links to playlists: one is found by its name, if no other shares it.
	const mine = useMyPlaylists().data;
	const pages = useMemo(() => {
		const byName = new Map<string, string | null>();
		for (const p of mine ?? []) byName.set(p.name, byName.has(p.name) ? null : p.id);
		return (name: string) => {
			const id = byName.get(name);
			return id ? `/playlist/${id}` : undefined;
		};
	}, [mine]);
	if (!playlists) return null;
	return (
		<Section id="playlists" title="Your playlists" description="As they were in your export">
			<Cards>
				{playlists.shared.length ? (
					<ChartFrame title="Songs in the most playlists">
						<BarList
							label="Songs in the most playlists"
							items={playlists.shared.map(({ song, lists }) => ({
								key: songKeyOf(song),
								label: song.name,
								sublabel: song.artist,
								value: lists,
								display: pluralize(lists, "playlist"),
								leading: <LinkArt uri={song.uri} />,
								onSelect: () => open.song(song),
							}))}
						/>
					</ChartFrame>
				) : null}
				{playlists.untouched.length ? (
					<ChartFrame title="Unchanged the longest">
						<BarList
							label="Playlists unchanged the longest"
							items={playlists.untouched.map((l, i) => ({
								key: `${l.name}${i}`,
								label: l.name,
								sublabel: inPlaylist(l),
								display: formatAgo(l.changedAt ?? now, now),
								href: pages(l.name),
							}))}
						/>
					</ChartFrame>
				) : null}
				{playlists.biggest.length ? (
					<ChartFrame title="Biggest">
						<BarList
							label="Biggest playlists"
							items={playlists.biggest.map((l, i) => ({
								key: `${l.name}${i}`,
								label: l.name,
								value: l.songs.length + l.others,
								display: inPlaylist(l),
								href: pages(l.name),
							}))}
						/>
					</ChartFrame>
				) : null}
			</Cards>
		</Section>
	);
}

export function SearchesSection({ data: { searches } }: { data: ExportInsightsData }) {
	if (!searches) return null;
	return (
		<Section
			id="searches"
			title="Your searches"
			description={`What you looked for on Spotify since ${monthName(searches.since)}`}
		>
			<div className={cn("grid grid-cols-1 gap-6", searches.terms.length ? "@2xl:grid-cols-2" : null)}>
				{searches.terms.length ? (
					<ChartFrame title="Most searched">
						<BarList
							label="Most searched"
							items={searches.terms.map((t) => ({
								key: t.text,
								label: t.text,
								value: t.count,
								display: `${formatNumber(t.count)}×`,
								href: searchFor(t.text),
							}))}
						/>
					</ChartFrame>
				) : null}
				<div className="flex min-w-0 flex-col gap-6">
					<div className="grid grid-cols-1 gap-4 xs:grid-cols-2">
						<StatTile
							label="Searches"
							icon={<Search />}
							value={formatNumber(searches.total)}
							sub={`${formatAverage(searches.perDay)} a day`}
						/>
						<StatTile
							label="Opened something"
							icon={<MousePointerClick />}
							value={formatPercent(searches.opened)}
							sub="Of your searches"
						/>
					</div>
					<ChartFrame
						className="flex-1"
						title="When you search"
						description="By hour of the day"
						table={{ columns: ["Hour", "Searches"], rows: searches.hours.map((n, h) => [hourLabel(h), n]) }}
					>
						<ColumnChart
							label="Searches by hour of the day"
							formatValue={searchCount}
							labelEvery={3}
							columns={searches.hours.map((n, h) => ({
								key: String(h),
								label: hourLabel(h),
								value: n,
								tooltip: `${hourLabel(h)}–${hourLabel((h + 1) % 24)}`,
							}))}
						/>
					</ChartFrame>
				</div>
			</div>
		</Section>
	);
}

/** Spotify's groups of an artist's listeners, said to the listener. */
const GROUP: Record<GroupId, { title: string; about: string }> = {
	super: { title: "Super listener", about: "You play them often, and by choice" },
	moderate: { title: "Moderate listener", about: "You play them now and then" },
	light: { title: "Light listener", about: "You've only played them a little lately" },
	previous: { title: "Used to listen", about: "You played them before, but not in the last month" },
};

export function TasteSection({ data: { parts, audiences } }: { data: ExportInsightsData }) {
	const open = useOpen();
	const notes = parts.taste?.notes ?? [];
	if (!notes.length && !audiences.length) return null;
	return (
		<Section
			id="taste"
			title="How Spotify sees you"
			description={
				audiences.length
					? "Spotify sorts every artist's listeners by how much they play them. These are the groups you were in when it made your export."
					: undefined
			}
		>
			<div className="grid grid-cols-1 gap-6 @2xl:grid-cols-2">
				{audiences.map((g, i) => {
					const words = g.id ? GROUP[g.id] : { title: g.name, about: null };
					return (
						<ChartFrame
							key={words.title}
							title={words.title}
							description={[pluralize(g.artists.length, "artist"), words.about].filter(Boolean).join(". ")}
							// The last of an odd number has the row to itself.
							className={audiences.length % 2 && i === audiences.length - 1 ? "@2xl:col-span-2" : undefined}
						>
							<MoreRows count={g.artists.length} first={12} step={48} what={`artists: ${words.title.toLowerCase()}`}>
								{(shown) => (
									<ul aria-label={words.title} className="flex flex-wrap gap-2">
										{g.artists.slice(0, shown).map((name) => (
											<li key={name} className="max-w-full">
												<button
													type="button"
													onClick={() => open.artist({ name, uri: null })}
													className="block h-8 max-w-full truncate rounded-full border border-line-strong px-3 text-sm font-semibold transition-colors hover:border-fg hover:bg-surface-2"
												>
													{name}
												</button>
											</li>
										))}
									</ul>
								)}
							</MoreRows>
						</ChartFrame>
					);
				})}
				{notes.length ? (
					<ChartFrame title="Spotify's notes on your taste" className="@2xl:col-span-2">
						<Texts items={notes.map((n) => ({ ...n, meta: null }))} />
					</ChartFrame>
				) : null}
			</div>
		</Section>
	);
}

/** Things written, by Spotify or to it, each with where and when. */
function Texts({ items, label }: { items: (DatedText & { meta: string | null })[]; label?: string }) {
	return (
		<ul aria-label={label} className="grid grid-cols-1 gap-4">
			{items.map((t, i) => (
				<li key={i}>
					<p className="max-w-3xl text-sm leading-relaxed break-words text-fg">{t.text}</p>
					{t.meta || t.at !== null ? (
						<p className="mt-0.5 text-xs break-words text-muted">
							{[t.meta, t.at === null ? null : formatDate(t.at)].filter(Boolean).join(" · ")}
						</p>
					) : null}
				</li>
			))}
		</ul>
	);
}

function Stars({ stars }: { stars: number }) {
	return (
		<span className="flex shrink-0 gap-0.5">
			<span className="sr-only">{stars} of 5 stars</span>
			{Array.from({ length: 5 }, (_, i) => (
				<Star
					key={i}
					aria-hidden
					className={cn("size-3.5", i < stars ? "fill-current text-accent-text" : "text-subtle")}
				/>
			))}
		</span>
	);
}

export function MoreSection({ data: { parts } }: { data: ExportInsightsData }) {
	const open = useOpen();
	const requests = parts.requests?.requests ?? [];
	const { ratings = [], comments = [] } = parts.podcasts ?? {};
	const hiddenSongs = parts.library?.hiddenSongs ?? [];
	const hiddenArtists = parts.library?.hiddenArtists ?? [];
	const hidden = [
		...hiddenArtists.map((a) => ({
			key: `a${a.uri ?? a.name}`,
			name: a.name,
			sub: "Artist",
			open: () => open.artist(a),
		})),
		...hiddenSongs.map((s) => ({ key: `s${songKeyOf(s)}`, name: s.name, sub: s.artist, open: () => open.song(s) })),
	];
	return (
		<Section id="more" title="Also in your export">
			<Cards>
				{requests.length ? (
					<ChartFrame title="What you asked for" description="Playlists and songs you asked Spotify for in words">
						<MoreRows count={requests.length} first={5} what="requests">
							{(shown) => (
								<Texts
									label="What you asked for"
									items={requests.slice(0, shown).map((r) => ({ ...r, meta: r.kind === "voice" ? "Spoken" : "Typed" }))}
								/>
							)}
						</MoreRows>
					</ChartFrame>
				) : null}
				{ratings.length || comments.length ? (
					<ChartFrame title="Podcasts" description="What you rated and wrote">
						<div className="grid grid-cols-1 gap-5">
							{ratings.length ? (
								<MoreRows count={ratings.length} first={5} what="ratings">
									{(shown) => (
										<ul aria-label="Podcast ratings" className="grid grid-cols-1 gap-3">
											{ratings.slice(0, shown).map((r, i) => (
												<li key={i} className="flex items-center justify-between gap-3">
													<span className="min-w-0">
														<span className="block text-sm font-semibold break-words text-fg">{r.show}</span>
														{r.at === null ? null : (
															<span className="block text-xs text-muted">{formatDate(r.at)}</span>
														)}
													</span>
													<Stars stars={r.stars} />
												</li>
											))}
										</ul>
									)}
								</MoreRows>
							) : null}
							{comments.length ? (
								<MoreRows count={comments.length} first={3} what="comments">
									{(shown) => (
										<Texts
											label="Podcast comments"
											items={comments
												.slice(0, shown)
												.map((c) => ({ ...c, meta: [c.show, c.episode].filter(Boolean).join(": ") || null }))}
										/>
									)}
								</MoreRows>
							) : null}
						</div>
					</ChartFrame>
				) : null}
				{hidden.length ? (
					<ChartFrame title="Hidden" description="Songs and artists you told Spotify not to play">
						<MoreRows count={hidden.length} first={6} what="hidden songs and artists">
							{(shown) => (
								<ul
									aria-label="Hidden songs and artists"
									className="-mx-2 grid grid-cols-1 gap-x-6 @2xl:@max-6xl:grid-cols-2"
								>
									{hidden.slice(0, shown).map((h) => (
										<li key={h.key}>
											<button
												type="button"
												onClick={h.open}
												className="w-full rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-surface-2 focus-visible:bg-surface-2"
											>
												<span className="block truncate text-sm font-semibold text-fg">{h.name}</span>
												<span className="block truncate text-xs text-muted">{h.sub}</span>
											</button>
										</li>
									))}
								</ul>
							)}
						</MoreRows>
					</ChartFrame>
				) : null}
			</Cards>
		</Section>
	);
}

export function InterestsSection({ data: { interests } }: { data: ExportInsightsData }) {
	if (!interests.length) return null;
	return (
		<Section
			id="ad-interests"
			title="Ad interests"
			description="What Spotify thinks interests you, used to choose the ads you get"
			action={
				<Button
					variant="outline"
					size="sm"
					icon={<ExternalLink aria-hidden className="size-4" />}
					onClick={() => void openExternal(SPOTIFY_DATA_REQUEST_URL)}
				>
					Spotify privacy settings
				</Button>
			}
		>
			<div className="card p-5 sm:p-6">
				<MoreRows count={interests.length} first={24} step={100} what="ad interests">
					{(shown) => (
						<ul aria-label="Ad interests" className="flex flex-wrap gap-2">
							{interests.slice(0, shown).map((name) => (
								<li key={name} className="max-w-full rounded-full bg-surface-2 px-3 py-1.5 text-sm break-words text-fg">
									{name}
								</li>
							))}
						</ul>
					)}
				</MoreRows>
			</div>
		</Section>
	);
}
