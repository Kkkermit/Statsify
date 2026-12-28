import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { formatDate, formatListening, pluralize } from "../../lib/format";
import { usePageVisible } from "../../lib/hooks";
import { jumpingThroughQueue, lastPlayedUris, queuedHere, UP_NEXT_LENGTH, usePlayer } from "../../player/store";
import { endWithList } from "../../player/upNext";
import { cachedOrder, useMyPlaylists, useQueue } from "../../spotify/queries";
import type { PlaybackState, Track } from "../../spotify/types";
import { SaveToSpotify } from "../library/InstantPlaylist";
import { songLinks } from "../library/songLinks";
import { TrackList, TrackListSkeleton } from "../media/TrackList";

/** Answers for another song (a second apart) before Up next shows Spotify's list as it is. */
const CATCH_UP_TRIES = 5;

/**
 * Song rows reach into the padding of the card or panel they're in, as lists in dialogs do: their
 * own padding then lines them up with its title, and a phone's narrow card leaves titles more room.
 */
export const IN_PADDING = "-mx-2";

/**
 * What plays next: Spotify's queue, the songs added to it first, then the rest of the playlist or
 * album. Playing one skips to it, so what comes after it plays on as before.
 */
export function UpNext() {
	const uri = usePlayer((s) => s.state?.item?.uri ?? null);
	const linkedFrom = usePlayer((s) => s.state?.item?.linkedFromUri ?? null);
	const playFromQueue = usePlayer((s) => s.playFromQueue);
	const from = usePlayer((s) => s.state?.context?.uri ?? null);
	const shuffle = usePlayer((s) => Boolean(s.state?.shuffle));
	const repeat = usePlayer((s) => s.state?.repeat ?? "off");
	const playing = usePlayer((s) => Boolean(s.state?.isPlaying));
	const queue = useQueue(Boolean(uri), playing);
	const refetch = queue.refetch;
	const box = useRef<HTMLDivElement>(null);
	// Nothing is asked while the window is hidden (in the tray all day): once when it shows again.
	const visible = usePageVisible();
	// Spotify's queue moves on with every song, and changes with the list playing, shuffle and
	// repeat, which may be set on another device. A jump shows its song before the skips reach it, and
	// asks again when they have.
	useEffect(() => {
		if (uri && visible && !jumpingThroughQueue()) void refetch();
	}, [uri, from, shuffle, repeat, visible, refetch]);

	// A queue that follows another song (an answer from before the song changed) would count its
	// skips from the wrong one: until Spotify answers for this song, it's still loading.
	const data = queue.data;
	// Either may be a song relinked from the other (another copy, for the account's country).
	const names = new Set([uri, linkedFrom].filter(Boolean));
	const follows = data
		? data.currentUri === null || [data.currentUri, data.currentLinkedFrom].some((u) => u && names.has(u))
		: false;
	// Spotify's queue can lag a song change by a moment: ask again until it has caught up, but not
	// for ever (once a second, while the panel or page stays open). Still another song after a few
	// answers, it names this one another way, or it's ahead of a player state not yet asked for
	// again (the tray): its list is the one Spotify skips through. Not after a failure either, which
	// says so with a Try again: a refusal (a rate limit, even) would be asked again every second.
	const [asked, setAsked] = useState({ uri, times: 0 });
	const tries = asked.uri === uri ? asked.times : 0;
	const settled = follows || (data !== undefined && tries >= CATCH_UP_TRIES);
	// An answer from before this song started has it among those to come: what's after it still is. The
	// list, with the scroll, focus and any menu open in it, then stays as songs change.
	const place = follows ? -1 : (data?.upcoming.findIndex((t) => names.has(t.uri)) ?? -1);
	const current = settled || place >= 0;
	const order = repeat === "off" && !shuffle ? (from ? cachedOrder(from) : lastPlayedUris()) : [];
	const upcoming =
		current && data
			? endWithList(data.upcoming, { current: data.currentUri ?? uri ?? "", order, queued: queuedHere(), full: Boolean(data.full) }).slice(place + 1, place + 1 + UP_NEXT_LENGTH)
			: [];
	const behind = Boolean(data) && !settled && !queue.isFetching && !queue.isError;
	useEffect(() => {
		if (!behind || !visible || jumpingThroughQueue()) return;
		const id = window.setTimeout(() => {
			setAsked({ uri, times: tries + 1 });
			void refetch();
		}, 1_000);
		return () => window.clearTimeout(id);
	}, [behind, visible, tries, uri, refetch]);
	// Rows are kept by place, so when Spotify's answer moves the songs (one added to the queue ahead
	// of them, from a row's menu), the control in focus would name another song: it follows its own,
	// to the nearest row with it. Gone from the list, focus stays put, as in every list.
	const focused = useRef<Focused | null>(null);
	useLayoutEffect(() => {
		const active = document.activeElement;
		if (!box.current || !active || !box.current.contains(active)) return;
		// A jump moves focus itself (see play).
		const moved = jumpingThroughQueue() ? undefined : ownRow(box.current, active, focused.current);
		if (moved) return moved.focus();
		focused.current = describe(box.current, active);
	}, [data]);
	// The row's own song object, so a song queued twice plays from the row that was chosen.
	const play = (track: Track) => {
		const position = upcoming.indexOf(track);
		const ignored = jumpingThroughQueue();
		void playFromQueue(track, position);
		if (ignored || !jumpingThroughQueue()) return;
		// Rows are kept by place, so a row past those left after the skips goes, and focus would go
		// with it (out of the Queue panel, even): the song after the chosen one takes it, or the list.
		const rows = Array.from(box.current?.querySelectorAll('[role="row"]') ?? []);
		const left = upcoming.length - position - 1;
		if (rows.findIndex((row) => row.contains(document.activeElement)) < left) return;
		(left ? rows[0]?.querySelector<HTMLElement>("button:not(:disabled)") : box.current)?.focus();
	};

	return (
		<div
			ref={box}
			tabIndex={-1}
			className="rounded-xl"
			onFocus={(e) => (focused.current = describe(e.currentTarget, e.target))}
		>
			{queue.isPending || (data && !current && !queue.isError) ? (
				<div className={IN_PADDING}>
					<TrackListSkeleton rows={5} showAlbum={false} />
				</div>
			) : queue.isError ? (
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
							{/* Spotify tells of no more than these. */}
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
				<p className="text-sm text-muted">Nothing queued. Add songs from any song's ⋯ menu.</p>
			)}
		</div>
	);
}

