import { CircleCheck, ExternalLink, FileArchive, LoaderCircle, RefreshCw, ShieldCheck, Upload } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState, type RefObject } from "react";
import { useNavigate } from "react-router";
import { useKeptData } from "../accountData/store";
import { ExportKept, ExportNotes, ExportOffer } from "../components/accountData/ExportOffer";
import { KeptParts } from "../components/accountData/KeptParts";
import { keptParts } from "../components/accountData/partText";
import { DeleteHistory } from "../components/history/DeleteHistory";
import { SavedHistory } from "../components/history/SavedHistory";
import { SaveStatus } from "../components/history/SaveStatus";
import { Button, ButtonLink } from "../components/ui/Button";
import { Notice } from "../components/ui/Feedback";
import { Page, PageHeader, Section } from "../components/ui/Layout";
import { topDialog } from "../components/ui/openDialogs";
import { hasListening } from "../history/dataset";
import { droppedFiles } from "../history/droppedFiles";
import { partsOnOffer, refuseImport, startImport, useImportJob, watchImport } from "../history/importJob";
import { kindLabel, type FileResult } from "../history/parse";
import { cancelImport, useHistory } from "../history/store";
import { cn } from "../lib/cn";
import { SPOTIFY_DATA_REQUEST_URL } from "../lib/env";
import { errorMessage } from "../lib/errors";
import { formatNumber, pluralize } from "../lib/format";
import { openExternal } from "../lib/platform";
import { useAuth } from "../spotify/auth";
import { SpotifyError } from "../spotify/client";
import { useAccountId, useMe } from "../spotify/queries";

