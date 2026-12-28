import { ArrowDownToLine, ArrowLeft, ExternalLink, RefreshCw } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { Link } from "react-router";
import { TitleBar } from "../components/layout/TitleBar";
import { Button } from "../components/ui/Button";
import { Notice } from "../components/ui/Feedback";
import { Page, PageHeader, Section } from "../components/ui/Layout";
import { partsOnOffer, useImportJob } from "../history/importJob";
import { REPO_URL } from "../lib/env";
import { formatAgo, formatDate } from "../lib/format";
import { useArrivalFocus, useDocumentTitle } from "../lib/hooks";
import { IS_DESKTOP, openExternal } from "../lib/platform";
import { useAuth } from "../spotify/auth";
import { releaseUrl, type AppRelease } from "../updates/release";
import { cancelDownload, checkForUpdate, closeNews, installUpdate, skipUpdate, useUpdates } from "../updates/updates";

const megabytes = (bytes: number) => Math.round(bytes / 1_000_000);

function DownloadProgress() {
	const progress = useUpdates((s) => s.progress);
	const received = progress?.received ?? 0;
	const total = progress?.total || null;
	const percent = total ? Math.min(100, Math.floor((received / total) * 100)) : null;
	const said = total
		? `${megabytes(received)} of ${megabytes(total)} MB`
		: received
			? `${megabytes(received)} MB so far`
			: "Starting…";
	return (
		<div className="max-w-md">
			<div
				role="progressbar"
				aria-label="Downloading the update"
				aria-valuemin={0}
				aria-valuemax={100}
				aria-valuenow={percent ?? undefined}
				aria-valuetext={said}
				className="h-2 overflow-hidden rounded-full bg-surface-3"
			>
				<div className="h-full rounded-full bg-accent-text transition-[width]" style={{ width: `${percent ?? 0}%` }} />
			</div>
			<p className="mt-2 text-sm text-muted tabular-nums">{said}</p>
		</div>
	);
}

function DownloadButton({
	version,
	primary = false,
	children,
}: {
	version: string;
	primary?: boolean;
	children: ReactNode;
}) {
	return (
		<Button
			variant={primary ? "primary" : "outline"}
			wrap
			icon={<ExternalLink aria-hidden className="size-4" />}
			onClick={() => void openExternal(releaseUrl(version))}
		>
			{children}
		</Button>
	);
}

