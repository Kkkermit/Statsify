import { CircleAlert, LoaderCircle, RefreshCw } from "lucide-react";
import { useEffect, useRef } from "react";
import { errorMessage } from "../../lib/errors";
import { formatRelative, formatWhen, pluralize } from "../../lib/format";
import { announce } from "../../lib/notify";
import type { ReleasesView } from "../../releases/useReleases";
import { Button } from "../ui/Button";
import { Notice } from "../ui/Feedback";

/** What was checked and when, the progress of a check, and why it waits or stopped. */
export function ReleasesStatus({ view, now, onRetry }: { view: ReleasesView; now: number; onRetry: () => void }) {
	const paused = view.resumeAt
		? `Spotify asked Statsify to slow down, so checking carries on ${formatWhen(view.resumeAt, now)}. What it has found so far is kept.`
		: null;
	const capped = view.cappedUntil
		? `Statsify has asked Spotify all it will today, to leave your Spotify limits to the rest of the app. Checking carries on ${formatWhen(view.cappedUntil, now)}.`
		: null;
	const stopped = view.stopped && !view.progress ? `Checking stopped. ${errorMessage(view.stopped).title}.` : null;
	const failed =
		view.error && view.releases.length > 0 && !view.progress
			? `Couldn't check for new releases. ${errorMessage(view.error).title}.`
			: null;
	// Announced as it happens (WCAG 4.1.3), but not on opening the page, nor each artist of the progress.
	const notice = paused ?? capped ?? stopped ?? failed;
	const said = useRef(notice);
	useEffect(() => {
		if (notice && notice !== said.current) announce(notice);
		said.current = notice;
	}, [notice]);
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
			{paused ? <Notice icon={<CircleAlert />}>{paused}</Notice> : null}
			{capped ? <Notice icon={<CircleAlert />}>{capped}</Notice> : null}
			{failed ? (
				<Notice tone="warning" icon={<CircleAlert />}>
					<p>{failed}</p>
					{retry}
				</Notice>
			) : null}
			{stopped ? (
				<Notice tone="warning" icon={<CircleAlert />}>
					<p>
						{stopped} {pluralize(view.failed, "artist")} couldn't be checked.
					</p>
					{retry}
				</Notice>
			) : view.failed > 0 && !view.progress ? (
				<Notice tone="warning" icon={<CircleAlert />}>
					<p>{pluralize(view.failed, "artist")} couldn't be checked.</p>
					{retry}
				</Notice>
			) : null}
		</div>
	);
}