export default function Import() {
	const dataset = useHistory((s) => s.dataset);
	const status = useAuth((s) => s.status);
	const account = useAccountId();
	const owner = status === "demo" ? "demo" : account;
	const job = useImportJob();
	const busy = job.phase !== "idle" && job.owner === owner;
	// Nothing about an import into another account.
	const mine = job.owner === owner;
	const results = mine && job.results?.length ? job.results : null;
	const error = mine || job.owner === null ? job.error : null;
	const found = mine && !busy ? job.found : null;
	const offered = partsOnOffer(found).length > 0;
	const kept = useKeptData();
	const stillKept = keptParts(kept.data);
	const keptIds = mine ? (job.kept?.filter((id) => stillKept.includes(id)) ?? []) : [];
	useEffect(watchImport, []);
	// How it ended shows under the drop area, which fills a laptop's window: scroll to it, or nothing seems to happen.
	const outcome = useRef<HTMLDivElement>(null);
	const offer = useRef<HTMLElement>(null);
	const chooseRef = useRef<HTMLButtonElement>(null);
	const ended = error ?? (mine ? (job.results ?? (offered ? found : null)) : null);
	useEffect(() => {
		const card = outcome.current ?? offer.current;
		if (!ended || !card) return;
		card.scrollIntoView({ block: "nearest" });
		// "Choose files" goes while an import runs, and focus with it.
		if (document.activeElement === document.body) card.focus({ preventScroll: true });
	}, [ended]);
	// Cancelled, an import has nothing to show, and "Cancel import" goes with the focus.
	const wasBusy = useRef(false);
	useEffect(() => {
		if (wasBusy.current && !busy && document.activeElement === document.body) chooseRef.current?.focus({ preventScroll: true });
		wasBusy.current = busy;
	}, [busy]);

	return (
		<Page title="Import history">
			<PageHeader
				title="Import your listening history"
				description="Spotify's API only shows your last 50 plays. Your Spotify data export has every one, for lifetime minutes and deep insights, and more you can choose to keep."
			>
				<SaveStatus deletion={<DeleteHistory onDeleted={() => chooseRef.current?.focus()} />} />
			</PageHeader>

			{status === "demo" ? <Notice className="mb-6">You're in demo mode with generated sample history. Imports here are merged into the sample, so sign in to keep your own history separate.</Notice> : null}

			<div className="grid grid-cols-1 gap-6 @4xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
				<div className="space-y-6">
					<DropArea owner={owner} busy={busy} chooseRef={chooseRef} />

					{error ? (
						<div ref={outcome} role="alert" tabIndex={-1} className="outline-none">
							<Notice tone="warning">{error}</Notice>
						</div>
					) : null}

					{results ? (
						<section ref={outcome} aria-labelledby="import-complete" tabIndex={-1} className="card p-5 outline-none sm:p-6">
							<div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
								<h2 id="import-complete" className="flex items-center gap-2 font-bold">
									<CircleCheck aria-hidden className="size-5 text-accent-text" /> Import complete
								</h2>
								<ButtonLink to="/insights" size="sm" variant={offered || keptIds.length ? "outline" : "primary"}>
									See your insights
								</ButtonLink>
							</div>
							{offered ? (
								<p className="mt-3 text-sm text-muted">
									There's more in your export.{" "}
									<button
										type="button"
										className="min-h-6 font-semibold text-fg underline underline-offset-2 hover:text-accent-text"
										onClick={() => {
											offer.current?.focus({ preventScroll: true });
											offer.current?.scrollIntoView();
										}}
									>
										Choose what to keep
									</button>
								</p>
							) : null}
							<ImportedFiles files={results} />
							{found && !offered ? <ExportNotes found={found} className="mt-4" /> : null}
						</section>
					) : null}

					{found && offered ? (
						<ExportOffer
							ref={offer}
							found={found}
							kept={kept.data}
							title={results ? "Also in your export" : "In your export"}
							onDecline={() => (outcome.current ?? chooseRef.current)?.focus()}
						/>
					) : keptIds.length ? (
						<ExportKept ids={keptIds} />
					) : null}

					{dataset && hasListening(dataset) ? <SavedHistory dataset={dataset} onDeleted={() => chooseRef.current?.focus()} /> : null}

					<KeptParts kept={kept} onEmpty={() => chooseRef.current?.focus()} />
				</div>

				<HowToGetIt />
			</div>
		</Page>
	);
}

/** Where the export goes in, and how its import is getting on. */
function DropArea({ owner, busy, chooseRef }: { owner: string | undefined; busy: boolean; chooseRef: RefObject<HTMLButtonElement | null> }) {
	const me = useMe();
	// Spotify can answer without saying who this is (an account not on the app's user list, its servers failing): checking
	// the connection wouldn't help then.
	const refused = me.error instanceof SpotifyError && me.error.code !== "network" ? errorMessage(me.error) : null;
	const { phase, progress, next } = useImportJob();
	const navigate = useNavigate();
	const [dragging, setDragging] = useState(false);
	const inputRef = useRef<HTMLInputElement>(null);

	const run = (files: File[]) => {
		if (!files.length) return;
		if (owner) void startImport(files, owner, () => navigate("/import"));
		// A drop can't wait for Spotify to say who is signed in, as Choose files does.
		else refuseImport("Statsify can't tell yet which account to add this to: Spotify hasn't said who you are. Check your connection, then try again.");
	};

	const drop = useEffectEvent((data: DataTransfer) => {
		void droppedFiles(data).then((files) => {
			if (files.length) run(files);
			else refuseImport("Nothing from a Spotify export was found in that folder. Drop the .zip from Spotify, or the .json files inside it.");
		});
	});
	// Anywhere on the page: missing the box would open the file in the browser instead.
	useEffect(() => {
		const onDrag = (e: DragEvent) => {
			if (!e.dataTransfer?.types.includes("Files")) return;
			e.preventDefault();
			if (topDialog()) {
				e.dataTransfer.dropEffect = "none";
				return;
			}
			// `relatedTarget` is what the pointer moved to: nothing once it's out of the window.
			setDragging(e.type === "dragover" || (e.type === "dragleave" && e.relatedTarget !== null));
			if (e.type === "drop") drop(e.dataTransfer);
		};
		const events = ["dragover", "dragleave", "drop"] as const;
		for (const name of events) window.addEventListener(name, onDrag);
		return () => {
			for (const name of events) window.removeEventListener(name, onDrag);
		};
	}, []);

	return (
		<div
			className={cn(
				"card relative flex flex-col items-center justify-center gap-4 border-2 border-dashed px-6 py-14 text-center transition-colors",
				dragging ? "border-accent bg-accent-soft" : "border-line-strong",
			)}
		>
			<span aria-hidden className={cn("grid size-16 place-items-center rounded-2xl bg-surface-2 text-accent-text transition-transform", dragging && "scale-110")}>
				{busy ? <LoaderCircle className="size-8 animate-spin" /> : <FileArchive className="size-8" />}
			</span>
			{busy ? (
				<div role="status" aria-live="polite" className="w-full max-w-sm">
					<p className="font-bold">{phase === "saving" ? "Saving your history…" : "Reading your export…"}</p>
					<p className="mt-1 truncate text-sm text-muted">
						{phase === "saving" ? "Every file has been read." : progress ? `File ${progress.index + 1} of ${progress.count}${progress.plays ? ` · ${pluralize(progress.plays, "play")} so far` : ""}` : "Preparing…"}
					</p>
					{next ? <p className="text-sm text-muted">Then {pluralize(next, "more file")}</p> : null}
					<div className="mt-4 h-1.5 overflow-hidden rounded-full bg-surface-3">
						<div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${progress ? ((progress.index + 1) / progress.count) * 100 : 5}%` }} />
					</div>
					{/* Once it's being saved there's nothing left to cancel. The space stays, so nothing jumps. */}
					<Button variant="ghost" size="sm" className={cn("mt-4", phase === "saving" && "invisible")} onClick={cancelImport}>
						Cancel import
					</Button>
				</div>
			) : (
				<>
					<div>
						<p className="text-lg font-bold">
							<span className="pointer-coarse:hidden">Drop your Spotify data here</span>
							<span className="hidden pointer-coarse:inline">Add your Spotify data</span>
						</p>
						<p className="mt-1 text-sm text-muted">The .zip from Spotify, just as it is, or the .json files inside it</p>
					</div>
					<Button
						ref={chooseRef}
						icon={<Upload aria-hidden className="size-4" />}
						onClick={() => inputRef.current?.click()}
						disabled={!owner}
						aria-describedby={owner ? undefined : "import-waiting"}
					>
						Choose files
					</Button>
					{/* The steps are beside this where there's room, else under it, past the saved history. */}
					<button
						type="button"
						className="min-h-6 text-sm font-semibold text-muted underline underline-offset-2 hover:text-fg @4xl:hidden"
						onClick={() => {
							const steps = document.getElementById("how-heading")?.closest("section");
							steps?.querySelector("button")?.focus({ preventScroll: true });
							steps?.scrollIntoView();
						}}
					>
						Don't have it yet? How to get it
					</button>
					{/* A history is kept per account: say why the button waits until Spotify says which one this is. */}
					{owner ? null : me.isError && !me.isFetching ? (
						<div id="import-waiting" role="alert" className="flex max-w-sm flex-col items-center gap-2 text-sm text-muted">
							<p>
								{refused
									? `Spotify hasn't said which account you're signed in to, so Statsify can't import yet. ${refused.title}: ${refused.detail}`
									: "Statsify can't reach Spotify to check which account you're signed in to, so it can't import yet."}
							</p>
							<Button variant="outline" size="sm" icon={<RefreshCw aria-hidden className="size-4" />} onClick={() => void me.refetch()}>
								Try again
							</Button>
						</div>
					) : (
						<p id="import-waiting" role="status" className="inline-flex items-center gap-2 text-sm text-muted">
							<LoaderCircle aria-hidden className="size-4 animate-spin" />
							Checking which Spotify account you're signed in to…
						</p>
					)}
					<input
						ref={inputRef}
						type="file"
						accept=".zip,.json,application/zip,application/json"
						multiple
						className="sr-only"
						tabIndex={-1}
						aria-hidden
						onChange={(e) => {
							run(Array.from(e.target.files ?? []));
							e.target.value = "";
						}}
					/>
				</>
			)}
			<p className="text-xs text-subtle">
				<ShieldCheck aria-hidden className="mr-1.5 inline size-3.5 align-[-0.2em]" />
				Processed on this device. Nothing is uploaded anywhere.
			</p>
		</div>
	);
}

