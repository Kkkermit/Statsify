import { Disc3, RefreshCw, Sparkles } from "lucide-react";
import { useEffect, useMemo, useRef } from "react";
import { CardView, CardViewSkeleton } from "../components/pageOptions/CardView";
import { CardViewOptions } from "../components/pageOptions/ViewOptions";
import { ReleaseItem } from "../components/releases/ReleaseItem";
import { ReleasesStatus } from "../components/releases/ReleasesStatus";
import { Button } from "../components/ui/Button";
import { Segmented, Select, Switch } from "../components/ui/Controls";
import { EmptyState, ErrorState } from "../components/ui/Feedback";
import { Page, PageHeader, Section } from "../components/ui/Layout";
import { formatRelative, formatWhen, pluralize } from "../lib/format";
import { useNow } from "../lib/hooks";
import { announce, toast } from "../lib/notify";
import { groupByWeek, visibleReleases } from "../releases/releases";
import {
	CHECK_NOW_COOLDOWN,
	refreshReleases,
	useReleases,
	useReleasesView,
	useSeenSince,
} from "../releases/useReleases";
import { useAuth } from "../spotify/auth";
import { useMe } from "../spotify/queries";
import type { ReleasesPrefs } from "../settings/layout";
import { setReleasesPrefs, useCardOptions, useReleasesPrefs } from "../settings/pageOptions";

type Days = ReleasesPrefs["days"];

const KINDS: { value: ReleasesPrefs["kinds"]; label: string }[] = [
	{ value: "all", label: "All" },
	{ value: "albums", label: "Albums" },
	{ value: "singles", label: "Singles & EPs" },
];

const PERIOD_LABELS: Record<Days, string> = {
	7: "Last 7 days",
	14: "Last 2 weeks",
	30: "Last 30 days",
	90: "Last 90 days",
};
const PERIODS = (Object.keys(PERIOD_LABELS) as `${Days}`[]).map((value) => ({
	value,
	label: PERIOD_LABELS[Number(value) as Days],
}));

