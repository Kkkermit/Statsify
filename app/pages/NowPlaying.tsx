import { ArrowRight, Disc3, ExternalLink, Headphones, ListMusic, Maximize2, MicVocal, MonitorSpeaker, Play } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { AddToPlaylistButton, LikeButton } from "../components/library/LibraryActions";
import { LyricsBadge, LyricsPanel } from "../components/lyrics/LyricsPanel";
import { Artwork, Equalizer } from "../components/media/Artwork";
import { TiltCover } from "../components/media/TiltCover";
import { ArtistLinks } from "../components/media/TrackRow";
import { DevicesOnDemand } from "../components/player/DevicesOnDemand";
import { DeviceIcon } from "../components/player/DeviceIcon";
import { PlayingFrom } from "../components/player/PlayingFrom";
import { UpNext } from "../components/player/UpNext";
import { ProgressBar, TransportControls, VolumeControl } from "../components/player/PlayerControls";
import { Button, IconButton } from "../components/ui/Button";
import { EmptyState, ErrorState, Spinner } from "../components/ui/Feedback";
import { Page } from "../components/ui/Layout";
import { useKeyShortcuts } from "../components/ui/shortcutKeys";
import { cn } from "../lib/cn";
import { useLyrics } from "../lyrics/useLyrics";
import { openExternal } from "../lib/platform";
import { usePreview } from "../player/preview";
import { openQueueWindow, useQueueBeside } from "../player/queueView";
import { usePlayer } from "../player/store";
import { useTopTracks } from "../spotify/queries";
import type { Track } from "../spotify/types";
import { openImmersive } from "../visuals/fullscreen";
import { CustomisableSections, type SectionDef } from "../components/customise/CustomisableSections";
import { CustomiseButton } from "../components/customise/CustomiseButton";

/** The cards beside the player, in their default order (ids are kept in saved layouts). */
const CARDS = ["lyrics", "queue"];

/** A few lines of lyrics, in time with the song, with a way into the full view. */
function LyricsCard({ track }: { track: Track }) {
	const lyrics = useLyrics(track);
	if (lyrics.status === "unsupported") return null;
	return (
		<section aria-labelledby="lyrics-heading" className="card overflow-hidden p-5 sm:p-6">
			{/* What kind of lyrics these are goes with the title, so on a phone the two links wrap
			    together under them rather than one at a time. */}
			<div className="flex flex-wrap items-center justify-between gap-3">
				<div className="flex items-center gap-3">
					<h2 id="lyrics-heading" className="flex items-center gap-2 text-xl font-bold">
						<MicVocal aria-hidden className="size-5 text-accent-text" /> Lyrics
					</h2>
					<LyricsBadge state={lyrics} />
				</div>
				<div className="flex items-center gap-3">
					<Link to="/lyrics" className="inline-flex items-center gap-1 text-sm font-semibold whitespace-nowrap text-muted hover:text-fg hover:underline">
						Full lyrics <ArrowRight aria-hidden className="size-4" />
					</Link>
					<IconButton label="Full-screen lyrics" size="sm" onClick={() => void openImmersive("lyrics")}>
						<Maximize2 aria-hidden className="size-4" />
					</IconButton>
				</div>
			</div>
			<LyricsPanel track={track} state={lyrics} variant="card" className="mt-3" />
		</section>
	);
}