const FILE_FIGURES = [
	{ key: "added", title: "New plays", tip: undefined },
	{ key: "podcasts", title: "Podcasts", tip: "New plays of podcasts and audiobooks" },
	{ key: "duplicates", title: "Already had", tip: undefined },
	{ key: "ignored", title: "Skipped", tip: "Entries with no song or episode, such as ads" },
] as const;

function ImportedFiles({ files }: { files: FileResult[] }) {
	const total = (key: (typeof FILE_FIGURES)[number]["key"]) => files.reduce((n, file) => n + file[key], 0);
	// A column of zeros says nothing. "New plays" stays: none is an answer too.
	const figures = FILE_FIGURES.filter(({ key }) => key === "added" || total(key));
	const podcasts = total("podcasts");
	const unread = files.filter((file) => file.error).length;
	const read = files.length - unread;
	return (
		<>
			<p className="mt-4 text-sm text-muted">
				{pluralize(total("added"), "new play")}
				{podcasts ? ` and ${formatNumber(podcasts)} of podcasts or audiobooks` : ""}
				{read ? ` from ${pluralize(read, "file")}` : ""}
				{unread ? `. Nothing could be read from ${pluralize(unread, read ? "other file" : "file")}: the list says why.` : ""}
			</p>
			{/* Focusable, for the arrow keys to scroll it sideways. */}
			<div role="group" aria-label="Files" tabIndex={0} className="mt-2 overflow-x-auto rounded-lg">
				<table className="w-full text-left text-sm">
					<caption className="sr-only">What was imported from each file</caption>
					<thead className="text-muted">
						<tr>
							<th scope="col" className="w-full py-2 font-semibold">File</th>
							{figures.map(({ key, title, tip }) => (
								<th key={key} scope="col" className="py-2 pl-4 text-right font-semibold whitespace-nowrap" data-tip={tip}>
									{title}
								</th>
							))}
						</tr>
					</thead>
					<tbody>
						{files.map((file, i) => (
							// By position: two files can share a name (a zip and a file from inside it, or two exports).
							<tr key={i} className="border-t border-line">
								<td className="min-w-36 py-2.5">
									<span className="block font-medium wrap-anywhere">{file.name}</span>
									<span className={cn("block text-xs", file.error ? "text-danger" : "text-muted")}>{file.error ?? kindLabel(file.kind)}</span>
								</td>
								{figures.map(({ key }) => (
									<td key={key} className={cn("py-2.5 pl-4 text-right tabular-nums", (key !== "added" || !file[key]) && "text-muted")}>
										{formatNumber(file[key])}
									</td>
								))}
							</tr>
						))}
					</tbody>
				</table>
			</div>
		</>
	);
}