/** A control in focus in Up next: its name (which names its song) and its row. */
interface Focused {
	label: string;
	row: number;
}

const rowOf = (box: Element, el: Element) =>
	Array.from(box.querySelectorAll('[role="row"]')).findIndex((row) => row.contains(el));

function describe(box: Element, el: Element): Focused | null {
	const label = el.getAttribute("aria-label");
	return label ? { label, row: rowOf(box, el) } : null;
}

/** The control that was in focus, on the row nearest its old one, if its song has moved. */
function ownRow(box: Element, active: Element, last: Focused | null): HTMLElement | undefined {
	if (!last || active.getAttribute("aria-label") === last.label) return undefined;
	const distance = (el: Element) => Math.abs(rowOf(box, el) - last.row);
	const same = Array.from(box.querySelectorAll<HTMLElement>("[aria-label]")).filter(
		(el) => el.getAttribute("aria-label") === last.label,
	);
	return same.sort((a, b) => distance(a) - distance(b) || rowOf(box, b) - rowOf(box, a))[0];
}

/** Where the music comes from, when Statsify can name it without asking Spotify. */
export function PlayingFrom({ context, item }: { context: PlaybackState["context"]; item: Track | null }) {
	// Only a playlist needs the list of the user's playlists to be named.
	const playlists = useMyPlaylists(context?.type === "playlist");
	if (!context || !item) return null;
	const playlist = context.type === "playlist" ? playlists.data?.find((p) => p.uri === context.uri) : undefined;
	const artist = context.type === "artist" ? item.artists.find((a) => a.uri === context.uri) : undefined;
	const from = playlist
		? { name: playlist.name, to: `/playlist/${playlist.id}` }
		: context.type === "collection" || context.uri.endsWith(":collection")
			? { name: "Liked Songs", to: "/library?tab=liked" }
			: context.type === "album" && item.album.uri === context.uri
				? { name: item.album.name, to: `/album/${item.album.id}` }
				: artist?.id
					? { name: artist.name, to: `/artist/${artist.id}` }
					: null;
	if (!from) return null;
	return (
		<p className="min-w-0 truncate text-sm text-muted">
			Playing from{" "}
			<Link to={from.to} className="font-semibold text-fg hover:underline">
				{from.name}
			</Link>
		</p>
	);
}
