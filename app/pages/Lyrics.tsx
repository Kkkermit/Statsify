import { Maximize2, MicVocal, Play } from "lucide-react";
import { useLayoutEffect } from "react";
import { LyricsBadge, LyricsPanel, LyricsTiming } from "../components/lyrics/LyricsPanel";
import { LyricsSkeleton } from "../components/lyrics/LyricsSkeleton";
import { Artwork } from "../components/media/Artwork";
import { ArtistLinks } from "../components/media/TrackRow";
import { Button, IconButton } from "../components/ui/Button";
import { EmptyState, ErrorState, Skeleton } from "../components/ui/Feedback";
import { cn } from "../lib/cn";
import { useDocumentTitle } from "../lib/hooks";
import { pickImage } from "../lib/images";
import { useLyrics } from "../lyrics/useLyrics";
import { usePollingBoost } from "../player/polling";
import { usePlayer } from "../player/store";
import { unnamed } from "../player/unnamed";
import { useSettings } from "../settings/store";
import { useTopTracks } from "../spotify/queries";
import { openImmersive, useSeeThrough } from "../visuals/fullscreen";

function NothingPlaying() {
	const top = useTopTracks("short_term");
	const playTracks = usePlayer((s) => s.playTracks);
	const failure = usePlayer((s) => s.error);
	const refresh = usePlayer((s) => s.refresh);
	const mystery = usePlayer((s) => unnamed(s.state));
	const tracks = top.data;
	// Spotify didn't say what's playing: "Nothing" would be a guess.
	if (failure) return <ErrorState error={failure} onRetry={() => void refresh()} />;
	return (
		<EmptyState
			icon={<MicVocal />}
			title={mystery?.title ?? "Nothing is playing"}
			className="min-h-full"
			action={
				tracks?.length && !mystery ? (
					<Button icon={<Play aria-hidden className="size-4 fill-current" />} onClick={() => void playTracks(tracks)}>
						Play your top tracks
					</Button>
				) : null
			}
		>
			{mystery?.detail ?? "Play a song and its lyrics show up here, in time with the music."}
		</EmptyState>
	);
}

export default function Lyrics() {
	const track = usePlayer((s) => s.state?.item ?? null);
	const loaded = usePlayer((s) => s.loaded);
	const perf = useSettings((s) => s.performance);
	// See-through, the page is the window's glass like every other: artwork and shade would make it a solid slab.
	const seeThrough = useSeeThrough(useSettings((s) => s.transparency));
	const lyrics = useLyrics(track);
	usePollingBoost(true);
	useDocumentTitle(track ? `Lyrics · ${track.name}` : "Lyrics");
	const art = pickImage(track?.album.images, 300);
	const synced = lyrics.status === "ready" && lyrics.lyrics?.kind === "synced";
	// The page scrolls inside itself, so <main> needn't keep a scrollbar's room beside its background (AppShell).
	useLayoutEffect(() => {
		const { dataset } = document.documentElement;
		dataset.fillsMain = "true";
		return () => void delete dataset.fillsMain;
	}, []);

	return (
		// Fills the scrolling area, so that the artwork reaches the player, and the lyrics scroll inside it. In a short
		// window it takes the space it's given, or <main> would scroll too: at 400 % zoom it has to, as the header
		// alone nearly fills it.
		<div className="@container relative isolate flex h-full min-h-[24rem] flex-col overflow-hidden short:min-h-0 [@media(max-height:20rem)]:!min-h-[24rem]">
			{art && !perf && !seeThrough ? (
				<img src={art} alt="" aria-hidden data-testid="lyrics-backdrop" className="pointer-events-none absolute inset-0 -z-10 size-full scale-125 forced-colors:hidden object-cover opacity-45 blur-[90px] saturate-150" />
			) : null}
			{seeThrough ? null : (
				<div aria-hidden data-testid="lyrics-shade" className="pointer-events-none absolute inset-0 -z-10 forced-colors:hidden" style={{ background: "linear-gradient(to bottom, rgb(var(--scrim) / 0.3), rgb(var(--scrim) / 0.7))" }} />
			)}

			{/* One slim row in a short window, where more would leave the lyrics a line or two. In line with the top bar and
			    the lyrics, which have a scrollbar's room. */}
			<div className="shrink-0 overflow-hidden [scrollbar-gutter:stable]">
				<header className="mx-auto flex w-full max-w-[min(100%,calc(72rem+5rem))] flex-wrap items-center gap-x-4 gap-y-3 px-4 pt-5 pb-3 sm:px-6 lg:px-10 short:flex-nowrap short:pt-2 short:pb-2 [@media(max-height:20rem)]:!flex-wrap">
					{track ? (
						<Artwork images={track.album.images} size={64} className="size-12 shrink-0 rounded-lg shadow-card sm:size-14 short:!size-10" />
					) : loaded ? null : (
						<Skeleton className="size-12 shrink-0 rounded-lg sm:size-14 short:!size-10" />
					)}
					{/* As tall while the player is asked as with a song, so that the lyrics under it start in place. */}
					<div className={cn("min-w-0 flex-[1_1_10rem]", !loaded && "min-h-16 short:min-h-0")}>
						{/* Muted, not subtle: a bright cover behind it would take subtle text under 4.5:1. */}
						{track ? <p className="eyebrow text-muted short:hidden">Lyrics</p> : null}
						<h1 tabIndex={-1} data-page-heading className="truncate text-lg font-extrabold tracking-tight outline-none sm:text-xl">
							{track?.name ?? "Lyrics"}
						</h1>
						{track ? (
							<p className="truncate text-sm text-muted">
								<ArtistLinks track={track} />
							</p>
						) : null}
					</div>
					{/* A row of its own where the name leaves no room, there from the start: the badge and the timing come with the
					    lyrics, and would push them down. */}
					{track || !loaded ? (
						<div className="flex flex-wrap items-center gap-2 @max-4xl:min-h-10 @max-4xl:w-full short:!w-auto short:flex-nowrap">
							{track ? (
								<IconButton label="Full-screen lyrics" className="border border-line-strong @4xl:hidden" onClick={() => void openImmersive("lyrics")}>
									<Maximize2 aria-hidden className="size-4" />
								</IconButton>
							) : null}
							<LyricsBadge state={lyrics} className="max-md:short:hidden" />
							{synced ? <LyricsTiming /> : null}
							{track ? (
								<Button variant="outline" size="sm" className="@max-4xl:hidden" icon={<Maximize2 aria-hidden className="size-4" />} onClick={() => void openImmersive("lyrics")}>
									Full-screen lyrics
								</Button>
							) : null}
						</div>
					) : null}
				</header>
			</div>

			{/* For a message taller than a short phone's space: lyrics scroll inside themselves. */}
			<div className="relative min-h-0 flex-1 overflow-y-auto">
				{!loaded ? (
					<LyricsSkeleton variant="full" />
				) : !track ? (
					<NothingPlaying />
				) : (
					<LyricsPanel key={track.id || track.uri} track={track} state={lyrics} variant="full" className="h-full" />
				)}
			</div>
		</div>
	);
}
