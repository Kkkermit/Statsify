/**
 * What you've played most by one artist, on their page: songs and albums with their covers, to play
 * or to open for your stats. The covers come from the artist's releases, which the page asks Spotify
 * for anyway: only an album those don't list is looked up, once (`EntityArt`).
 */
import { Pause, Play } from "lucide-react";
import { useMemo } from "react";
import type { EntityRow } from "../../analytics/entities";
import type { RankedTrack } from "../../analytics/history";
import type { Dataset } from "../../history/dataset";
import { cn } from "../../lib/cn";
import { formatListening, pluralize } from "../../lib/format";
import { foldText } from "../../lib/search";
import { trackIdOf, useKnownIds } from "../../media/art";
import { usePlayer } from "../../player/store";
import { songLinks } from "../library/songLinks";
import type { AlbumRef } from "../../spotify/types";
import { ChartFrame } from "../charts/ChartFrame";
import { InstantPlaylist } from "../library/InstantPlaylist";
import { Artwork, Equalizer } from "../media/Artwork";
import { EntityArt } from "./EntityArt";
import { openEntity } from "./sheetStore";

const SONGS_SHOWN = 10;

type ByName = Map<string, AlbumRef> | undefined;

const releaseKey = (name: string) => foldText(name.trim());

/** Releases by name, as the history names albums. Undefined until Spotify has said. */
function useByName(releases: AlbumRef[] | undefined): ByName {
	return useMemo(() => {
		if (!releases) return undefined;
		const byName = new Map<string, AlbumRef>();
		for (const release of releases) {
			const key = releaseKey(release.name);
			// Spotify lists albums before singles: of two with one name, the album is the one meant.
			if (!byName.has(key)) byName.set(key, release);
		}
		return byName;
	}, [releases]);
}

interface RowProps {
	item: Pick<EntityRow, "ref" | "uri" | "image" | "name">;
	/** The album its cover is of. */
	album: string;
	releases: ByName;
	rank: number;
	plays: number;
	/** The first row's plays, which the bars are measured against. */
	top: number;
	sub?: string;
	size: "size-11" | "size-14";
	/** Is it playing now, or paused there? */
	current: boolean;
	/** Null when it can't be played (no Spotify link). */
	onPlay: (() => void) | null;
}

function Cover({ item, album, releases, size }: Pick<RowProps, "item" | "album" | "releases" | "size">) {
	const images = releases?.get(releaseKey(album))?.images;
	const shape = { size: 56, className: cn(size, "rounded-md") };
	// Nothing is looked up before the releases have come: they most likely have it.
	return !releases || images?.length ? <Artwork images={images} {...shape} /> : <EntityArt row={item} {...shape} />;
}

function Row({ item, album, releases, rank, plays, top, sub, size, current, onPlay }: RowProps) {
	const playing = usePlayer((s) => Boolean(s.state?.isPlaying)) && current;
	const togglePlay = usePlayer((s) => s.togglePlay);
	return (
		// Spaced with padding: a column break drops margins.
		<li className="break-inside-avoid py-0.5">
			{/* The name's button covers the row, so the row shows its keyboard focus (as in the rankings). */}
			<div className="group relative flex items-center gap-3 rounded-lg px-2 py-1.5 transition-colors hover:bg-surface-2 has-[[data-row-button]:focus-visible]:bg-surface-2 has-[[data-row-button]:focus-visible]:outline-2 has-[[data-row-button]:focus-visible]:-outline-offset-2 has-[[data-row-button]:focus-visible]:outline-accent-text">
				<span className={cn("grid w-5 shrink-0 justify-items-end text-xs tabular-nums", current ? "text-accent-text" : "text-subtle")}>{playing ? <Equalizer /> : rank}</span>
				<span className="relative shrink-0">
					<Cover item={item} album={album} releases={releases} size={size} />
					{onPlay ? (
						<button
							type="button"
							aria-label={`${playing ? "Pause" : "Play"} ${item.name}`}
							data-tip={playing ? "Pause" : "Play"}
							onClick={() => (current ? void togglePlay() : onPlay())}
							// Always shown on touch, which has no hover (unseen, it would still take a tap meant for
							// the row): small, in the corner, so the cover can be seen.
							className="absolute inset-0 z-10 grid place-items-center rounded-md opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:place-items-end [@media(hover:none)]:p-0.5 [@media(hover:none)]:opacity-100"
						>
							<span aria-hidden className="grid size-7 place-items-center rounded-full bg-black/70 text-white [@media(hover:none)]:size-5">
								{playing ? <Pause className="size-1/2 fill-current" /> : <Play className="size-1/2 translate-x-[4%] fill-current" />}
							</span>
						</button>
					) : null}
				</span>
				<span className="min-w-0 flex-1">
					<span className="flex items-baseline justify-between gap-3">
						<button
							type="button"
							data-row-button
							aria-label={`${item.name}. Show details`}
							onClick={() => openEntity({ ref: item.ref })}
							className={cn("min-w-0 truncate text-left text-sm font-semibold after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none", current ? "text-accent-text" : "text-fg")}
						>
							{item.name}
						</button>
						<span className="shrink-0 text-sm text-muted tabular-nums">{pluralize(plays, "play")}</span>
					</span>
					{sub ? <span className="block truncate text-xs text-muted">{sub}</span> : null}
					<span aria-hidden className="mt-1.5 block h-1.5 rounded-full bg-surface-3">
						<span className="block h-1.5 rounded-full bg-chart" style={{ width: `${Math.max(1.5, (plays / top) * 100)}%` }} />
					</span>
				</span>
			</div>
		</li>
	);
}

