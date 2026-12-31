import { ArrowDown, ArrowUp, Pause, Play, Sparkles } from "lucide-react";
import { memo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { Link } from "react-router";
import { cn } from "../../lib/cn";
import { formatDuration, pluralize } from "../../lib/format";
import { useHistory } from "../../history/store";
import { usePlayer } from "../../player/store";
import type { Track } from "../../spotify/types";
import { Menu } from "../ui/Menu";
import { Artwork, Equalizer, ExplicitBadge } from "./Artwork";
import { openTrackStats } from "../history/openTrack";
import { useTrackMenuItems } from "./useTrackMenuItems";

/** 64 or 48 px rows, which VirtualRows places by the same heights. */
export type Density = "comfortable" | "compact";

/** One of a row's own controls (a link, a button, its menu). */
const onControl = (target: EventTarget) => (target as Element).closest("button, a, input, [role='menuitem']") !== null;

/** An open menu is drawn elsewhere (a portal), but React still tells the row of clicks in it. */
const inRow = (e: MouseEvent<HTMLElement>) => e.currentTarget.contains(e.target as Node);

/** The line that cuts off a long list of artists, if any. */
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
			// A focused link past the "…" of a cut-off line slides into view, and back when focus leaves.
			onFocus={(e) => {
				const line = clippingLine(e.target);
				if (!line || line.scrollWidth <= line.clientWidth) return;
				const link = e.target.getBoundingClientRect();
				const box = line.getBoundingClientRect();
				if (link.right <= box.right) return;
				// A clipped line doesn't scroll, and the "…" would stay where layout put it, over the text.
				line.style.overflow = "hidden";
				line.style.textOverflow = "clip";
				// A name wider than the line shows its start.
				line.scrollLeft += link.width <= box.width - 4 ? link.right - box.right + 4 : link.left - box.left;
			}}
			onBlur={(e) => {
				const line = clippingLine(e.target);
				if (!line) return;
				line.scrollLeft = 0;
				line.style.overflow = "";
				line.style.textOverflow = "";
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

/** A podcast's show and a local file's album have no page. */
export function AlbumLink({ track }: { track: Track }) {
	if (track.kind !== "track" || !track.album.id) return track.album.name;
	return (
		<Link to={`/album/${track.album.id}`} className="hover:text-fg hover:underline focus-visible:underline">
			{track.album.name}
		</Link>
	);
}

function Movement({ value, since }: { value: number | null | undefined; since?: string }) {
	if (value === undefined) return null;
	if (value === null)
		return (
			<span data-tip={`Not in your top tracks over the ${since}`} className="inline-flex items-center gap-0.5 text-[10px] font-bold text-accent-text">
				<Sparkles aria-hidden className="size-3" />
				<span>NEW</span>
			</span>
		);
	if (value === 0) return <span className="text-[10px] font-bold text-subtle" data-tip={`The same place as over the ${since}`}>–</span>;
	const up = value > 0;
	return (
		<span data-tip={`${pluralize(Math.abs(value), "place")} ${up ? "higher" : "lower"} than over the ${since}`} className={cn("inline-flex items-center text-[10px] font-bold", up ? "text-accent-text" : "text-subtle")}>
			{up ? <ArrowUp aria-hidden className="size-3" /> : <ArrowDown aria-hidden className="size-3" />}
			{Math.abs(value)}
			<span className="sr-only">{` ${Math.abs(value) === 1 ? "place" : "places"} ${up ? "up" : "down"}`}</span>
		</span>
	);
}

export interface TrackRowProps {
	track: Track;
	position?: number;
	onPlay: (track: Track) => void;
	showAlbum?: boolean;
	extra?: ReactNode;
	movement?: number | null;
	movementSince?: string;
	popularity?: boolean;
	rowIndex?: number;
	markPlaying?: boolean;
	/** A tap or click anywhere on the row plays it. */
	tapToPlay?: boolean;
	density?: Density;
	showDuration?: boolean;
}

export const TrackRow = memo(function TrackRow({ track, position, onPlay, showAlbum = true, extra, movement, movementSince, popularity, rowIndex, markPlaying = true, tapToPlay = false, density, showDuration = true }: TrackRowProps) {
	const compact = density === "compact";
	const current = usePlayer((s) => markPlaying && s.state?.item?.uri === track.uri && Boolean(track.uri));
	const playing = usePlayer((s) => Boolean(s.state?.isPlaying));
	const togglePlay = usePlayer((s) => s.togglePlay);
	// An open menu keeps its song: rows are kept by position, and in a list that moves on (the queue, recent plays)
	// another one arrives here.
	const [menuTrack, setMenuTrack] = useState<Track | null>(null);
	const hasHistory = useHistory((s) => Boolean(s.dataset?.ts.length));
	const isCurrentPlaying = current && playing;
	const Icon = isCurrentPlaying ? Pause : Play;
	const playButton = useRef<HTMLButtonElement>(null);
	const menuSong = menuTrack ?? track;
	const menuCurrent = current && menuSong.uri === track.uri;
	const menuItems = useTrackMenuItems(menuSong, menuTrack !== null, {
		playing: menuCurrent && playing,
		// Spotify starts no local file for an app, only skips to one (Up next).
		disabled: !menuSong.uri || (menuSong.isLocal && !tapToPlay),
		press: () => (menuCurrent ? void togglePlay() : onPlay(menuSong)),
	});

	return (
		<div
			role="row"
			aria-rowindex={rowIndex}
			// On the Play button its first click made the press; another would play the song again, or in Up next the
			// song after it.
			onDoubleClick={(e) => {
				if (!inRow(e) || playButton.current?.contains(e.target as Node)) return;
				// The first click has played it, unless it landed on a link or button.
				if (tapToPlay && !onControl(e.target)) return;
				// Spotify starts no local file for an app, only skips to one.
				if (track.isLocal && !tapToPlay) return;
				onPlay(track);
			}}
			// A second click of a double-click is the same press.
			onClick={
				tapToPlay
					? (e) => {
							if (e.detail <= 1 && inRow(e) && !onControl(e.target)) onPlay(track);
						}
					: undefined
			}
			className={cn(
				"group grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-3 @max-3xs:grid-cols-[1.5rem_minmax(0,1fr)_auto] @max-3xs:gap-2 rounded-xl px-2 transition-colors duration-150 hover:bg-surface-2 focus-within:bg-surface-2 sm:px-3",
				compact ? "h-12" : "h-16",
				tapToPlay && "cursor-pointer",
				showAlbum && "@2xl:grid-cols-[2.5rem_minmax(0,1.4fr)_minmax(0,1fr)_auto]",
				extra !== undefined && showAlbum && "@4xl:grid-cols-[2.5rem_minmax(0,1.4fr)_minmax(0,1fr)_8rem_auto]",
				extra !== undefined && !showAlbum && "@lg:grid-cols-[2.5rem_minmax(0,1fr)_8rem_auto]",
			)}
		>
			<div role="cell" className="relative flex h-10 flex-col items-center">
				<div className="relative grid min-h-6 w-full flex-1 place-items-center [@media(hover:none)]:static">
					{/* One colour or the other: cn() doesn't merge classes, and text-muted would win. */}
					<span className={cn("flex flex-col items-center text-sm tabular-nums group-hover:opacity-0 [@media(hover:hover)]:group-focus-within:opacity-0", current ? "text-accent-text" : "text-muted")}>
						{isCurrentPlaying ? <Equalizer /> : (position ?? <Play aria-hidden className="size-4 [@media(hover:none)]:hidden" />)}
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
						className={cn(
							"absolute inset-0 grid place-items-center rounded-full text-fg opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 group-focus-within:opacity-100",
							// Touch has no hover: there it takes in the cover beside it, whose corner always shows its mark.
							"disabled:pointer-events-none [@media(hover:none)]:z-10 [@media(hover:none)]:place-items-end [@media(hover:none)]:rounded-md [@media(hover:none)]:p-0.5 [@media(hover:none)]:opacity-100 [@media(hover:none)]:disabled:hidden",
							compact ? "[@media(hover:none)]:inset-y-0.5 [@media(hover:none)]:-right-12 [@media(hover:none)]:@max-3xs:-right-11" : "[@media(hover:none)]:-inset-y-0.5 [@media(hover:none)]:-right-14 [@media(hover:none)]:@max-3xs:-right-13",
						)}
					>
						<span aria-hidden className="grid place-items-center [@media(hover:none)]:size-5 [@media(hover:none)]:rounded-full [@media(hover:none)]:bg-black/70 [@media(hover:none)]:text-white">
							<Icon className="size-5 fill-current [@media(hover:none)]:size-2.5" />
						</span>
					</button>
				</div>
				{/* Below the Play button, not under it, so its tooltip can show. */}
				<Movement value={movement} since={movementSince} />
			</div>

			<div role="cell" className="flex min-w-0 items-center gap-3">
				<Artwork images={track.album.images} size={44} className={compact ? "size-9" : "size-11"} />
				{/* The gap, or the compact lines' heights, keep the title's and the artists' links 24 px apart, middle to
				    middle, and from the next row's (WCAG 2.5.8). */}
				<div className="min-w-0">
					<p className={cn("flex items-center gap-2 truncate font-semibold", compact && "leading-[23px]", current ? "text-accent-text" : "text-fg")}>
						{/* In a row that plays on a tap the title plays too; the stats are in its ⋯ menu. */}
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
					<p className={cn("flex min-w-0 items-center gap-1.5 text-sm text-muted", compact ? "leading-[25px]" : "mt-1")}>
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

			{/* Above artist names cut off by the narrow column beside it, so the ⋯ button keeps its whole target. */}
			<div role="cell" className="relative flex items-center justify-end gap-1">
				{popularity && track.popularity != null ? (
					<span className="mr-2 hidden w-16 @xl:block" data-tip={`Popularity ${track.popularity}/100`}>
						<span className="sr-only">Popularity {track.popularity} out of 100</span>
						<span aria-hidden className="block h-1 rounded-full bg-surface-3">
							<span className="block h-1 rounded-full bg-chart" style={{ width: `${track.popularity}%` }} />
						</span>
					</span>
				) : null}
				{/* Not on a phone, where the title needs the room. */}
				{showDuration ? <span className="hidden w-12 text-right text-sm text-muted tabular-nums @sm:block">{formatDuration(track.durationMs)}</span> : null}
				<Menu label={`More options for ${menuSong.name}`} items={menuItems} onOpenChange={(open) => setMenuTrack((was) => (open ? (was ?? track) : null))} />
			</div>
		</div>
	);
});
