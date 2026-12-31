/** Wrapped, year by year. */
import {
	CalendarDays,
	CalendarHeart,
	Clock3,
	Compass,
	Disc3,
	Hourglass,
	Mic2,
	Music2,
	Tags,
	UsersRound,
} from "lucide-react";
import { useMemo, type ReactNode } from "react";
import { Link } from "react-router";
import { withName, wrappedArtists } from "../../accountData/insights";
import type { Wrapped, WrappedMore } from "../../accountData/types";
import { genreBreakdown } from "../../analytics/topLists";
import { useBackState } from "../../lib/backState";
import { cn } from "../../lib/cn";
import { formatAverage, formatDate, formatListening, formatNumber, formatPercent, pluralize } from "../../lib/format";
import { useArtistGenres, useLinkNames } from "../../media/art";
import { useNearScreen } from "../../media/nearScreen";
import { useTopArtists } from "../../spotify/queries";
import { ChartFrame } from "../charts/ChartFrame";
import { BarList, Meter, StatTile } from "../charts/Charts";
import { dayLead, playsLink } from "../history/playsLink";
import { LinkArt } from "../history/SongRows";
import { Segmented } from "../ui/Controls";
import { EmptyState, SkeletonRows } from "../ui/Feedback";
import { Section } from "../ui/Layout";
import { genreLink } from "../widgets/period";
import type { ExportInsightsData } from "./exportInsightsData";
import { dayStart, tileGrid, useOpen } from "./exportShared";
import { RecapList } from "./ExportRecapLists";

/** Spotify's minutes for a year beside the history's, and why the two differ. */
function wrappedAndHistory({ year, ms }: Wrapped, { years, coverage, now }: ExportInsightsData): string | null {
	const history = years.get(year);
	if (!history || ms === null) return null;
	const soFar = year === new Date(now).getFullYear() ? " so far" : "";
	const words = `Your listening history has ${pluralize(history.ms / 60_000, "minute")} for ${year}${soFar}`;
	const monthOf = (t: number) =>
		formatDate(t, { month: "long", year: new Date(t).getFullYear() === year ? undefined : "numeric" });
	const to = coverage?.to;
	const partly = [
		history.from === null ? null : `starts in ${monthOf(history.from)}`,
		// Wrapped stops counting before the year ends.
		to && to < new Date(year, 11, 1).getTime() ? `was imported up to ${monthOf(to)}` : null,
	].filter(Boolean);
	if (partly.length) return `${words}: it ${partly.join(" and ")}.`;
	return history.ms > ms ? `${words}. Wrapped stops counting weeks before the year ends.` : `${words}.`;
}

const isCovered = (t: number, { coverage }: ExportInsightsData) =>
	coverage !== null && t >= coverage.from && t <= (coverage.to ?? Infinity);

