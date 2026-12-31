/** Songs known from a Spotify export: a name, an artist, maybe a link. */
import { LoaderCircle, Play } from "lucide-react";
import type { ReactNode } from "react";
import type { SavedSong } from "../../accountData/types";
import { trackIdOf, useArtNearScreen } from "../../media/art";
import { usePlayer } from "../../player/store";
import { usePressed } from "../../player/usePressed";
import { Artwork } from "../media/Artwork";

/** The cover of a song or an album, or with `artist` that artist's photo. */
export function LinkArt({ uri, artist, album }: { uri: string | null; artist?: string; album?: boolean }) {
	const { images, ref } = useArtNearScreen(
		artist === undefined ? { kind: album ? "album" : "track", uri } : { kind: "artist", name: artist, uri },
	);
	const round = artist !== undefined;
	return (
		<Artwork ref={ref} images={images} size={40} round={round} className={round ? "size-10" : "size-10 rounded-md"} />
	);
}

export interface SongRow {
	key: string;
	song: SavedSong;
	meta: ReactNode;
	/** Without it, a press plays the song and those after it. */
	onSelect?: () => void;
}

export function SongRows({ rows, label }: { rows: SongRow[]; label: string }) {
	const playUris = usePlayer((s) => s.playUris);
	const [pressed, play] = usePressed();
	return (
		<ul aria-label={label} className="@container -mx-2">
			{rows.map(({ key, song, meta, onSelect }, i) => {
				const playable = !onSelect && trackIdOf(song.uri) !== null;
				const press =
					onSelect ??
					(playable
						? () =>
								play(key, () => {
									const uris = rows.slice(i).flatMap((r) => r.song.uri ?? []);
									void playUris(uris, song.name);
								})
						: undefined);
				const content = (
					<>
						<span className="relative shrink-0">
							<LinkArt uri={song.uri} />
							{playable ? (
								// Touch has no hover: always shown there, small and in the corner, so the cover can be seen.
								<span
									aria-hidden
									className="absolute inset-0 grid place-items-center opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 group-aria-busy:opacity-100 [@media(hover:none)]:place-items-end [@media(hover:none)]:p-0.5 [@media(hover:none)]:opacity-100"
								>
									<span className="grid size-7 place-items-center rounded-full bg-black/70 text-white [@media(hover:none)]:size-5">
										{pressed === key ? <LoaderCircle className="size-1/2 animate-spin" /> : <Play className="size-1/2 translate-x-[4%] fill-current" />}
									</span>
								</span>
							) : null}
						</span>
						<span className="min-w-0 flex-1">
							{playable ? <span className="sr-only">Play </span> : null}
							<span className="line-clamp-2 text-sm font-semibold break-words text-fg">{song.name}</span>
							<span className="block truncate text-xs text-muted">{song.artist}</span>
						</span>
						{/* Beside the name on a small phone at a large interface size, it would leave the name no room. */}
						<span className="w-full shrink-0 pl-13 text-xs text-subtle tabular-nums @3xs:w-auto @3xs:pl-0 @3xs:text-right">
							{meta}
						</span>
					</>
				);
				return (
					<li key={key}>
						{press ? (
							<button
								type="button"
								aria-busy={pressed === key || undefined}
								onClick={press}
								className="group flex w-full flex-wrap items-center gap-x-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-surface-2 focus-visible:bg-surface-2 @3xs:flex-nowrap"
							>
								{content}
							</button>
						) : (
							<div className="flex flex-wrap items-center gap-x-3 px-2 py-2 @3xs:flex-nowrap">{content}</div>
						)}
					</li>
				);
			})}
		</ul>
	);
}