export default function NowPlaying() {
	const track = usePlayer((s) => s.state?.item);
	const playing = usePlayer((s) => Boolean(s.state?.isPlaying));
	const context = usePlayer((s) => s.state?.context);
	const device = usePlayer((s) => s.state?.device);
	const loaded = usePlayer((s) => s.loaded);
	const failure = usePlayer((s) => s.error);
	const refresh = usePlayer((s) => s.refresh);
	const playTracks = usePlayer((s) => s.playTracks);
	const top = useTopTracks("short_term");
	const preview = usePreview((s) => s.open);
	const [devicesOpen, setDevicesOpen] = useState(false);
	const navigate = useNavigate();
	const keys = useKeyShortcuts();
	const queueBeside = useQueueBeside();
	const topTracks = top.data;

	if (!track && !loaded) {
		// The first poll hasn't answered yet: "Nothing is playing" would be a guess.
		return (
			<Page title="Now playing">
				<div className="grid h-60 place-items-center">
					<Spinner label="Checking your player" />
				</div>
			</Page>
		);
	}

	// Spotify didn't say what's playing: "Nothing is playing" would be a guess too.
	if (!track && failure) {
		return (
			<Page title="Now playing">
				<ErrorState pageHeading error={failure} onRetry={() => void refresh()} />
			</Page>
		);
	}

	if (!track) {
		return (
			<Page title="Now playing">
				<h1 tabIndex={-1} data-page-heading className="sr-only">
					Now playing
				</h1>
				<EmptyState
					icon={<Disc3 />}
					title="Nothing is playing"
					action={
						<div className="flex flex-wrap justify-center gap-3">
							{topTracks?.length ? (
								<Button icon={<Play aria-hidden className="size-4 fill-current" />} onClick={() => void playTracks(topTracks)}>
									Play your top tracks
								</Button>
							) : null}
							<Button variant="outline" icon={<MonitorSpeaker aria-hidden className="size-4" />} onClick={() => setDevicesOpen(true)}>
								Choose a device
							</Button>
						</div>
					}
				>
					Start music here or on any device signed in to your Spotify account.
				</EmptyState>
				<DevicesOnDemand open={devicesOpen} onOpen={() => setDevicesOpen(true)} onClose={() => setDevicesOpen(false)} />
			</Page>
		);
	}

	const cards: SectionDef[] = [];
	// Beside the page already, the same list doesn't show twice (the card keeps its place meanwhile).
	if (!queueBeside)
		cards.push({
			id: "queue",
			title: "Up next",
			content: (
				<section aria-labelledby="queue-heading" className="card p-5 sm:p-6">
					<div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
						<h2 id="queue-heading" className="flex items-center gap-2 text-xl font-bold">
							<ListMusic aria-hidden className="size-5 text-accent-text" /> Up next
						</h2>
						<PlayingFrom context={context ?? null} item={track ?? null} />
					</div>
					<div className="mt-4">
						<UpNext />
					</div>
				</section>
			),
		});
	// A podcast has no lyrics: its card isn't there (it keeps its place for the next song).
	if (track.kind === "track" && track.name) cards.unshift({ id: "lyrics", title: "Lyrics", content: <LyricsCard key={track.id || track.uri} track={track} /> });

	return (
		<Page title={`${track.name} · Now playing`}>
			{/* A list of songs needs a wider column than lyrics, all that's here with the queue beside the page. */}
			<div className={cn("grid grid-cols-1 gap-10", cards.length > 0 && (queueBeside ? "@2xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]" : "@4xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]"))}>
				<section aria-label="Now playing" className="flex flex-col items-center text-center">
					{/* As big as the window's height allows the song's name and heart to show under it
					    without scrolling (at full size, a 768 px laptop screen hides the name under the
					    player bar). */}
					<div className="relative w-full max-w-[min(28rem,max(14rem,calc(100dvh-26rem)))]">
						<div aria-hidden className="absolute -inset-x-4 -inset-y-10 -z-10 opacity-70 sm:-inset-10" style={{ background: "radial-gradient(closest-side, var(--accent-glow), transparent)" }} />
						<TiltCover className="rounded-2xl">
							<Artwork key={track.id} images={track.album.images} size={448} priority alt={`${track.album.name} cover`} className="aspect-square w-full animate-pop rounded-2xl shadow-pop" />
						</TiltCover>
					</div>
					{/* Muted, not the eyebrow's subtle grey: the cover's shadow reaches this line, and on
					    Light that takes subtle text under 4.5:1. */}
					<p className="eyebrow mt-8 flex items-center gap-2 text-muted">
						{playing ? <Equalizer /> : null}
						{playing ? "Playing" : "Paused"}
						{context ? <span className="font-medium tracking-normal normal-case">· from {context.type}</span> : null}
					</p>
					<h1 tabIndex={-1} data-page-heading className="mt-3 max-w-xl text-3xl font-extrabold tracking-tight text-balance outline-none sm:text-4xl">
						{track.name}
					</h1>
					{/* Wraps (ArtistLinks keeps to one line elsewhere): every artist, however long the names. */}
					<p className="mt-2 max-w-xl text-lg text-muted [overflow-wrap:anywhere] [&>span]:whitespace-normal">
						<ArtistLinks track={track} />
					</p>
					{/* A podcast's "album" is its show, named above already; a local file's has no page. */}
					{track.kind === "episode" ? null : track.album.id ? (
						<Link to={`/album/${track.album.id}`} className="mt-1 max-w-xl text-sm text-subtle [overflow-wrap:anywhere] hover:text-fg hover:underline">
							{track.album.name}
							{track.album.releaseYear ? ` · ${track.album.releaseYear}` : ""}
						</Link>
					) : (
						<p className="mt-1 max-w-xl text-sm text-subtle [overflow-wrap:anywhere]">{track.album.name}</p>
					)}
					<div className="mt-4 flex flex-wrap items-center justify-center gap-2">
						<LikeButton track={track} size="md" />
						<AddToPlaylistButton track={track} />
					</div>

					<div className="mt-8 w-full max-w-xl space-y-4">
						<ProgressBar />
						<TransportControls size="lg" />
						<div className="flex flex-wrap items-center justify-center gap-2 pt-2">
							<VolumeControl />
							<Button variant="ghost" size="sm" icon={device ? <DeviceIcon type={device.type} className="size-4" /> : <MonitorSpeaker aria-hidden className="size-4" />} onClick={() => setDevicesOpen(true)}>
								{device?.name ?? "Choose device"}
							</Button>
							<Button variant="ghost" size="sm" icon={<Maximize2 aria-hidden className="size-4" />} onClick={() => void openImmersive()} aria-keyshortcuts={keys("F")}>
								Full-screen player
							</Button>
							<Button variant="ghost" size="sm" icon={<MicVocal aria-hidden className="size-4" />} onClick={() => navigate("/lyrics")}>
								Lyrics
							</Button>
							{/* A phone's player bar has no room for it, and Up next is a long scroll down. */}
							<Button variant="ghost" size="sm" className="md:hidden" icon={<ListMusic aria-hidden className="size-4" />} onClick={openQueueWindow}>
								Queue
							</Button>
							{/* Spotify has no preview of a local file. */}
							{track.isLocal ? null : (
								<Button variant="ghost" size="sm" icon={<Headphones aria-hidden className="size-4" />} onClick={() => preview(track)}>
									Preview
								</Button>
							)}
							<Button variant="ghost" size="sm" icon={<ExternalLink aria-hidden className="size-4" />} onClick={() => void openExternal(track.uri || track.url)}>
								Open in Spotify
							</Button>
						</div>
					</div>
				</section>

				{cards.length ? (
					<div className="grid grid-cols-1 content-start gap-6">
						<div className="flex justify-end">
							<CustomiseButton page="now-playing" />
						</div>
						<CustomisableSections page="now-playing" defaults={CARDS} sections={cards} />
					</div>
				) : null}
			</div>
			<DevicesOnDemand open={devicesOpen} onOpen={() => setDevicesOpen(true)} onClose={() => setDevicesOpen(false)} />
		</Page>
	);
}
