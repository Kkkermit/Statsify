import { ArrowDown, ArrowUp, Pause, Play, Sparkles } from "lucide-react";
import { memo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { Link } from "react-router";
import { cn } from "../../lib/cn";
import { formatDuration } from "../../lib/format";
import { useHistory } from "../../history/store";
import { usePlayer } from "../../player/store";
import type { Track } from "../../spotify/types";
import { Menu } from "../ui/Menu";
import { Artwork, Equalizer, ExplicitBadge } from "./Artwork";
import { openTrackStats } from "../history/openTrack";
import { useTrackMenuItems } from "./useTrackMenuItems";

/** View options' Comfortable or Compact rows: 64 or 48 px high (`rowHeight` in VirtualRows places them by it). */
export type Density = "comfortable" | "compact";

/** Whether a click landed on one of a row's own controls (a link, a button, its menu). */
const onControl = (target: EventTarget) => (target as Element).closest("button, a, input, [role='menuitem']") !== null;

/**
 * Whether a click landed on the row itself. Its open menu is drawn elsewhere (a portal), and a click
 * there, between its items, still reaches the row through React.
 */
const inRow = (e: MouseEvent<HTMLElement>) => e.currentTarget.contains(e.target as Node);

/** The line clipping a truncated artist link, if any. */
function clippingLine(el: Element): HTMLElement | null {
	for (let node = el.parentElement, i = 0; node && i < 4; node = node.parentElement, i++) {
		if (getComputedStyle(node).overflowX !== "visible") return node;
	}
	return null;
}

export function ArtistLinks({ track }: { track: Track }) {
	return (
		<span
			className="truncate"
			// A second or third artist can sit past the "…" of a truncated line. Tabbing to it slides
			// the line along so the focused link (and its focus ring) is on screen, then back.
			onFocus={(e) => {
				const line = clippingLine(e.target);
				if (!line || line.scrollWidth <= line.clientWidth) return;
				const link = e.target.getBoundingClientRect();
				const box = line.getBoundingClientRect();
				if (link.right <= box.right) return;
				// The "…" stays where layout put it, over the text, unless clipping takes its place.
				line.style.textOverflow = "clip";
				// The whole link when it fits; a name wider than the line (a 320 px phone) shows its start.
				line.scrollLeft += link.width <= box.width - 4 ? link.right - box.right + 4 : link.left - box.left;
			}}
			onBlur={(e) => {
				const line = clippingLine(e.target);
				if (!line) return;
				line.style.textOverflow = "";
				line.scrollLeft = 0;
			}}
		>
			{track.artists.map((a, i) => (
				<span key={`${a.id}-${i}`}>
					{i > 0 ? ", " : null}
					{a.id && track.kind === "track" ? (
						<Link
							to={`/artist/${a.id}`}
							onClick={(e) => e.stopPropagation()}
							className="hover:text-fg hover:underline focus-visible:underline"
						>
							{a.name}
						</Link>
					) : (
						a.name
					)}
				</span>
			))}
		</span>
	);
}

/** The song's album, leading to its page; a podcast's show and a local file's album have none. */
export function AlbumLink({ track }: { track: Track }) {
	if (track.kind !== "track" || !track.album.id) return track.album.name;
	return (
		<Link to={`/album/${track.album.id}`} className="hover:text-fg hover:underline focus-visible:underline">
			{track.album.name}
		</Link>
	);
}

function Movement({ value }: { value: number | null | undefined }) {
	if (value === undefined) return null;
	if (value === null)
		return (
			<span data-tip="New entry" className="inline-flex items-center gap-0.5 text-[10px] font-bold text-accent-text">
				<Sparkles aria-hidden className="size-3" />
				<span>NEW</span>
			</span>
		);
	if (value === 0) return <span className="text-[10px] font-bold text-subtle" data-tip="No change">–</span>;
	const up = value > 0;
	return (
		<span data-tip={`${up ? "Up" : "Down"} ${Math.abs(value)}`} className={cn("inline-flex items-center text-[10px] font-bold", up ? "text-accent-text" : "text-subtle")}>
			{up ? <ArrowUp aria-hidden className="size-3" /> : <ArrowDown aria-hidden className="size-3" />}
			{Math.abs(value)}
			<span className="sr-only">{up ? " places up" : " places down"}</span>
		</span>
	);
}

export interface TrackRowProps {
	track: Track;
	position: number;
	onPlay: (track: Track) => void;
	showAlbum?: boolean;
	extra?: ReactNode;
	movement?: number | null;
	popularity?: boolean;
	rowIndex?: number;
	markPlaying?: boolean;
	/** A tap or click anywhere on the row plays it (Up next), not only its Play button. */
	tapToPlay?: boolean;
	density?: Density;
	/** The Length column (beside the ⋯ menu, from a phone's width up). */
	showDuration?: boolean;
}

/** One track in a list. The number becomes a play button on hover/focus. */
export const TrackRow = memo(function TrackRow({ track, position, onPlay, showAlbum = true, extra, movement, popularity, rowIndex, markPlaying = true, tapToPlay = false, density, showDuration = true }: TrackRowProps) {
	const compact = density === "compact";
	const current = usePlayer((s) => markPlaying && s.state?.item?.uri === track.uri && Boolean(track.uri));
	const playing = usePlayer((s) => Boolean(s.state?.isPlaying));
	const togglePlay = usePlayer((s) => s.togglePlay);
	const [menuOpen, setMenuOpen] = useState(false);
	// An open menu stays with its song: rows are kept by place, and a list that moves on (the queue,
	// recent plays) puts another one here.
	const [menuTrack, setMenuTrack] = useState(track);
	if (!menuOpen && menuTrack !== track) setMenuTrack(track);
	const menuItems = useTrackMenuItems(menuTrack, menuOpen);
	const hasHistory = useHistory((s) => Boolean(s.dataset?.ts.length));
	const isCurrentPlaying = current && playing;
	const playButton = useRef<HTMLButtonElement>(null);

	return (
		<div
			role="row"
			aria-rowindex={rowIndex}
			// A double-click on the Play button is one press, which its first click made: a second
			// would play the song again, or in Up next, the song after it.
			onDoubleClick={(e) => {
				if (!inRow(e) || playButton.current?.contains(e.target as Node)) return;
				// A row that plays on a tap has played on the first click, unless it landed on a link
				// or button (an artist, its menu), which a double-click still plays from.
				if (tapToPlay && !onControl(e.target)) return;
				// Spotify starts no local file for an app (nor does its Play button), only skips to one.
				if (track.isLocal && !tapToPlay) return;
				onPlay(track);
			}}
			// Its links, buttons and menu keep their own jobs; a second click of a double-click is
			// the same press.
			onClick={
				tapToPlay
					? (e) => {
							if (e.detail <= 1 && inRow(e) && !onControl(e.target)) onPlay(track);
						}
					: undefined
			}
			className={cn(
				"group grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-3 rounded-xl px-2 transition-colors duration-150 hover:bg-surface-2 focus-within:bg-surface-2 sm:px-3",
				// Compact keeps the two lines and their 24 px target spacing (WCAG 2.5.8): the artwork and the room around them shrink.
				compact ? "h-12" : "h-16",
				tapToPlay && "cursor-pointer",
				showAlbum && "@2xl:grid-cols-[2.5rem_minmax(0,1.4fr)_minmax(0,1fr)_auto]",
				extra !== undefined && showAlbum && "@4xl:grid-cols-[2.5rem_minmax(0,1.4fr)_minmax(0,1fr)_8rem_auto]",
				extra !== undefined && !showAlbum && "@lg:grid-cols-[2.5rem_minmax(0,1fr)_8rem_auto]",
			)}
		>
			<div role="cell" className="relative grid h-10 place-items-center">
				{/* One colour or the other, never both: cn() doesn't merge classes, and text-muted would win. */}
				<span className={cn("flex flex-col items-center text-sm tabular-nums group-hover:opacity-0 group-focus-within:opacity-0", current ? "text-accent-text" : "text-muted")}>
					{isCurrentPlaying ? <Equalizer /> : position}
					<Movement value={movement} />
				</span>
				<button
					ref={playButton}
					type="button"
					aria-label={isCurrentPlaying ? `Pause ${track.name}` : `Play ${track.name}`}
					data-tip={isCurrentPlaying ? "Pause" : "Play"}
					onClick={(e) => {
						if (e.detail > 1) return;
						if (current) void togglePlay();
						else onPlay(track);
					}}
					disabled={track.isLocal}
					className="absolute inset-0 grid place-items-center rounded-full text-fg opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 group-focus-within:opacity-100"
				>
					{isCurrentPlaying ? <Pause aria-hidden className="size-5 fill-current" /> : <Play aria-hidden className="size-5 fill-current" />}
				</button>
			</div>

			<div role="cell" className="flex min-w-0 items-center gap-3">
				<Artwork images={track.album.images} size={44} className={compact ? "size-9" : "size-11"} />
				<div className="min-w-0">
					<p className={cn("flex items-center gap-2 truncate font-semibold", current ? "text-accent-text" : "text-fg")}>
						{/* A row that plays on a tap plays on its title too, most of what a phone shows to tap: the
						    stats are in its ⋯ menu. */}
						{hasHistory && track.kind === "track" && !tapToPlay ? (
							<button
								type="button"
								onClick={() => openTrackStats(track)}
								data-tip="Your stats for this song"
								className="truncate text-left underline-offset-2 hover:underline focus-visible:underline"
							>
								{track.name}
							</button>
						) : (
							<span className="truncate">{track.name}</span>
						)}
					</p>
					{/* The gap gives the title and the artist links the 24 px target spacing of WCAG 2.5.8. */}
					<p className="mt-1 flex min-w-0 items-center gap-1.5 text-sm text-muted">
						{track.explicit ? <ExplicitBadge /> : null}
						<ArtistLinks track={track} />
					</p>
				</div>
			</div>

			{showAlbum ? (
				<div role="cell" className="hidden min-w-0 text-sm text-muted @2xl:block">
					{track.album.id && track.kind === "track" ? (
						<Link to={`/album/${track.album.id}`} className="block truncate hover:text-fg hover:underline">
							{track.album.name}
						</Link>
					) : (
						<span className="block truncate">{track.album.name}</span>
					)}
				</div>
			) : null}

			{extra !== undefined ? (
				<div role="cell" className={cn("hidden truncate text-sm text-muted tabular-nums", showAlbum ? "@4xl:block" : "@lg:block")}>
					{extra}
				</div>
			) : null}

			{/* Positioned, so it stacks above artist names cut off by the narrow column next to it:
			    the ⋯ button keeps its whole target. */}
			<div role="cell" className="relative flex items-center justify-end gap-1">
				{popularity && track.popularity != null ? (
					<span className="mr-2 hidden w-16 @xl:block" data-tip={`Popularity ${track.popularity}/100`}>
						<span className="sr-only">Popularity {track.popularity} out of 100</span>
						<span aria-hidden className="block h-1 rounded-full bg-surface-3">
							<span className="block h-1 rounded-full bg-chart" style={{ width: `${track.popularity}%` }} />
						</span>
					</span>
				) : null}
				{/* Not in a phone-wide list: the title needs the room more (with the length beside it, a
				    320 px screen cuts the title to six letters). */}
				{showDuration ? <span className="hidden w-12 text-right text-sm text-muted tabular-nums @sm:block">{formatDuration(track.durationMs)}</span> : null}
				<Menu label={`More options for ${menuTrack.name}`} items={menuItems} onOpenChange={setMenuOpen} />
			</div>
		</div>
	);
});
