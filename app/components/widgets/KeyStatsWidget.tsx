import { CalendarDays, Clock3, Flame, Mic2, Music2, Tags } from "lucide-react";
import { useMemo } from "react";
import { daysEarlier, startOfLastDays } from "../../analytics/calendar";
import { summary, topArtists } from "../../analytics/history";
import { genreBreakdown, recentSummary } from "../../analytics/topLists";
import { useHistory } from "../../history/store";
import { openEntity } from "../history/sheetStore";
import { formatCompact, formatListening, formatNumber, pluralize } from "../../lib/format";
import { useMyPlaylists, useRecentlyPlayed, useTopArtists } from "../../spotify/queries";
import { StatTile } from "../charts/Charts";
import { genreLink } from "./period";
import type { WidgetProps } from "./registry";

function tileStatus(query: { isPending: boolean; isError: boolean }, ready: string | undefined): string | undefined {
	if (query.isError) return "Couldn't load right now";
	if (query.isPending) return "Loading…";
	return ready;
}

const delta = (a: number, b: number) => (b > 0 ? { value: (a - b) / b, label: "vs previous 30 days" } : null);

/** The last 30 days from the listening history, or without one what Spotify shares. */
export function KeyStatsWidget({ day }: WidgetProps) {
	const dataset = useHistory((s) => s.dataset);
	const artists = useTopArtists("short_term");
	const recent = useRecentlyPlayed();
	const playlists = useMyPlaylists();
	// Worked out again each day, as the Overview can stay open for days in the tray.
	const history = useMemo(() => {
		if (!dataset || !dataset.ts.length) return null;
		const range = { from: startOfLastDays(day, 30) };
		const cur = summary(dataset, range, day);
		// Today isn't over, so the 30 days before end at the same time of day.
		const latest = Math.max(day, dataset.ts[dataset.ts.length - 1]);
		const prev = summary(dataset, { from: startOfLastDays(day, 60), to: Math.min(range.from, daysEarlier(latest, 30) + 1) }, day);
		const top = topArtists(dataset, range, "ms", 1)[0];
		const all = summary(dataset, {}, day);
		return { range, cur, prev, top, topArtist: top ? dataset.artists.indexOf(top.name) : -1, all };
	}, [dataset, day]);
	const recentStats = useMemo(() => (recent.data ? recentSummary(recent.data) : null), [recent.data]);
	const topGenre = useMemo(() => (artists.data ? genreBreakdown(artists.data)[0] : undefined), [artists.data]);

	return (
		// By the page's room: a larger interface size scales the content, and an artist's name needs more than a
		// quarter of a narrow window.
		<section aria-label="Key stats" className="@container">
			<div className="grid grid-cols-1 gap-4 @sm:grid-cols-2 @4xl:grid-cols-4">
				{history ? (
					<>
						<StatTile
							label="Listening time · 30 days"
							icon={<Clock3 />}
							value={formatListening(history.cur.totalMs)}
							delta={delta(history.cur.totalMs, history.prev.totalMs)}
						/>
						<StatTile
							label="Plays · 30 days"
							icon={<Music2 />}
							value={formatCompact(history.cur.streams)}
							delta={delta(history.cur.streams, history.prev.streams)}
						/>
						<StatTile
							label="Top artist · 30 days"
							icon={<Mic2 />}
							value={history.top?.name ?? "–"}
							sub={history.top ? formatListening(history.top.ms) : undefined}
							lead={
								history.top && {
									onSelect: () =>
										openEntity({ ref: { kind: "artist", artist: history.topArtist }, range: history.range, rangeLabel: "Last 30 days" }),
									hint: "your stats",
								}
							}
						/>
						<StatTile
							label="Listening streak"
							icon={<Flame />}
							value={pluralize(history.all.currentStreak, "day")}
							sub={`Best: ${pluralize(history.all.longestStreak.days, "day")}`}
						/>
					</>
				) : (
					<>
						<StatTile
							label="Recent listening"
							icon={<Clock3 />}
							value={recentStats?.plays ? formatListening(recentStats.totalMs) : "–"}
							sub={tileStatus(
								recent,
								recentStats?.plays ? `Across your last ${pluralize(recentStats.plays, "play")}` : "No plays yet",
							)}
							lead={recentStats?.plays ? { to: "/recent", hint: "the songs" } : null}
						/>
						<StatTile
							label="Top artist · 4 weeks"
							icon={<Mic2 />}
							value={artists.data?.[0]?.name ?? "–"}
							sub={tileStatus(artists, artists.data?.length ? artists.data[0].genres[0] : "Not enough listening yet")}
							lead={artists.data?.length ? { to: `/artist/${artists.data[0].id}`, hint: "the artist's page" } : null}
						/>
						<StatTile
							label="Top genre · 4 weeks"
							icon={<Tags />}
							value={topGenre?.name ?? "–"}
							sub={tileStatus(
								artists,
								topGenre
									? "From your top artists"
									: artists.data?.length
										? "Spotify returned no genres"
										: "Not enough listening yet",
							)}
							lead={topGenre ? { to: genreLink("short_term", topGenre.name), hint: "your top artists who play it" } : null}
						/>
						<StatTile
							label="Playlists"
							icon={<CalendarDays />}
							value={playlists.data ? formatNumber(playlists.data.length) : "–"}
							sub={tileStatus(playlists, "In your library")}
							lead={playlists.data ? { to: "/library", hint: "your library" } : null}
						/>
					</>
				)}
			</div>
		</section>
	);
}
