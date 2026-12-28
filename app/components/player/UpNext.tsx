import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { formatDate, formatListening, pluralize } from "../../lib/format";
import { usePageVisible } from "../../lib/hooks";
import { endWithList, follows, goesRound, lastPlayedUris, placeOf, queuedHere, UP_NEXT_LENGTH } from "../../player/queue";
import { jumpingThroughQueue, usePlayer } from "../../player/store";
import { useFullscreen } from "../../visuals/fullscreen";
import { cachedOrder, useAlbum, useMyPlaylists, useQueue } from "../../spotify/queries";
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
	const item = usePlayer((s) => s.state?.item ?? null);
	const uri = item?.uri ?? null;
	const playFromQueue = usePlayer((s) => s.playFromQueue);
	const from = usePlayer((s) => s.state?.context?.uri ?? null);
	const shuffle = usePlayer((s) => Boolean(s.state?.shuffle));
	const repeat = usePlayer((s) => s.state?.repeat ?? "off");
	const playing = usePlayer((s) => Boolean(s.state?.isPlaying));
	// Under the full-screen player nobody sees it.
	const covered = useFullscreen((s) => s.view !== null);
	const queue = useQueue(Boolean(uri) && !covered, playing);
	const refetch = queue.refetch;
	const box = useRef<HTMLDivElement>(null);
	// Nothing is asked while the window is hidden (in the tray all day): once when it shows again.
	const visible = usePageVisible();
	const data = queue.data;
	const inStep = Boolean(data && follows(data, item));
	// Just after a song change, Spotify's answer can still follow the song before: ask again every
	// second, a few times. One that never names this song is Spotify's own idea of what's next, so
	// it's shown after that. Not after a failure: a rate limit, even, would be asked again.
	const [asked, setAsked] = useState({ uri, times: 0 });
	const tries = asked.uri === uri ? asked.times : 0;
	const settled = inStep || (data !== undefined && tries >= CATCH_UP_TRIES);
	// Meanwhile this song is among those to come in that answer, and what's after it still is. So
	// the list stays as songs change, with its scroll, focus and open menu.
	const place = data && !inStep ? placeOf(data, item) : -1;
	const current = settled || place >= 0;
	const inOrder = repeat === "off" && !shuffle;
	const known = !inOrder ? [] : from ? cachedOrder(from) : lastPlayedUris();
	// An album played from another device: its order tells where a list that goes round it ends.
	const album = inOrder && !known.length && data?.full && goesRound(data) && from?.startsWith("spotify:album:") ? from.split(":")[2] : undefined;
	const order = useAlbum(album).data?.tracks.map((t) => t.uri) ?? known;
	const upcoming =
		current && data
			? endWithList(data.upcoming, { current: data.currentUri ?? uri ?? "", order, queued: queuedHere(), full: data.full }).slice(place + 1, place + 1 + UP_NEXT_LENGTH)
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
	/** A song was chosen from a row that goes with the songs passed over. */
	const rowGoes = useRef(false);
	useLayoutEffect(() => {
		const active = document.activeElement;
		if (!box.current) return;
		// Focus went with the row (out of the Queue window, even): the song after the chosen one takes
		// it, or the list.
		if (rowGoes.current && jumpingThroughQueue() && (!active || active === document.body)) {
			(box.current.querySelector<HTMLElement>('[role="row"] button:not(:disabled)') ?? box.current).focus();
			return;
		}
		if (!active || !box.current.contains(active)) return;
		const moved = jumpingThroughQueue() ? undefined : ownRow(box.current, active, focused.current);
		if (moved) return moved.focus();
		focused.current = describe(box.current, active);
	}, [data, place]);
	// The row's own song object, so a song queued twice plays from the row that was chosen.
	const play = (track: Track) => {
		const position = upcoming.indexOf(track);
		if (!jumpingThroughQueue()) {
			// Rows are kept by place: those past the songs left after the skips go, once the jump starts
			// (it may first wait for a look at the player).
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
			onFocus={(e) => (focused.current = describe(e.currentTarget, e.target))}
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
				<p className="text-sm text-muted">{data?.unread ? "Statsify can't show what Spotify plays next." : "Nothing queued. Add songs from any song's ⋯ menu."}</p>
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
