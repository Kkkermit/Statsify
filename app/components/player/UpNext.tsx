import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { formatDate, formatListening, pluralize } from "../../lib/format";
import { usePageVisible } from "../../lib/hooks";
import { endWithList, follows, goesRound, lastPlayedUris, placeOf, queuedHere, UP_NEXT_LENGTH } from "../../player/queue";
import { jumpingThroughQueue, usePlayer } from "../../player/store";
import { useFullscreen } from "../../visuals/fullscreen";
import { cachedOrder, useAlbum, useQueue } from "../../spotify/queries";
import type { Track } from "../../spotify/types";
import { SaveToSpotify } from "../library/InstantPlaylist";
import { songLinks } from "../library/songLinks";
import { TrackList, TrackListSkeleton } from "../media/TrackList";

/** Answers for another song, a second apart, before Spotify's list is shown as it is. */
const CATCH_UP_TRIES = 5;

/** Rows reach into the padding of their card or panel: their own then lines them up with its title. */
export const IN_PADDING = "-mx-2";

/**
 * Spotify's queue: the songs added to it, then the rest of the playlist or album. Playing one skips to it, so
 * what comes after it plays on as before.
 */
export function UpNext() {
	const item = usePlayer((s) => s.state?.item ?? null);
	const uri = item?.uri ?? null;
	const playFromQueue = usePlayer((s) => s.playFromQueue);
	const from = usePlayer((s) => s.state?.context?.uri ?? null);
	const shuffle = usePlayer((s) => Boolean(s.state?.shuffle));
	const repeat = usePlayer((s) => s.state?.repeat ?? "off");
	const playing = usePlayer((s) => Boolean(s.state?.isPlaying));
	// Unseen under the full-screen player.
	const covered = useFullscreen((s) => s.view !== null);
	const queue = useQueue(Boolean(uri) && !covered, playing);
	const refetch = queue.refetch;
	const box = useRef<HTMLDivElement>(null);
	const visible = usePageVisible();
	const data = queue.data;
	const inStep = Boolean(data && follows(data, item));
	// Just after a song change, Spotify's answer can still follow the song before: ask again a few times, then
	// show the list as it is. Not after a failure: a rate limit would be asked again.
	const [asked, setAsked] = useState({ uri, times: 0 });
	const tries = asked.uri === uri ? asked.times : 0;
	const settled = inStep || (data !== undefined && tries >= CATCH_UP_TRIES);
	// Meanwhile the new song is in that answer, with what comes after it: the list stays, with its scroll, focus
	// and open menu.
	const place = data && !inStep ? placeOf(data, item) : -1;
	const current = settled || place >= 0;
	const inOrder = repeat === "off" && !shuffle;
	const known = !inOrder ? [] : from ? cachedOrder(from) : lastPlayedUris();
	// An album's own order tells where an answer that goes round it ends.
	const album = inOrder && !known.length && data?.full && goesRound(data) && from?.startsWith("spotify:album:") ? from.split(":")[2] : undefined;
	const order = useAlbum(album).data?.tracks.map((t) => t.uri) ?? known;
	const upcoming =
		current && data
			? endWithList(data.upcoming, { current: data.currentUri ?? uri ?? "", order, queued: queuedHere(), full: data.full }).slice(place + 1, place + 1 + UP_NEXT_LENGTH)
			: [];
	// Spotify may not have started the song on show yet.
	const awaited = usePlayer((s) => Boolean(s.starting?.song));
	const behind = Boolean(data) && !settled && !awaited && !queue.isFetching && !queue.isError;
	useEffect(() => {
		if (!behind || !visible || jumpingThroughQueue()) return;
		const id = window.setTimeout(() => {
			setAsked({ uri, times: tries + 1 });
			void refetch();
		}, 1_000);
		return () => window.clearTimeout(id);
	}, [behind, visible, tries, uri, refetch]);
	// Rows are kept by position, so when Spotify's answer moves the songs, focus follows its song to the nearest
	// row with it. If the song has left the list, focus stays put.
	const focused = useRef<Focused | null>(null);
	/** The row a song was chosen from goes with the songs passed over. */
	const rowGoes = useRef(false);
	useLayoutEffect(() => {
		const active = document.activeElement;
		if (!box.current) return;
		// Focus went with the row: the song after the chosen one takes it, or the list.
		if (rowGoes.current && jumpingThroughQueue() && (!active || active === document.body)) {
			(box.current.querySelector<HTMLElement>('[role="row"] button:not(:disabled)') ?? box.current).focus();
			return;
		}
		if (!active || !box.current.contains(active)) return;
		const moved = jumpingThroughQueue() ? undefined : findMoved(box.current, active, focused.current);
		if (moved) return moved.focus();
		focused.current = focusedControl(box.current, active);
	}, [data, place]);
	// By object, so a song queued twice plays from the row that was chosen.
	const play = (track: Track) => {
		const row = upcoming.indexOf(track);
		// An open menu keeps its song while a new answer moves the list on: the same song in it, another object.
		const position = row < 0 ? upcoming.findIndex((t) => t.uri === track.uri) : row;
		if (!jumpingThroughQueue()) {
			// As many rows as there are skips go from the end, once the jump starts.
			const rows = Array.from(box.current?.querySelectorAll('[role="row"]') ?? []);
			rowGoes.current = rows.findIndex((row) => row.contains(document.activeElement)) >= upcoming.length - position - 1;
		}
		void playFromQueue(track, position);
	};

	return (
		<div
			ref={box}
			tabIndex={-1}
			className="rounded-xl"
			onFocus={(e) => (focused.current = focusedControl(e.currentTarget, e.target))}
		>
			{queue.isPending || (data && !current && !queue.isError) ? (
				<div className={IN_PADDING}>
					<TrackListSkeleton rows={5} showAlbum={false} />
				</div>
			) : queue.isError && !inStep ? (
				<p role="alert" className="text-sm text-muted">
					Couldn't load the queue right now.{" "}
					<button
						type="button"
						className="font-semibold text-fg underline underline-offset-2"
						onClick={() => void refetch()}
					>
						Try again
					</button>
				</p>
			) : repeat === "track" && upcoming.length && upcoming.every((t) => t.uri === uri) ? (
				<p className="text-sm text-muted">This song plays again until you turn repeat off.</p>
			) : upcoming.length ? (
				<>
					<div className="mb-2 flex items-center justify-between gap-3">
						<p className="text-sm text-muted">
							{/* Spotify gives no more than these. */}
							{upcoming.length === UP_NEXT_LENGTH ? "Next " : null}
							{pluralize(upcoming.length, "song")}, {formatListening(upcoming.reduce((ms, t) => ms + t.durationMs, 0))}
						</p>
						<SaveToSpotify short title="Up next" playlistName={`Queue, ${formatDate(new Date())}`} description="Saved from the queue with Statsify." tracks={songLinks([uri, ...upcoming.map((t) => t.uri)])} />
					</div>
					<div className={IN_PADDING}>
						<TrackList label="Up next" tracks={upcoming} showAlbum={false} markPlaying={false} tapToPlay onPlay={play} />
					</div>
				</>
			) : (
				<p className="text-sm text-muted">{data?.unread ? "Statsify can't show what Spotify plays next." : "Nothing queued. Add songs from any song's ⋯ menu."}</p>
			)}
		</div>
	);
}

/** A control in focus: its label names its song. */
interface Focused {
	label: string;
	row: number;
}

const rowOf = (box: Element, el: Element) =>
	Array.from(box.querySelectorAll('[role="row"]')).findIndex((row) => row.contains(el));

function focusedControl(box: Element, el: Element): Focused | null {
	const label = el.getAttribute("aria-label");
	return label ? { label, row: rowOf(box, el) } : null;
}

/** The control that was in focus, once its song has moved to another row. */
function findMoved(box: Element, active: Element, last: Focused | null): HTMLElement | undefined {
	if (!last || active.getAttribute("aria-label") === last.label) return undefined;
	const distance = (el: Element) => Math.abs(rowOf(box, el) - last.row);
	const same = Array.from(box.querySelectorAll<HTMLElement>("[aria-label]")).filter(
		(el) => el.getAttribute("aria-label") === last.label,
	);
	return same.sort((a, b) => distance(a) - distance(b) || rowOf(box, b) - rowOf(box, a))[0];
}
