/**
 * What you've played most by one artist, on their page. Covers come from the artist's releases, which the page
 * loads anyway; only an album those don't list is looked up.
 */
import { LoaderCircle, Pause, Play } from "lucide-react";
import { useMemo } from "react";
import type { EntityRow } from "../../analytics/entities";
import type { RankedTrack } from "../../analytics/history";
import type { Dataset } from "../../history/dataset";
import { cn } from "../../lib/cn";
import { listeningFormat, pluralize } from "../../lib/format";
import { foldText } from "../../lib/search";
import { trackIdOf, useKnownIds } from "../../media/art";
import { usePlayer } from "../../player/store";
import { usePressed } from "../../player/usePressed";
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

/** By name, as the history names albums. Undefined until Spotify has answered. */
function useByName(releases: AlbumRef[] | undefined): ByName {
	return useMemo(() => {
		if (!releases) return undefined;
		const byName = new Map<string, AlbumRef>();
		for (const release of releases) {
			const key = releaseKey(release.name);
			// Spotify lists albums before singles: of two with one name, the album is meant.
			if (!byName.has(key)) byName.set(key, release);
		}
		return byName;
	}, [releases]);
}

interface RowProps {
	item: Pick<EntityRow, "ref" | "uri" | "image" | "name">;
	/** The album of its cover. */
	album: string;
	releases: ByName;
	rank: number;
	streams: number;
	/** The first row's streams: the bars are measured against them. */
	top: number;
	sub?: string;
	size: "size-11" | "size-14";
	/** Loaded in the player, playing or paused. */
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

function Row({ item, album, releases, rank, streams, top, sub, size, current, onPlay }: RowProps) {
	const playing = usePlayer((s) => Boolean(s.state?.isPlaying)) && current;
	const togglePlay = usePlayer((s) => s.togglePlay);
	const [pressed, press] = usePressed();
	const working = pressed !== null;
	return (
		// Spaced with padding: a column break drops margins.
		<li className="break-inside-avoid py-0.5">
			{/* The name's button covers the row, so the row shows its keyboard focus. */}
			<div className="group relative flex items-center gap-3 rounded-lg px-2 py-1.5 transition-colors hover:bg-surface-2 has-[[data-row-button]:focus-visible]:bg-surface-2 has-[[data-row-button]:focus-visible]:outline-2 has-[[data-row-button]:focus-visible]:-outline-offset-2 has-[[data-row-button]:focus-visible]:outline-accent-text">
				<span className={cn("grid w-5 shrink-0 justify-items-end text-xs tabular-nums", current ? "text-accent-text" : "text-subtle")}>{playing ? <Equalizer /> : rank}</span>
				<span className="relative shrink-0">
					<Cover item={item} album={album} releases={releases} size={size} />
					{onPlay ? (
						<button
							type="button"
							aria-label={`${playing ? "Pause" : "Play"} ${item.name}`}
							data-tip={playing ? "Pause" : "Play"}
							aria-busy={working || undefined}
							onClick={() => (current ? void togglePlay() : press("", onPlay))}
							// Touch has no hover: always shown there, small and in the corner, so the cover can be seen.
							className="absolute inset-0 z-10 grid place-items-center rounded-md opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 aria-busy:opacity-100 [@media(hover:none)]:place-items-end [@media(hover:none)]:p-0.5 [@media(hover:none)]:opacity-100"
						>
							{/* Out of the pointer's way, as `PressIcon` is. */}
							<span aria-hidden className="pointer-events-none grid size-7 place-items-center rounded-full bg-black/70 text-white [@media(hover:none)]:size-5">
								{working ? <LoaderCircle className="size-1/2 animate-spin" /> : playing ? <Pause className="size-1/2 fill-current" /> : <Play className="size-1/2 translate-x-[4%] fill-current" />}
							</span>
						</button>
					) : null}
				</span>
				<span className="min-w-0 flex-1">
					{/* The count moves below a name it doesn't fit beside. */}
					<span className="flex flex-wrap items-baseline gap-x-3">
						<button
							type="button"
							data-row-button
							aria-label={`${item.name}. Show details`}
							onClick={() => openEntity({ ref: item.ref })}
							className={cn("min-w-0 flex-1 basis-20 truncate text-left text-sm font-semibold after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none", current ? "text-accent-text" : "text-fg")}
						>
							{item.name}
						</button>
						<span className="max-w-full shrink-0 text-sm text-muted tabular-nums">{pluralize(streams, "stream")}</span>
					</span>
					{sub ? <span className="block truncate text-xs text-muted">{sub}</span> : null}
					<span aria-hidden className="mt-1.5 block h-1.5 rounded-full bg-surface-3">
						<span className="block h-1.5 rounded-full bg-chart" style={{ width: `${Math.max(1.5, (streams / top) * 100)}%` }} />
					</span>
				</span>
			</div>
		</li>
	);
}

/** `songs`: most played first; playing one goes on with those after it. */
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
							streams={song.plays}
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

function AlbumRow({ row, rank, top, releases, time }: { row: EntityRow; rank: number; top: number; releases: ByName; time: (ms: number) => string }) {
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
			streams={row.streams}
			top={top}
			sub={`${pluralize(row.songs, "song")} · ${time(row.ms)}`}
			size="size-14"
			current={current}
			onPlay={uri ? () => void playContext(uri) : null}
		/>
	);
}

export function MostPlayedAlbums({ albums, releases }: { albums: EntityRow[]; releases: AlbumRef[] | undefined }) {
	const byName = useByName(releases);
	const time = listeningFormat(Math.max(...albums.map((a) => a.ms)));
	return (
		<ChartFrame title={`Your most played ${albums.length === 1 ? "album" : "albums"}`}>
			<div className="@container -mx-2">
				{/* One column beside the songs (`@container/you` in Artist.tsx), where the room is below. */}
				<ol aria-label="Most played albums" className="gap-x-6 @max-4xl/you:@min-[40rem]:columns-2">
					{albums.map((row, i) => (
						<AlbumRow key={row.key} row={row} rank={i + 1} top={albums[0].streams} releases={byName} time={time} />
					))}
				</ol>
			</div>
		</ChartFrame>
	);
}