export default function Releases() {
	const view = useReleases();
	const signedIn = useAuth((s) => s.status === "signed-in");
	const me = useMe();
	const since = useSeenSince(view.account);
	const { days, kinds, background } = useReleasesPrefs();
	const now = useNow(60_000);
	const cards = useCardOptions("releases");
	const shown = useMemo(() => visibleReleases(view.releases, days, kinds, now), [view.releases, days, kinds, now]);
	const groups = useMemo(() => groupByWeek(shown, now), [shown, now]);
	const fresh = since === undefined ? 0 : shown.filter((r) => r.foundAt > since).length;
	const account = view.account;

	// A check someone asked for says how it went when it's done.
	const asked = useRef(false);
	const checking = view.progress !== null;
	const cutShort = Boolean(view.resumeAt || view.cappedUntil || view.stopped || view.error);
	useEffect(() => {
		if (checking || !asked.current) return;
		asked.current = false;
		// ReleasesStatus says why.
		if (cutShort) return;
		announce(
			shown.length
				? `Done: ${pluralize(shown.length, "release")} in the ${PERIOD_LABELS[days].toLowerCase()}`
				: "Done: nothing new",
		);
	}, [checking, cutShort, shown.length, days]);

	const check = async (mode: "now" | "retry") => {
		if (!account) return;
		const result = await refreshReleases(account, mode);
		const { pausedUntil, checkNowAt } = useReleasesView.getState();
		if (result === "started") {
			asked.current = true;
			announce("Checking for new releases");
		} else if (result === "elsewhere") {
			toast("Another tab is already checking for new releases");
		} else if (result === "paused" && pausedUntil) {
			toast("Spotify asked Statsify to slow down", {
				description: `You can check again ${formatWhen(pausedUntil)}.`,
			});
		} else if (result === "cooldown" && checkNowAt) {
			const minutes = Math.max(1, Math.ceil((checkNowAt + CHECK_NOW_COOLDOWN - Date.now()) / 60_000));
			toast(`Checked ${formatRelative(checkNowAt)}`, {
				description: `Statsify can check again in ${pluralize(minutes, "minute")}, to stay within Spotify's limits.`,
			});
		}
	};
	const retry = () => void check("retry");

	let body;
	if (!account && signedIn && me.isError) {
		body = <ErrorState error={me.error} onRetry={() => void me.refetch()} />;
	} else if (!view.ready) {
		body = <CardViewSkeleton options={cards} />;
	} else if (view.error && !view.releases.length) {
		body = <ErrorState error={view.error} onRetry={retry} />;
	} else if (!groups.length) {
		body = checking ? (
			<CardViewSkeleton options={cards} />
		) : view.unfinished ? (
			<EmptyState icon={<Sparkles />} title="Nothing new so far">
				{view.checked === 0
					? "None of your artists has been checked yet."
					: `Statsify has checked ${view.checked} of your ${pluralize(view.artists, "artist")} so far.`}
			</EmptyState>
		) : view.artists === 0 ? (
			<EmptyState icon={<Disc3 />} title="No artists to check yet">
				New releases come from the artists in your playlists, the artists you follow and your top artists. Add songs to
				a playlist or follow an artist, then check again.
			</EmptyState>
		) : (
			<EmptyState
				icon={<Sparkles />}
				title={`Nothing new in the ${PERIOD_LABELS[days].toLowerCase()}`}
				action={
					days < 90 ? (
						<Button variant="outline" size="sm" onClick={() => setReleasesPrefs({ days: 90 })}>
							Show the last 90 days
						</Button>
					) : undefined
				}
			>
				None of your {pluralize(view.artists, "artist")} has put out{" "}
				{kinds === "albums" ? "an album" : kinds === "singles" ? "a single or EP" : "an album or single"} in that time.
			</EmptyState>
		);
	} else {
		body = groups.map((group, g) => (
			<Section
				key={group.label}
				id={`releases-${g}`}
				title={group.label}
				description={pluralize(group.releases.length, "release")}
			>
				<CardView options={cards}>
					{group.releases.map((r, i) => (
						<ReleaseItem
							key={r.id}
							release={r}
							isNew={since !== undefined && r.foundAt > since}
							priority={g === 0 && i < 8}
						/>
					))}
				</CardView>
			</Section>
		));
	}

	return (
		<Page title="New releases">
			<PageHeader
				eyebrow="Music"
				title="New releases"
				description={
					fresh > 0
						? `${pluralize(fresh, "new release")} since you last looked, from the artists in your playlists, the artists you follow and your top artists.`
						: "Albums and singles from the artists in your playlists, the artists you follow and your top artists."
				}
				actions={
					<>
						<Button
							variant="outline"
							size="sm"
							icon={<RefreshCw aria-hidden className="size-4" />}
							disabled={!account}
							// Not `disabled` while checking: that would throw keyboard focus off the button.
							aria-disabled={checking || undefined}
							className="aria-disabled:cursor-wait aria-disabled:opacity-50"
							onClick={() => {
								if (!checking) void check("now");
							}}
						>
							{checking ? "Checking…" : "Check now"}
						</Button>
						<CardViewOptions page="releases" />
					</>
				}
			>
				<div className="flex flex-wrap items-center gap-3">
					<Segmented
						label="Show"
						value={kinds}
						onChange={(value) => setReleasesPrefs({ kinds: value })}
						options={KINDS}
					/>
					<Select
						label="Period"
						value={String(days) as `${Days}`}
						onChange={(value) => setReleasesPrefs({ days: Number(value) as Days })}
						options={PERIODS}
					/>
				</div>
			</PageHeader>
			{view.ready ? <ReleasesStatus view={view} now={now} onRetry={retry} /> : null}
			{body}
			<div className="card mt-12 px-5">
				<Switch
					label="Check once a day"
					description="While Statsify is open, it looks for new releases once a day, one request at a time, so the rest of the app stays quick. Check now looks straight away."
					checked={background}
					onChange={(value) => setReleasesPrefs({ background: value })}
				/>
			</div>
		</Page>
	);
}
