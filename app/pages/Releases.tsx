import { Disc3, RefreshCw, Sparkles } from "lucide-react";
import { useEffect, useMemo, useRef } from "react";
import { CardView, CardViewSkeleton, MediaRow } from "../components/pageOptions/CardView";
import { CardViewOptions } from "../components/pageOptions/ViewOptions";
import { ArtistLinks, ReleaseCard, ReleaseDate } from "../components/releases/ReleaseCard";
import { ReleasesStatus } from "../components/releases/ReleasesStatus";
import { Button } from "../components/ui/Button";
import { Badge, Segmented, Select, Switch } from "../components/ui/Controls";
import { EmptyState, ErrorState } from "../components/ui/Feedback";
import { Page, PageHeader, Section } from "../components/ui/Layout";
import { formatRelative, pluralize } from "../lib/format";
import { useNow } from "../lib/hooks";
import { announce, toast } from "../lib/notify";
import { setReleasesPrefs, useReleasesPrefs } from "../releases/prefs";
import {
	groupByWeek,
	kindLabel,
	visibleReleases,
	type KindFilter,
	type Period,
	type Release,
} from "../releases/releases";
import { CHECK_NOW_COOLDOWN, refreshReleases, useReleases, useSeenSince } from "../releases/useReleases";
import { useAuth } from "../spotify/auth";
import { useMe } from "../spotify/queries";
import { usePlayer } from "../player/store";
import type { CardOptions } from "../settings/layout";
import { useCardOptions } from "../settings/pageOptions";

const KINDS: { value: KindFilter; label: string }[] = [
	{ value: "all", label: "All" },
	{ value: "albums", label: "Albums" },
	{ value: "singles", label: "Singles & EPs" },
];

const PERIOD_LABELS: Record<Period, string> = {
	7: "Last 7 days",
	14: "Last 2 weeks",
	30: "Last 30 days",
	90: "Last 90 days",
};
const PERIODS = (Object.keys(PERIOD_LABELS) as `${Period}`[]).map((value) => ({
	value,
	label: PERIOD_LABELS[Number(value) as Period],
}));

/** A release in the list (View options' List): what its card shows, in a row. */
function ReleaseRow({ release, isNew, size }: { release: Release; isNew: boolean; size: CardOptions["size"] }) {
	const playContext = usePlayer((s) => s.playContext);
	return (
		<MediaRow
			size={size}
			to={`/album/${release.id}`}
			images={release.images}
			title={release.name}
			subtitle={
				<span className="flex min-w-0">
					<ArtistLinks release={release} />
				</span>
			}
			badge={
				<span className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted">
					{isNew ? <Badge tone="accent">New</Badge> : null}
					<span>{kindLabel(release.kind)}</span>
					<span aria-hidden>·</span>
					<ReleaseDate release={release} />
				</span>
			}
			onPlay={() => void playContext(release.uri)}
		/>
	);
}

export default function Releases() {
	const view = useReleases();
	const signedIn = useAuth((s) => s.status === "signed-in");
	const me = useMe();
	const since = useSeenSince(view.account);
	const days = useReleasesPrefs((p) => p.days);
	const kinds = useReleasesPrefs((p) => p.kinds);
	const background = useReleasesPrefs((p) => p.background);
	const now = useNow(60_000);
	const cards = useCardOptions("releases");
	const shown = useMemo(() => visibleReleases(view.releases, days, kinds, now), [view.releases, days, kinds, now]);
	const groups = useMemo(() => groupByWeek(shown, now), [shown, now]);
	const fresh = since === undefined ? 0 : shown.filter((r) => r.foundAt > since).length;
	const account = view.account;

	// A check someone asked for says how it went when it's done.
	const asked = useRef(false);
	const checking = view.progress !== null;
	useEffect(() => {
		if (checking || !asked.current) return;
		asked.current = false;
		announce(
			shown.length
				? `Done: ${pluralize(shown.length, "release")} in the ${PERIOD_LABELS[days].toLowerCase()}`
				: "Done: nothing new",
		);
	}, [checking, shown.length, days]);

	const checkNow = async () => {
		if (!account) return;
		const result = await refreshReleases(account, "now");
		if (result === "started") {
			asked.current = true;
			announce("Checking for new releases");
		} else if (result === "cooldown" && view.checkNowAt) {
			const minutes = Math.max(1, Math.ceil((view.checkNowAt + CHECK_NOW_COOLDOWN - Date.now()) / 60_000));
			toast(`Checked ${formatRelative(view.checkNowAt)}`, {
				description: `Statsify can check again in ${pluralize(minutes, "minute")}, to stay within Spotify's limits.`,
			});
		}
	};
	const retry = () => {
		if (account) void refreshReleases(account);
	};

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
					{group.releases.map((r, i) => {
						const isNew = since !== undefined && r.foundAt > since;
						return cards.view === "list" ? (
							<ReleaseRow key={r.id} release={r} isNew={isNew} size={cards.size} />
						) : (
							<ReleaseCard key={r.id} release={r} isNew={isNew} priority={g === 0 && i < 8} />
						);
					})}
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
								if (!checking) void checkNow();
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
						value={String(days) as `${Period}`}
						onChange={(value) => setReleasesPrefs({ days: Number(value) as Period })}
						options={PERIODS}
					/>
				</div>
			</PageHeader>
			{view.ready ? <ReleasesStatus view={view} now={now} onRetry={retry} /> : null}
			{body}
			<div className="card mt-12 px-5">
				<Switch
					label="Check once a day"
					description="While Statsify is open, it looks for new releases once a day, one request a second, so the rest of the app stays quick."
					checked={background}
					onChange={(value) => setReleasesPrefs({ background: value })}
				/>
			</div>
		</Page>
	);
}