function Tiles({ recap, data }: { recap: Wrapped; data: ExportInsightsData }) {
	const { ms, songs, artists, genres, topDay, more } = recap;
	const topTime = topDay ? dayStart(topDay.day) : 0;
	const all = [
		ms !== null && {
			label: "Minutes",
			icon: <Clock3 />,
			value: formatNumber(ms / 60_000),
			sub: formatListening(ms),
		},
		songs !== null && { label: "Different songs", icon: <Music2 />, value: formatNumber(songs) },
		artists !== null && {
			label: "Different artists",
			icon: <Mic2 />,
			value: formatNumber(artists),
			sub: genres ? `In ${pluralize(genres, "genre")}` : undefined,
		},
		topDay !== null && {
			label: "Top day",
			icon: <CalendarHeart />,
			value: formatDate(topTime, { day: "numeric", month: "short" }),
			sub: topDay.ms !== null ? formatListening(topDay.ms) : undefined,
			lead: isCovered(topTime, data) ? dayLead(topTime) : null,
		},
		more?.daysListened != null && {
			label: "Days with music",
			icon: <CalendarDays />,
			value: formatNumber(more.daysListened),
			sub: more.streak ? `Longest run: ${pluralize(more.streak, "day")}` : undefined,
		},
		more?.artistsDiscovered != null && {
			label: "New artists",
			icon: <Compass />,
			value: formatNumber(more.artistsDiscovered),
			sub: "New to you",
		},
		more?.albumsFinished != null && {
			label: "Albums finished",
			icon: <Disc3 />,
			value: formatNumber(more.albumsFinished),
			sub: "Played to the end",
		},
		more?.age != null && {
			label: "Listening age",
			icon: <Hourglass />,
			value: formatNumber(more.age.age),
			sub: more.age.era ? `Music of the ${more.age.era}` : undefined,
		},
		more?.club != null && {
			label: "Wrapped club",
			icon: <UsersRound />,
			value: more.club.name,
			sub: more.club.role ? `Your role: ${more.club.role}` : undefined,
		},
	].filter((t) => t !== false);
	// Whole rows: the last ones say the least.
	const shown = all.slice(0, all.length > 4 ? Math.min(8, all.length - (all.length % 2)) : 4);
	if (!shown.length) return null;
	return (
		<div className={tileGrid(shown.length)}>
			{shown.map((t) => (
				<StatTile key={t.label} {...t} />
			))}
		</div>
	);
}

/** How many of the year's artists are looked up for genres: those after them weigh little. */
const GENRE_ARTISTS = 20;

function Genres({ recap }: { recap: Wrapped }) {
	const links = useMemo(() => wrappedArtists(recap, GENRE_ARTISTS), [recap]);
	// Your top artists from Spotify come with their genres: no look-ups for those.
	const top = useTopArtists("long_term");
	const atHand = useMemo(() => new Map((top.data ?? []).map((a) => [a.uri, a.genres])), [top.data]);
	const missing = useMemo(
		() => (top.isPending ? [] : links.filter((uri) => !atHand.has(uri)).map((uri) => ({ name: uri, uri }))),
		[links, atHand, top.isPending],
	);
	const { ref, near } = useNearScreen(missing.length > 0);
	const { known, pending } = useArtistGenres(missing, undefined, near);
	const genres = genreBreakdown(
		links.map((uri) => ({ genres: atHand.get(uri) ?? known.get(uri) ?? [] })),
		5,
	);
	const waiting = top.isPending || pending > 0;
	const artists = links.length === 1 ? "top artist" : `top ${links.length} artists`;
	return (
		<ChartFrame title="Top genres" description={`Those of your ${artists} of ${recap.year}`}>
			<div ref={ref}>
				{genres.length ? (
					<BarList
						label="Top genres"
						items={genres.map((g) => ({
							key: g.name,
							label: g.name,
							sublabel: pluralize(g.count, "artist"),
							value: g.weight,
							display: formatPercent(g.weight),
							href: genreLink("long_term", g.name),
						}))}
					/>
				) : waiting ? (
					<SkeletonRows rows={5} />
				) : (
					<EmptyState icon={<Tags />} title="No genre data" className="!py-6">
						Your export has only codes for the year's genres, and Spotify didn't return any for these artists.
					</EmptyState>
				)}
			</div>
		</ChartFrame>
	);
}

const MONTHS = Array.from({ length: 12 }, (_, m) => new Date(2024, m, 1).getTime());
const monthShort = (m: number) => formatDate(MONTHS[m], { month: "short" });

