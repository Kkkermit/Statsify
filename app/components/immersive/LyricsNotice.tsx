import { AudioLines, CircleAlert, ExternalLink, MicVocal, Podcast, RefreshCw, SearchX } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../lib/cn";
import { openExternal } from "../../lib/platform";
import { LRCLIB_URL, LyricsError } from "../../lyrics/lrclib";
import type { LyricsState } from "../../lyrics/useLyrics";
import { useSettings } from "../../settings/store";
import { useAuth } from "../../spotify/auth";

/**
 * A small note saying why there are no lyrics to show, and what can be done about it, for the
 * full-screen player, which shows the cover instead. Nothing while the lyrics load or when there
 * are words. The reason is a polite status, read out once without interrupting; the button sits
 * outside it, so it isn't read out with it.
 */
export function LyricsNotice({ state, className }: { state: LyricsState; className?: string }) {
	const { status, lyrics, error, retry } = state;
	const set = useSettings((s) => s.set);
	const demo = useAuth((s) => s.status === "demo");
	const action = (label: string, onClick: () => void, icon?: ReactNode) => (
		<button type="button" onClick={onClick} className="inline-flex min-h-6 items-center gap-1.5 rounded-full font-semibold text-fg underline underline-offset-2 hover:text-accent-text">
			{icon}
			{label}
		</button>
	);
	let icon: ReactNode;
	let text: string;
	let button: ReactNode = null;
	if (status === "off") {
		icon = <MicVocal />;
		text = "Lyrics are turned off.";
		button = action("Turn on lyrics", () => set("lyrics", true));
	} else if (status === "unsupported") {
		icon = <Podcast />;
		text = "No lyrics for podcasts.";
	} else if (status === "error") {
		icon = <CircleAlert />;
		text = `Couldn't load the lyrics. ${error instanceof LyricsError ? error.message : "Something went wrong looking them up."}`;
		button = action("Try again", retry, <RefreshCw aria-hidden className="size-3.5" />);
	} else if (status === "ready" && lyrics?.kind === "instrumental") {
		icon = <AudioLines />;
		text = "Instrumental: no lyrics in this one.";
	} else if (status === "ready" && lyrics?.kind === "missing") {
		icon = <SearchX />;
		text = "Lyrics aren't available for this song.";
		if (!demo) button = action("Add them on LRCLIB", () => void openExternal(LRCLIB_URL), <ExternalLink aria-hidden className="size-3.5" />);
	} else return null;
	return (
		<div className={cn("inline-flex max-w-full flex-wrap items-center justify-center gap-x-3 gap-y-1 rounded-2xl bg-surface-2/80 px-4 py-2 text-sm", className)}>
			<p role="status" className="inline-flex items-center gap-2 text-left text-fg">
				<span aria-hidden className={cn("shrink-0 [&_svg]:size-4", status === "error" ? "text-danger" : "text-accent-text")}>
					{icon}
				</span>
				{text}
			</p>
			{button}
		</div>
	);
}
