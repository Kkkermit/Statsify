import { lazy, Suspense, useState, type ReactNode } from "react";
import { cn } from "../../lib/cn";
import { Skeleton } from "../ui/Feedback";
import type { Track } from "../../spotify/types";
import type { VirtualRowsProps } from "./VirtualRows";
import { TrackRow, type Density, type TrackRowProps } from "./TrackRow";

const VIRTUALIZE_AFTER = 80;
/** Rows shown plainly while the virtualiser's code loads: more than a tall window holds. */
const FIRST_ROWS = 24;

/** Whether the virtualiser has arrived, so a list can render with it without waiting. */
let virtualReady = false;

/**
 * Loaded with the first long list: most lists (the Overview's, Top's) never need it. If its code
 * can't be fetched, every row renders plainly, slower for a huge list but complete.
 */
const VirtualRows = lazy(() =>
	import("./VirtualRows").then(
		(module) => {
			virtualReady = true;
			return module;
		},
		() => ({ default: EveryRow }),
	),
);

function EveryRow({ tracks, row }: VirtualRowsProps) {
	return <>{tracks.map((track, index) => <TrackRow key={index} {...row(track, index)} />)}</>;
}

interface TrackListProps {
	tracks: Track[];
	onPlay: (track: Track) => void;
	label: string;
	showAlbum?: boolean;
	extra?: (track: Track, index: number) => ReactNode;
	movement?: (track: Track) => number | null | undefined;
	popularity?: boolean;
	numbering?: (index: number) => number;
	/** Mark the row of the song playing (false for the queue, where a song can come round again). */
	markPlaying?: boolean;
	/** A tap anywhere on a row plays it (Up next). */
	tapToPlay?: boolean;
	/** How many songs Spotify says the list holds, which can be more than have arrived so far. */
	total?: number | null;
	/** Rows and columns from a page's View options (`useSongListOptions`, which the page reads: not start-up code). */
	density?: Density;
	showDuration?: boolean;
}

/**
 * A track list on its way: rows of the same height and columns as TrackRow (number, artwork,
 * title and artist, album, length), so nothing moves when the songs arrive.
 */
export function TrackListSkeleton({ rows = 8, showAlbum = true, density }: { rows?: number; showAlbum?: boolean; density?: Density }) {
	return (
		<div role="status" aria-label="Loading songs" className="@container">
			{Array.from({ length: rows }, (_, i) => (
				<div
					key={i}
					className={cn(
						"grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-3 px-2 sm:px-3",
						density === "compact" ? "h-12" : "h-16",
						showAlbum && "@2xl:grid-cols-[2.5rem_minmax(0,1.4fr)_minmax(0,1fr)_auto]",
					)}
				>
					<Skeleton className="mx-auto h-3 w-4" />
					<div className="flex min-w-0 items-center gap-3">
						<Skeleton className={cn("shrink-0 rounded-md", density === "compact" ? "size-9" : "size-11")} />
						<div className="min-w-0 flex-1 space-y-2">
							<Skeleton className="h-3.5 w-3/5" />
							<Skeleton className="h-3 w-2/5" />
						</div>
					</div>
					{showAlbum ? <Skeleton className="hidden h-3 w-1/2 @2xl:block" /> : null}
					<div className="flex items-center justify-end gap-1">
						<Skeleton className="hidden h-3 w-9 @sm:block" />
						<span className="w-9" />
					</div>
				</div>
			))}
		</div>
	);
}

/**
 * Track table. Long lists are virtualised against the main scroll pane so a 10,000-track
 * playlist renders ~20 rows at a time.
 */
export function TrackList(props: TrackListProps) {
	const { tracks, label } = props;
	// A list that will be long is virtual from its first rows, so a row in focus or with its menu open
	// stays put as the rest arrive; but only with the virtualiser already here, as swapping its
	// stand-in rows for it would lose them just the same.
	const [early] = useState(() => virtualReady);
	const virtual = tracks.length > VIRTUALIZE_AFTER || (early && (props.total ?? 0) > VIRTUALIZE_AFTER);
	return (
		<div role="table" aria-label={label} aria-rowcount={tracks.length} className="@container">
			<div role="rowgroup">
				{virtual ? (
					<Suspense fallback={<PlainRows {...props} tracks={tracks.slice(0, FIRST_ROWS)} />}>
						<VirtualRows tracks={tracks} density={props.density} row={(track, index) => rowProps(props, track, index)} />
					</Suspense>
				) : (
					<PlainRows {...props} />
				)}
			</div>
		</div>
	);
}

function rowProps(props: TrackListProps, track: Track, index: number): TrackRowProps {
	return {
		track,
		position: props.numbering ? props.numbering(index) : index + 1,
		onPlay: props.onPlay,
		showAlbum: props.showAlbum,
		extra: props.extra?.(track, index),
		movement: props.movement?.(track),
		popularity: props.popularity,
		markPlaying: props.markPlaying,
		tapToPlay: props.tapToPlay,
		density: props.density,
		showDuration: props.showDuration,
	};
}

function PlainRows(props: TrackListProps) {
	return (
		<>
			{/* Keyed by position, like the virtual rows: when a song leaves the list (unliked from its
			    menu), the row in focus stays and shows the next song, instead of focus being lost. */}
			{props.tracks.map((track, index) => (
				<TrackRow key={index} {...rowProps(props, track, index)} />
			))}
		</>
	);
}