/** Each artist's place, month by month. */
function Race({ race: artists, data }: { race: WrappedMore["race"]; data: ExportInsightsData }) {
	const open = useOpen();
	const place = ({ ranks }: WrappedMore["race"][number]) => ranks.findLast((n) => n !== null) ?? Infinity;
	const race = [...artists].sort((a, b) => place(a) - place(b));
	const entries = race.map((r) =>
		withName({ name: null, artist: null, uri: r.uri, streams: null, ms: null }, data.names),
	);
	const nameless = entries.flatMap((e) => (e.name === null && e.uri ? e.uri : []));
	const { ref, near } = useNearScreen(nameless.length > 0);
	const found = useLinkNames(nameless, near);
	// Wrapped comes out before December is over.
	const last = Math.max(...race.map((r) => r.ranks.findLastIndex((n) => n !== null)));
	const months = MONTHS.map((_, m) => m).slice(0, last + 1);
	const names = entries.map((e) => e.name ?? found.get(e.uri ?? "")?.name ?? null);
	return (
		<ChartFrame
			title="Top artists by month"
			description="Their place among the artists you played"
			table={{
				columns: ["Artist", ...months.map(monthShort)],
				rows: race.map((r, i) => [names[i] ?? "Unknown artist", ...months.map((m) => r.ranks[m] ?? "–")]),
			}}
		>
			<ol ref={ref} aria-label="Top artists by month" className="@container grid grid-cols-1 gap-4">
				{race.map(({ uri, ranks }, i) => {
					const name = names[i];
					return (
						<li key={uri} className="flex min-w-0 items-center gap-3">
							<LinkArt uri={uri} artist={name ?? ""} />
							<div className="min-w-0 flex-1">
								{name ? (
									<button
										type="button"
										onClick={() => open.artist({ name, uri })}
										className="block max-w-full truncate py-0.5 text-left text-sm font-semibold text-fg hover:underline"
									>
										{name}
									</button>
								) : (
									<p className="py-0.5 text-sm text-muted">
										{found.get(uri) === null ? "Couldn't look up this artist" : "Looking up its name…"}
									</p>
								)}
								<p className="sr-only">
									{months
										.map((m) => `${monthShort(m)}: ${ranks[m] === null ? "none" : `number ${ranks[m]}`}`)
										.join(", ")}
								</p>
								<div aria-hidden className="mt-1 grid grid-flow-col auto-cols-fr gap-0.5">
									{months.map((m) => (
										<span key={m} className="min-w-0 text-center">
											<span
												className={cn(
													"block rounded py-1 text-xs font-bold tabular-nums",
													ranks[m] === 1 ? "bg-chart text-[var(--chart-ink)]" : "bg-surface-2 text-fg",
												)}
											>
												{ranks[m] ?? "–"}
											</span>
											{i === race.length - 1 ? (
												<span className="mt-1 block overflow-hidden text-xs text-subtle">
													<span className="@sm:hidden">{monthShort(m).slice(0, 1)}</span>
													<span className="hidden @sm:inline">{monthShort(m)}</span>
												</span>
											) : null}
										</span>
									))}
								</div>
							</div>
						</li>
					);
				})}
			</ol>
		</ChartFrame>
	);
}

const MOODS: [keyof WrappedMore["moods"], string][] = [
	["night", "At night"],
	["chill", "Chill"],
	["party", "For a party"],
	["happy", "Happy"],
	["explicit", "Explicit"],
];

function Moods({ more: { moods, tempo } }: { more: WrappedMore }) {
	const shown = MOODS.filter(([id]) => moods[id] !== null);
	return (
		<ChartFrame
			title="The sound of your year"
			description={`Share of what you played${tempo ? `, at ${Math.round(tempo)} beats a minute on average` : ""}`}
		>
			<div className="grid grid-cols-1 gap-5">
				{shown.map(([id, label]) => {
					const share = (moods[id] ?? 0) / 100;
					return <Meter key={id} label={label} value={share} valueText={formatPercent(share)} />;
				})}
			</div>
		</ChartFrame>
	);
}

