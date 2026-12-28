import { CircleCheck, CircleMinus, Download, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { toDateInput } from "../../analytics/streams";
import { downloadCsv, toCsv } from "../../history/csv";
import { FLAG, UNKNOWN, UNKNOWN_ALBUM, type Dataset } from "../../history/dataset";
import { deleteHistory, useImportJob } from "../../history/importJob";
import { sourceSummary } from "../../history/parse";
import { datasetBytes } from "../../history/storage";
import { formatDate, formatListening, formatNumber, formatRelative, pluralize } from "../../lib/format";
import { toast } from "../../lib/notify";
import { Button } from "../ui/Button";
import { Badge } from "../ui/Controls";
import { Dialog, DialogActions } from "../ui/Dialog";

/** What the history on this device holds, to export or delete. `keepsExport`: other parts of an export are kept too. */
export function SavedHistory({ dataset, keepsExport, onDeleted }: { dataset: Dataset; keepsExport: boolean; onDeleted: () => void }) {
	const importing = useImportJob((s) => s.phase !== "idle");
	const [confirmDelete, setConfirmDelete] = useState(false);
	const total = useMemo(() => dataset.ms.reduce((n, v) => n + v, 0), [dataset]);
	const contents = useMemo(() => historyContents(dataset), [dataset]);
	const plays = dataset.ts.length;

	return (
		<div className="card p-5 sm:p-6">
			<h2 className="font-bold">Your saved history</h2>
			<dl className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
				{[
					["Plays", formatNumber(plays)],
					["Listening", formatListening(total)],
					["From", plays ? formatDate(dataset.ts[0]) : "–"],
					["To", plays ? formatDate(dataset.ts[plays - 1]) : "–"],
					["Songs", formatNumber(contents.songs)],
					["Artists", formatNumber(contents.artists)],
					["Albums", formatNumber(contents.albums)],
					["Podcasts & audiobooks", dataset.podcastMs ? formatListening(dataset.podcastMs) : "–"],
				].map(([k, v]) => (
					// Figures sit at the bottom of their cells, to line up when a label takes two lines.
					<div key={k} className="flex flex-col">
						<dt className="text-xs text-muted">{k}</dt>
						<dd className="mt-auto pt-1 font-bold">{v}</dd>
					</div>
				))}
			</dl>
			<ul className="mt-5 flex flex-wrap gap-2">
				{sourceSummary(dataset.sources).map((s) => (
					<li key={s.kind}>
						<Badge tone={s.kind === "extended" ? "accent" : "default"}>
							{s.label} · {pluralize(s.plays, "play")} · {s.kind === "api" ? "last saved" : s.kind === "demo" ? "made" : "imported"} {formatRelative(s.importedAt)}
						</Badge>
					</li>
				))}
			</ul>
			<h3 className="mt-6 text-sm font-bold">What your history includes</h3>
			<ul className="mt-2 grid grid-cols-1 gap-1.5 text-sm sm:grid-cols-2">
				{contents.checks.map((c) => (
					<li key={c.label} className="flex items-start gap-2">
						{c.ok ? <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-accent-text" /> : <CircleMinus aria-hidden className="mt-0.5 size-4 shrink-0 text-subtle" />}
						<span className={c.ok ? "text-fg" : "text-muted"}>
							<span className="sr-only">{c.ok ? "Included: " : "Not included: "}</span>
							{c.label}
							{c.note ? <span className="block text-xs text-subtle">{c.note}</span> : null}
						</span>
					</li>
				))}
			</ul>
			<p className="mt-4 text-xs text-subtle">About {Math.max(1, Math.round(datasetBytes(dataset) / 1_048_576))} MB on disk.</p>
			<div className="mt-5 flex flex-wrap gap-2">
				{/* The CSV lists songs: with only podcasts so far, it would be empty. */}
				{plays ? (
					<Button variant="outline" size="sm" icon={<Download aria-hidden className="size-4" />} onClick={() => downloadCsv(`spotify-history-${toDateInput(Date.now())}.csv`, toCsv(dataset))}>
						Export as CSV
					</Button>
				) : null}
				<Button variant="danger" size="sm" icon={<Trash2 aria-hidden className="size-4" />} onClick={() => setConfirmDelete(true)}>
					Delete history
				</Button>
			</div>
			<Dialog
				open={confirmDelete}
				onClose={() => setConfirmDelete(false)}
				title="Delete your saved history?"
				description={`This removes imported and tracked plays from this device.${keepsExport ? " What you kept from your export stays." : ""} Your Spotify account is not affected, and the last 50 plays it lists are saved again.${importing ? " The import still running is stopped too." : ""}`}
			>
				<DialogActions>
					<Button variant="ghost" onClick={() => setConfirmDelete(false)}>
						Cancel
					</Button>
					<Button
						variant="danger"
						icon={<Trash2 aria-hidden className="size-4" />}
						onClick={() => {
							void deleteHistory().then(
								() => {
									toast("History deleted", { tone: "success" });
									onDeleted();
								},
								(err: unknown) => toast("Couldn't delete your history", { tone: "error", description: err instanceof Error ? err.message : String(err) }),
							);
							setConfirmDelete(false);
						}}
					>
						Delete
					</Button>
				</DialogActions>
			</Dialog>
		</div>
	);
}

/** What the history can answer for, and what is missing from it. */
function historyContents(ds: Dataset): { songs: number; artists: number; albums: number; checks: { label: string; ok: boolean; note?: string }[] } {
	const n = ds.ts.length;
	let detailed = 0;
	let withCountry = 0;
	let estimated = 0;
	const usedTracks = new Uint8Array(ds.tracks.length);
	for (let i = 0; i < n; i++) {
		if (ds.platform[i] !== UNKNOWN) detailed++;
		if (ds.country[i] !== UNKNOWN) withCountry++;
		if (ds.flags[i] & FLAG.estimated) estimated++;
		usedTracks[ds.track[i]] = 1;
	}
	const artists = new Set<number>();
	const albums = new Set<number>();
	let songs = 0;
	let withLinks = 0;
	ds.tracks.forEach((t, i) => {
		if (!usedTracks[i]) return;
		songs++;
		artists.add(t.a);
		// An album and its artist, as in the rankings: two artists' "Greatest Hits" are two albums.
		if (ds.albums[t.al] !== UNKNOWN_ALBUM) albums.add(t.al * ds.artists.length + t.a);
		if (t.u) withLinks++;
	});
	const kinds = new Set(ds.sources.map((s) => s.kind));
	const pct = (k: number, of: number) => (of ? `${Math.round((k / of) * 100)}%` : "0%");
	return {
		songs,
		artists: artists.size,
		albums: albums.size,
		checks: [
			{ label: "Every play, with the time it ended", ok: n > 0, note: kinds.has("account") && !kinds.has("extended") ? "Account data is to the minute and covers about a year." : undefined },
			{ label: "Albums and song links", ok: albums.size > 0, note: albums.size ? `${pct(withLinks, songs)} of songs have a Spotify link (for pictures and playing).` : "Comes with the extended streaming history." },
			{ label: "Skips, shuffle and offline plays", ok: detailed > 0, note: detailed ? `${pct(detailed, n)} of plays.` : "Comes with the extended streaming history." },
			{ label: "Devices and countries", ok: withCountry > 0 || detailed > 0, note: detailed || withCountry ? undefined : "Comes with the extended streaming history." },
			{ label: "Podcasts and audiobooks, per show", ok: Boolean(ds.podcasts?.plays.length), note: ds.podcasts?.plays.length ? (ds.podcasts.shows.length === 1 ? "1 show or book." : `${formatNumber(ds.podcasts.shows.length)} shows and books.`) : ds.podcastMs ? "Re-import your export to see them per show." : undefined },
			{ label: "New plays saved by this app", ok: kinds.has("api"), note: estimated ? `${pluralize(estimated, "play")}, timed by the song's length.` : "Saved while the app runs." },
		],
	};
}
