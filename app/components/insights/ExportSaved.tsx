/** What was saved on Spotify: the songs that aren't being played, and the playlists. */
import { History, Upload } from "lucide-react";
import { useMemo } from "react";
import { coveredPeriod, unplayed, type ShelfSong } from "../../accountData/insights";
import type { ExportedPlaylist } from "../../accountData/types";
import { cn } from "../../lib/cn";
import { formatAgo, formatDate, formatNumber, pluralize } from "../../lib/format";
import { useMyPlaylists } from "../../spotify/queries";
import type { Playlist } from "../../spotify/types";
import { ChartFrame } from "../charts/ChartFrame";
import { BarList } from "../charts/Charts";
import { ImportPrompt } from "../history/ImportPrompt";
import { MoreRows } from "../history/MoreRows";
import { openEntity } from "../history/sheetStore";
import { LinkArt, SongRows, type SongRow } from "../history/SongRows";
import { InstantPlaylist } from "../library/InstantPlaylist";
import { Artwork } from "../media/Artwork";
import { Section } from "../ui/Layout";
import { CardRow } from "./CardRow";
import type { ExportInsightsData } from "./exportInsightsData";
import { monthName, songKeyOf, useOpen } from "./exportShared";

const places = ({ liked, lists }: ShelfSong) =>
	[liked ? "Liked" : null, lists ? pluralize(lists, "playlist") : null].filter(Boolean).join(", ");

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
	const missing = [
		coverage.full ? null : "before",
		coverage.gap ? "in the months your imports leave out" : null,
		coverage.to === null ? null : "since",
	]
		.filter(Boolean)
		.join(" or ");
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
							title={coverage.gap ? "Not in your history" : coverage.full ? "Never played" : `Not played ${period}`}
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

const inPlaylist = ({ songs, others }: ExportedPlaylist) => pluralize(songs.length + others, others ? "item" : "song");

export function PlaylistsSection({ data: { playlists, now } }: { data: ExportInsightsData }) {
	const open = useOpen();
	// The export has no links to playlists: one is found by its name, unless two share it.
	const mine = useMyPlaylists().data;
	const pages = useMemo(() => {
		const byName = new Map<string, Playlist | null>();
		for (const p of mine ?? []) byName.set(p.name, byName.has(p.name) ? null : p);
		return (name: string) => {
			const found = byName.get(name);
			return {
				href: found ? `/playlist/${found.id}` : undefined,
				leading: <Artwork images={found?.images} size={40} className="size-10 rounded-md" />,
			};
		};
	}, [mine]);
	if (!playlists) return null;
	return (
		<Section id="playlists" title="Your playlists" description="As they were in your export">
			<CardRow>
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
								...pages(l.name),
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
								...pages(l.name),
							}))}
						/>
					</ChartFrame>
				) : null}
			</CardRow>
		</Section>
	);
}