/** What to press to get the new version, or how far it is. */
function GetUpdate({ release }: { release: AppRelease }) {
	const busy = useUpdates((s) => s.busy);
	const failed = useUpdates((s) => s.error !== null);
	const skipped = useUpdates((s) => s.skipped === release.version);
	const undecided = useImportJob((s) => partsOnOffer(s.found).length > 0);
	if (busy === "downloading") {
		return (
			<div className="space-y-4">
				<DownloadProgress />
				<Button variant="outline" onClick={cancelDownload}>
					Cancel
				</Button>
			</div>
		);
	}
	if (busy === "installing") return null;
	const { version, method } = release;
	return (
		<div className="space-y-4">
			{method === "move" ? (
				<Notice tone="warning" className="max-w-2xl">
					Statsify is running from its disk image or your downloads, where it can't be replaced. Drag it to your
					Applications folder, open it from there, then update.
				</Notice>
			) : null}
			{method === "download" ? (
				<p className="max-w-2xl text-sm leading-relaxed text-muted">
					This copy can't replace itself. Download {version} and install it the way you installed this one: your history
					and settings stay.
				</p>
			) : null}
			{method === "install" && undecided ? (
				<Notice className="max-w-2xl">
					You haven't chosen what to keep of your export yet, and Statsify forgets it as it restarts.{" "}
					<Link to="/import" className="font-semibold text-accent-text underline underline-offset-2">
						Choose now
					</Link>
				</Notice>
			) : null}
			<div className="flex flex-wrap gap-2">
				{method === "install" ? (
					<Button
						wrap
						icon={<ArrowDownToLine aria-hidden className="size-4" />}
						disabled={busy !== null}
						onClick={() => void installUpdate()}
					>
						Update and restart
					</Button>
				) : null}
				{method === "download" ? (
					<DownloadButton version={version} primary>
						Download {version}
					</DownloadButton>
				) : null}
				{method === "install" && failed ? (
					<DownloadButton version={version}>Download it yourself</DownloadButton>
				) : null}
				<Button variant="ghost" onClick={() => skipUpdate(!skipped)}>
					{skipped ? "Offer it again" : "Skip this version"}
				</Button>
			</div>
			{skipped ? <p className="text-sm text-muted">Skipped: you'll hear about the version after it.</p> : null}
		</div>
	);
}

function Notes({ release }: { release: AppRelease }) {
	return (
		<Section id="whats-new" title={`What's new in ${release.version}`} className="max-w-3xl">
			<div className="card space-y-6 p-5 sm:p-6">
				{release.notes.length ? (
					release.notes.map((section, i) => (
						<div key={i}>
							{section.title ? <h3 className="font-bold">{section.title}</h3> : null}
							<ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-muted marker:text-subtle">
								{section.items.map((item, n) => (
									<li key={n} className="[overflow-wrap:anywhere]">
										{item}
									</li>
								))}
							</ul>
						</div>
					))
				) : (
					<p className="text-sm text-muted">The release's page on GitHub lists its changes.</p>
				)}
				<Button
					variant="ghost"
					size="sm"
					wrap
					className="-ml-4 text-left"
					icon={<ExternalLink aria-hidden className="size-4" />}
					onClick={() => void openExternal(releaseUrl(release.version))}
				>
					Release on GitHub
				</Button>
			</div>
		</Section>
	);
}

function useTexts(): { title: string; description: string | null } {
	const { release, busy, running, checkedAt } = useUpdates();
	const have = running ? `You have ${running}` : null;
	if (release?.newer) {
		if (busy === "downloading")
			return {
				title: `Downloading Statsify ${release.version}`,
				description: "You can go on using Statsify meanwhile.",
			};
		if (busy === "installing")
			return {
				title: `Installing Statsify ${release.version}`,
				description: "Statsify closes and opens again by itself.",
			};
		const out = release.published ? `released ${formatDate(release.published, { dateStyle: "long" })}` : null;
		return {
			title: `Statsify ${release.version} is out`,
			description: [have && `${have}.`, out && `This one was ${out}.`].filter(Boolean).join(" ") || null,
		};
	}
	if (busy === "checking") return { title: "Updates", description: "Looking for a new version…" };
	if (!release) return { title: "Updates", description: have };
	const ago = checkedAt ? formatAgo(checkedAt) : null;
	const checked = ago === "now" ? "just checked" : ago && `checked ${ago}`;
	return {
		title: "Statsify is up to date",
		description: [have ?? "You have the latest version", checked].filter(Boolean).join(" · "),
	};
}

function DesktopUpdates({ header }: { header: (texts: ReturnType<typeof useTexts>) => ReactNode }) {
	const { release, busy, error } = useUpdates();
	const texts = useTexts();
	useEffect(() => {
		closeNews();
		if (!useUpdates.getState().release?.newer) void checkForUpdate();
	}, []);
	// Starting, cancelling and installing take away the button that was pressed.
	const before = useRef(busy);
	useEffect(() => {
		if (before.current !== busy && document.activeElement === document.body) {
			document.querySelector<HTMLElement>("[data-page-heading]")?.focus({ preventScroll: true });
		}
		before.current = busy;
	}, [busy]);
	const latestRuns = release && !release.newer && release.version === useUpdates.getState().running;
	return (
		<>
			{header(texts)}
			{error ? (
				<p role="alert" className="mb-4 max-w-2xl text-sm text-danger">
					{error}
				</p>
			) : null}
			{release?.newer ? (
				<GetUpdate release={release} />
			) : (
				<Button
					variant="outline"
					icon={<RefreshCw aria-hidden className="size-4" />}
					aria-disabled={busy === "checking" || undefined}
					className="aria-disabled:opacity-50"
					onClick={() => void checkForUpdate()}
				>
					{error ? "Try again" : "Check again"}
				</Button>
			)}
			{release && (release.newer || latestRuns) ? <Notes release={release} /> : null}
		</>
	);
}

function WebUpdates() {
	return (
		<>
			<PageHeader
				title="Updates"
				description="The web version has nothing to install: you get what this site runs, each time you open it."
			/>
			<Button
				variant="outline"
				wrap
				icon={<ExternalLink aria-hidden className="size-4" />}
				onClick={() => void openExternal(`${REPO_URL}/releases/latest`)}
			>
				Get the desktop app
			</Button>
		</>
	);
}

/** Signed out there is no app shell around the page: a title bar and a way back instead. */
function OutsideShell({ children }: { children: ReactNode }) {
	useDocumentTitle("Updates");
	const main = useRef<HTMLElement>(null);
	const heading = useRef<HTMLElement | null>(null);
	useEffect(() => {
		heading.current = main.current?.querySelector<HTMLElement>("[data-page-heading]") ?? null;
	}, []);
	useArrivalFocus(heading);
	return (
		<div className="flex h-dvh flex-col">
			<TitleBar />
			<div className="flex-1 overflow-y-auto">
				<main
					ref={main}
					id="main"
					tabIndex={-1}
					className="mx-auto max-w-3xl animate-rise px-5 py-10 outline-none sm:px-8 sm:py-14"
				>
					<Link to="/" className="mb-6 inline-flex items-center gap-1.5 text-sm font-semibold text-muted hover:text-fg">
						<ArrowLeft aria-hidden className="size-4" /> Back
					</Link>
					{children}
				</main>
			</div>
		</div>
	);
}

export default function Updates() {
	const inShell = useAuth((s) => s.status === "signed-in" || s.status === "demo");
	const contents = IS_DESKTOP ? <DesktopUpdates header={(texts) => <PageHeader {...texts} />} /> : <WebUpdates />;
	return inShell ? <Page title="Updates">{contents}</Page> : <OutsideShell>{contents}</OutsideShell>;
}
