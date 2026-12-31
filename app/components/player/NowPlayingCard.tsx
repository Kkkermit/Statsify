import { Disc3, Play, RefreshCw } from "lucide-react";
import { Link } from "react-router";
import { errorMessage } from "../../lib/errors";
import { usePlayer } from "../../player/store";
import { unnamed } from "../../player/unnamed";
import type { Track } from "../../spotify/types";
import { Artwork, Equalizer } from "../media/Artwork";
import { TiltCover } from "../media/TiltCover";
import { AlbumLink, ArtistLinks } from "../media/TrackRow";
import { LikeButton } from "../library/LibraryActions";
import { Button } from "../ui/Button";
import { ProgressBar, TransportControls } from "./PlayerControls";

/** Laid out by the room its widget (the `@container`) gives it, which can be as narrow as a phone. */
export function NowPlayingCard({ fallbackTracks }: { fallbackTracks?: Track[] }) {
	const track = usePlayer((s) => s.state?.item);
	const playing = usePlayer((s) => Boolean(s.state?.isPlaying));
	const device = usePlayer((s) => s.state?.device);
	const loaded = usePlayer((s) => s.loaded);
	const failure = usePlayer((s) => s.error);
	const problem = failure ? errorMessage(failure) : null;
	const mystery = usePlayer((s) => unnamed(s.state));
	const refresh = usePlayer((s) => s.refresh);
	const playTracks = usePlayer((s) => s.playTracks);

	if (!track) {
		return (
			<div className="card relative flex flex-col items-start gap-4 overflow-hidden p-5 sm:p-6 @lg:flex-row @lg:items-center">
				<div className="flex min-w-0 flex-1 items-start gap-4 @lg:items-center">
					<div aria-hidden className="grid size-12 shrink-0 place-items-center rounded-2xl bg-surface-2 text-accent-text @lg:size-16">
						<Disc3 className="size-6 @lg:size-8" />
					</div>
					<div className="min-w-0">
						<p className="eyebrow">Now playing</p>
						{/* Spotify didn't say what's playing: "Nothing" would be a guess. */}
						<p className="mt-1 text-lg font-bold">
							{problem ? "Couldn't check your player" : mystery ? mystery.title : loaded ? "Nothing playing right now" : "Checking your player…"}
						</p>
						<p className="text-sm text-muted">
							{problem ? `${problem.title}. ${problem.detail}` : mystery ? mystery.detail : "Start something here, or play on any device and it shows up instantly."}
						</p>
					</div>
				</div>
				{problem ? (
					<Button variant="outline" size="sm" icon={<RefreshCw aria-hidden className="size-4" />} onClick={() => void refresh()}>
						Try again
					</Button>
				) : fallbackTracks?.length && !mystery ? (
					<Button icon={<Play aria-hidden className="size-4 fill-current" />} onClick={() => void playTracks(fallbackTracks)}>
						Play your top tracks
					</Button>
				) : null}
			</div>
		);
	}

	return (
		<div className="card relative overflow-hidden p-5 sm:p-6">
			<div aria-hidden className="pointer-events-none absolute -top-24 -right-24 size-72 opacity-50" style={{ background: "radial-gradient(closest-side, var(--accent-glow), transparent)" }} />
			{/* On a phone the controls have a line of their own under the cover and the title. */}
			<div className="relative grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-3 @lg:gap-x-5 @lg:gap-y-4">
				<Link to="/now-playing" aria-label="Open now playing" className="transition-transform duration-300 hover:scale-[1.03] @lg:row-span-2">
					<TiltCover className="rounded-xl">
						<Artwork images={track.album.images} size={144} priority className="size-18 shadow-pop @lg:size-36" />
					</TiltCover>
				</Link>
				<div className="min-w-0">
					<p className="eyebrow flex items-center gap-2">
						{playing ? <Equalizer /> : null}
						<span className="shrink-0">{playing ? "Now playing" : "Paused"}</span>
						{device ? <span className="truncate font-medium tracking-normal normal-case">· on {device.name}</span> : null}
					</p>
					<div className="flex min-w-0 items-center gap-2 @lg:mt-2">
						<h2 className="min-w-0 text-lg leading-tight font-extrabold tracking-tight @max-lg:line-clamp-2 @lg:truncate @lg:text-2xl sm:@lg:text-3xl">{track.name}</h2>
						<LikeButton track={track} size="md" />
					</div>
					<p className="truncate text-sm text-muted @lg:mt-1 @lg:text-base">
						<ArtistLinks track={track} /> · <AlbumLink track={track} />
					</p>
				</div>
				<div className="flex flex-col gap-2 @max-lg:col-span-2 @lg:items-start lg:@2xl:flex-row lg:@2xl:items-center lg:@2xl:gap-6">
					<TransportControls />
					<ProgressBar className="lg:@2xl:max-w-md" />
				</div>
			</div>
		</div>
	);
}
