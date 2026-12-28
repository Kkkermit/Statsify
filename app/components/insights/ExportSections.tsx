/**
 * The other sections of Insights' Spotify data tab (see ExportRecaps and ExportSaved): each from a part kept
 * from the export, or null without anything to show.
 */
import { CalendarHeart, ExternalLink, Heart, ListMusic, MousePointerClick, Search, Star, Users } from "lucide-react";
import type { ReactNode } from "react";
import type { GroupId } from "../../accountData/insights";
import type { DatedText } from "../../accountData/types";
import { cn } from "../../lib/cn";
import { SPOTIFY_DATA_REQUEST_URL } from "../../lib/env";
import { formatAverage, formatDate, formatNumber, formatPercent, hourLabel, pluralize } from "../../lib/format";
import { openExternal } from "../../lib/platform";
import { ChartFrame } from "../charts/ChartFrame";
import { BarList, ColumnChart, StatTile } from "../charts/Charts";
import { MoreRows } from "../history/MoreRows";
import { Button } from "../ui/Button";
import { Section } from "../ui/Layout";
import { Cards } from "./Cards";
import type { ExportInsightsData } from "./exportInsightsData";
import { monthName, searchFor, songKeyOf, tileGrid, useOpen } from "./exportShared";

/** The export gives days, not moments: read in UTC, they stay the day they are. */
const formatDay = (t: number, options: Intl.DateTimeFormatOptions) => formatDate(t, { ...options, timeZone: "UTC" });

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

const searchCount = (n: number) => `${formatNumber(n)} ${n === 1 ? "search" : "searches"}`;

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