/**
 * Your most played songs by an artist (`songs`: most played first; playing one goes on with those
 * after it). `releases`: the artist's, undefined until Spotify has said.
 */
export function MostPlayedSongs({ artist, songs, ds, releases, className }: { artist: string; songs: RankedTrack[]; ds: Dataset; releases: AlbumRef[] | undefined; className?: string }) {
	const playUris = usePlayer((s) => s.playUris);
	const playing = usePlayer((s) => s.state?.item?.uri);
	const byName = useByName(releases);
	const uris = useMemo(() => songs.map((s) => s.uri), [songs]);
	return (
		<ChartFrame title="Your most played songs" className={className}>
			<div className="@container -mx-2">
				<ol aria-label="Your most played songs" className="gap-x-6 @min-[40rem]:columns-2">
					{songs.slice(0, SONGS_SHOWN).map((song, i) => (
						<Row
							key={song.index}
							item={{ ref: { kind: "track", track: song.index }, uri: song.uri, image: ds.tracks[song.index]?.i ?? null, name: song.name }}
							album={song.album}
							releases={byName}
							rank={i + 1}
							plays={song.plays}
							top={songs[0].plays}
							size="size-11"
							current={Boolean(playing) && playing === song.uri}
							onPlay={trackIdOf(song.uri) ? () => void playUris(songLinks(uris.slice(i)), song.name) : null}
						/>
					))}
				</ol>
			</div>
			<div className="mt-4">
				<InstantPlaylist title={`Most played by ${artist}`} playlistName={`Most played · ${artist}`} uris={uris} />
			</div>
		</ChartFrame>
	);
}

function AlbumRow({ row, rank, top, releases }: { row: EntityRow; rank: number; top: number; releases: ByName }) {
	const playContext = usePlayer((s) => s.playContext);
	const known = useKnownIds(row.uri).album;
	const uri = releases?.get(releaseKey(row.name))?.uri || (known ? `spotify:album:${known}` : null);
	const current = usePlayer((s) => Boolean(uri) && s.state?.context?.uri === uri);
	return (
		<Row
			item={row}
			album={row.name}
			releases={releases}
			rank={rank}
			plays={row.streams}
			top={top}
			sub={`${pluralize(row.songs, "song")} · ${formatListening(row.ms)}`}
			size="size-14"
			current={current}
			onPlay={uri ? () => void playContext(uri) : null}
		/>
	);
}

/** Your most played albums by an artist, most played first. */
export function MostPlayedAlbums({ albums, releases }: { albums: EntityRow[]; releases: AlbumRef[] | undefined }) {
	const byName = useByName(releases);
	return (
		<ChartFrame title={`Your most played ${albums.length === 1 ? "album" : "albums"}`}>
			<div className="@container -mx-2">
				{/* One column beside the songs (see `@container/you` in Artist.tsx), where the room is below. */}
				<ol aria-label="Most played albums" className="gap-x-6 @max-4xl/you:@min-[40rem]:columns-2">
					{albums.map((row, i) => (
						<AlbumRow key={row.key} row={row} rank={i + 1} top={albums[0].streams} releases={byName} />
					))}
				</ol>
			</div>
		</ChartFrame>
	);
}
