import { CircleAlert, LoaderCircle, RefreshCw } from "lucide-react";
import { errorMessage } from "../../lib/errors";
import { formatDate, formatRelative, formatTime, pluralize } from "../../lib/format";
import type { ReleasesView } from "../../releases/useReleases";
import { Button } from "../ui/Button";
import { Notice } from "../ui/Feedback";

/** "at 3:42 PM", "tomorrow at 9:15 AM", or further off "on Saturday, 9:15 AM". */
function when(t: number, now: number): string {
	const day = (x: number) => new Date(x).toDateString();
	if (day(t) === day(now)) return `at ${formatTime(t)}`;
	if (day(t) === day(new Date(now).setDate(new Date(now).getDate() + 1))) return `tomorrow at ${formatTime(t)}`;
	return `on ${formatDate(t, { weekday: "long", hour: "numeric", minute: "2-digit" })}`;
}

/**
 * How far the check has got: how many artists were checked and when, the scan's progress, and
 * why it waits or stopped (Spotify asking to slow down, the day's allowance, failures).
 */
export function ReleasesStatus({ view, now, onRetry }: { view: ReleasesView; now: number; onRetry: () => void }) {
	const retry = (
		<Button
			variant="outline"
			size="sm"
			icon={<RefreshCw aria-hidden className="size-4" />}
			onClick={onRetry}
			className="mt-2"
		>
			Try again
		</Button>
	);
	const checked =
		view.artists > 0
			? `Checked ${view.checked === view.artists ? `all ${pluralize(view.artists, "artist")}` : `${view.checked} of ${pluralize(view.artists, "artist")}`}${view.checkedAt ? ` · ${formatRelative(view.checkedAt, now)}` : ""}`
			: null;
	return (
		<div className="mb-6 space-y-3">
			{view.progress ? (
				<p className="flex items-center gap-2 text-sm text-muted">
					<LoaderCircle aria-hidden className="size-4 shrink-0 animate-spin" />
					{view.progress.of === 0
						? "Finding the artists to check…"
						: view.progress.done < view.progress.of
							? `Checking ${view.progress.done} of ${pluralize(view.progress.of, "artist")}…`
							: "Looking through your playlists for more artists…"}
				</p>
			) : checked ? (
				<p className="text-sm text-muted">{checked}</p>
			) : null}
			{view.pausedUntil ? (
				<Notice tone="warning" icon={<CircleAlert />}>
					Spotify asked Statsify to slow down, so checking carries on {when(view.pausedUntil, now)}.
				</Notice>
			) : null}
			{view.cappedUntil ? (
				<Notice icon={<CircleAlert />}>
					Statsify has asked Spotify all it will today, to leave your Spotify limits to the rest of the app. Checking
					carries on {when(view.cappedUntil, now)}.
				</Notice>
			) : null}
			{view.error && view.releases.length > 0 && !view.progress ? (
				<Notice tone="warning" icon={<CircleAlert />}>
					<p>Couldn't check for new releases. {errorMessage(view.error).title}.</p>
					{retry}
				</Notice>
			) : null}
			{view.stopped && !view.progress ? (
				<Notice tone="warning" icon={<CircleAlert />}>
					<p>
						Checking stopped. {errorMessage(view.stopped).title}.{" "}
						{view.failed === 1 ? "1 artist" : `${view.failed} artists`} couldn't be checked.
					</p>
					{retry}
				</Notice>
			) : view.failed > 0 && !view.progress ? (
				<Notice tone="warning" icon={<CircleAlert />}>
					<p>{view.failed === 1 ? "1 artist couldn't be checked." : `${view.failed} artists couldn't be checked.`}</p>
					{retry}
				</Notice>
			) : null}
		</div>
	);
}