function HowToGetIt() {
	return (
		<Section id="how" title="How to get your data" className="!mt-0">
			<ol className="space-y-3">
				{[
					{
						t: "Open Spotify's privacy page",
						b: (
							<Button variant="outline" size="sm" wrap className="mt-3" icon={<ExternalLink aria-hidden className="size-4" />} onClick={() => void openExternal(SPOTIFY_DATA_REQUEST_URL)}>
								Privacy settings
							</Button>
						),
					},
					{
						t: "Tick both kinds of data",
						b: (
							<ul className="space-y-2">
								<li>
									<strong className="text-fg">Account data</strong>, within about 5 days: the last year's plays, your library, playlists, searches, Wrapped and more.
								</li>
								<li>
									<strong className="text-fg">Extended streaming history</strong>, within about 30 days: every play since you joined, with skips, devices and countries.
								</li>
							</ul>
						),
					},
					{ t: "Confirm the email from Spotify", b: <>Your request only starts once you have.</> },
					{ t: "Download each .zip and add it here", b: <>Spotify emails a link when each is ready. The link expires, so download the file when the email arrives. Plays that are in both are only counted once.</> },
				].map((s, i) => (
					<li key={s.t} className="card flex flex-col gap-4 p-5 @3xs:flex-row">
						<span className="grid size-8 shrink-0 place-items-center rounded-full bg-accent text-sm font-extrabold text-accent-ink">{i + 1}</span>
						<div className="min-w-0">
							<h3 className="font-bold">{s.t}</h3>
							<div className="mt-1 text-sm leading-relaxed text-muted">{s.b}</div>
						</div>
					</li>
				))}
			</ol>
		</Section>
	);
}