function Stories({ stories, data }: { stories: WrappedMore["stories"]; data: ExportInsightsData }) {
	return (
		<ChartFrame
			title="Days to remember"
			description="What Spotify wrote about some of them"
			className="mt-6 first:mt-0"
		>
			<ul aria-label="Days to remember" className="grid grid-cols-1 gap-x-8 gap-y-6 @3xl:grid-cols-2">
				{[...stories]
					.sort((a, b) => (a.day < b.day ? -1 : 1))
					.map((s) => {
						const t = dayStart(s.day);
						const day = formatDate(t, { day: "numeric", month: "long" });
						return (
							<li key={`${s.day}${s.title}`} className="min-w-0">
								<p className="text-xs font-semibold text-muted">
									{isCovered(t, data) ? (
										<Link to={playsLink(t)} className="underline underline-offset-2 hover:text-fg">
											{day}
										</Link>
									) : (
										day
									)}
								</p>
								<h4 className="mt-1 font-semibold break-words text-fg">{s.title}</h4>
								{s.text ? <p className="mt-1 text-sm leading-relaxed break-words text-muted">{s.text}</p> : null}
							</li>
						);
					})}
			</ul>
		</ChartFrame>
	);
}

/** Not `Math.ceil` alone: 0.07 * 100 is a little over 7. */
const roundUp = (n: number) => Math.ceil(Number(n.toFixed(6)));
/** "top 0.1%", "top 3%": never "top 0%". */
const topShare = (share: number) =>
	`${share < 0.01 ? formatAverage(roundUp(share * 1000) / 10) : roundUp(share * 100)}%`;

export function WrappedSection({ data }: { data: ExportInsightsData }) {
	const years = data.wrapped;
	const [chosen, setChosen] = useBackState<number | null>("wrapped-year", null);
	const recap = years.find((w) => w.year === chosen) ?? years[0];
	if (!recap) return null;
	const { more, topArtists } = recap;
	const top = topArtists.length ? withName(topArtists[0], data.names).name : null;
	const compared = wrappedAndHistory(recap, data);
	const cards: ReactNode[] = [
		recap.topSongs.length ? (
			<RecapList key="songs" title="Top songs" kind="song" entries={recap.topSongs} data={data} />
		) : null,
		topArtists.length ? (
			<RecapList
				key="artists"
				title="Top artists"
				description={
					more?.fanShare != null && more.fanShare > 0
						? `You were in the top ${topShare(more.fanShare)} of ${top ? `${top}'s` : "your top artist's"} listeners`
						: undefined
				}
				kind="artist"
				entries={topArtists}
				data={data}
			/>
		) : null,
		recap.topAlbums.length ? (
			<RecapList key="albums" title="Top albums" kind="album" entries={recap.topAlbums} data={data} />
		) : null,
		recap.topGenres.length ? (
			<ChartFrame key="genres" title="Top genres">
				{/* Wrapped doesn't say how much of each. */}
				<ol aria-label="Top genres" className="grid grid-cols-1 gap-1">
					{recap.topGenres.map((name, i) => (
						<li key={name} className="flex min-w-0 items-center gap-3 px-2 py-2">
							<span className="w-5 shrink-0 text-right text-xs text-subtle tabular-nums">{i + 1}</span>
							<span className="min-w-0 truncate text-sm font-semibold text-fg">{name}</span>
						</li>
					))}
				</ol>
			</ChartFrame>
		) : wrappedArtists(recap, 1).length ? (
			<Genres key="genres" recap={recap} />
		) : null,
		more?.race.length ? <Race key="race" race={more.race} data={data} /> : null,
		more && Object.values(more.moods).some((v) => v !== null) ? <Moods key="moods" more={more} /> : null,
	].filter(Boolean);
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
			<Tiles recap={recap} data={data} />
			{compared ? <p className="mt-3 text-sm text-muted">{compared}</p> : null}
			{/* By key, so another year's lists start short again. */}
			<div
				key={recap.year}
				className={cn(
					"mt-6 grid grid-cols-1 gap-6 empty:hidden",
					cards.length > 1 && "@2xl:grid-cols-2",
					cards.length % 2 && "@2xl:[&>:last-child]:col-span-2",
				)}
			>
				{cards}
			</div>
			{more?.stories.length ? <Stories stories={more.stories} data={data} /> : null}
		</Section>
	);
}
