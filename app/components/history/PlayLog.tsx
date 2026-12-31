import { Download, SkipForward } from "lucide-react";
import { useMemo } from "react";
import type { Range } from "../../analytics/history";
import { playsInWindow, toDateInput, type Window } from "../../analytics/streams";
import { downloadCsv, toCsv } from "../../history/csv";
import type { Dataset } from "../../history/dataset";
import { useBackState } from "../../lib/backState";
import { formatDate, formatDuration, formatNumber, formatRelative, pluralize } from "../../lib/format";
import { Button } from "../ui/Button";
import { EntityArt } from "./EntityArt";
import { openEntity } from "./sheetStore";

const PAGE = 50;

/** Every play in the period, newest first, a page at a time. */
export function PlayLog({ ds, window: w, range, rangeLabel, now }: { ds: Dataset; window: Window; range: Range; rangeLabel: string; now: number }) {
	const [shown, setShown] = useBackState("plays", PAGE);
	const plays = useMemo(() => playsInWindow(ds, w, shown), [ds, w, shown]);
	const thisYear = new Date(now).getFullYear();
	const when = (ts: number) =>
		now - ts < 86_400_000
			? formatRelative(ts, now)
			: formatDate(ts, {
					day: "numeric",
					month: "short",
					// Days repeat in a period that spans years.
					...(new Date(ts).getFullYear() === thisYear ? {} : { year: "numeric" }),
					hour: "numeric",
					minute: "2-digit",
				});
	return (
		<section aria-labelledby="plays-heading" className="card mt-6 p-5 sm:p-6">
			<div className="mb-4 flex flex-wrap items-center justify-between gap-3">
				<div>
					<h3 id="plays-heading" className="font-bold text-fg">
						Every play
					</h3>
					<p className="mt-1 text-sm text-muted">{pluralize(plays.total, "play")}, short ones included, newest first</p>
				</div>
				<Button
					variant="outline"
					size="sm"
					icon={<Download aria-hidden className="size-4" />}
					onClick={() =>
						downloadCsv(
							`streams-${toDateInput(w.from)}-to-${toDateInput(w.to - 1)}.csv`,
							toCsv(ds, w.from, w.to),
						)
					}
				>
					Export CSV
				</Button>
			</div>
			<ol className="divide-y divide-line">
				{plays.items.map((play) => (
					<li key={play.index}>
						<button
							type="button"
							onClick={() =>
								openEntity({ ref: { kind: "track", track: ds.track[play.index] }, range, rangeLabel })
							}
							className="flex w-full items-center gap-3 rounded-lg px-2 py-2.5 text-left transition-colors hover:bg-surface-2 focus-visible:bg-surface-2"
						>
							<EntityArt
								row={{
									ref: { kind: "track", track: ds.track[play.index] },
									uri: play.uri,
									image: play.image,
									name: play.name,
								}}
							/>
							<div className="min-w-0 flex-1">
								<p className="truncate text-sm font-semibold text-fg">{play.name}</p>
								<p className="flex min-w-0 gap-1 text-xs text-muted">
									<span className="truncate">
										{play.artist}
										{play.album ? ` · ${play.album}` : ""}
									</span>
									{/* On phones the time joins this line, which leaves the song's name the row's width. */}
									<time dateTime={new Date(play.ts).toISOString()} className="shrink-0 whitespace-nowrap tabular-nums sm:@md:hidden">
										· {when(play.ts)}
									</time>
								</p>
							</div>
							<div className="hidden shrink-0 items-center gap-2 text-xs text-muted sm:@md:flex">
								{play.skipped ? (
									<span className="inline-flex items-center gap-1 rounded-full bg-surface-2 px-2 py-0.5">
										<SkipForward aria-hidden className="size-3" /> Skipped
									</span>
								) : null}
								<span
									className="tabular-nums"
									data-tip={
										play.estimated
											? "Length of the song (Spotify doesn't say exactly how long it played)"
											: "Time played"
									}
								>
									{play.estimated ? "≈ " : ""}
									{formatDuration(play.ms)}
								</span>
							</div>
							<time
								dateTime={new Date(play.ts).toISOString()}
								className="hidden min-w-24 shrink-0 text-right text-xs whitespace-nowrap text-muted tabular-nums sm:@md:block"
								data-tip={formatDate(play.ts, { dateStyle: "full", timeStyle: "short" })}
							>
								{when(play.ts)}
							</time>
						</button>
					</li>
				))}
			</ol>
			{plays.total > plays.items.length ? (
				<div className="mt-4 flex justify-center">
					<Button variant="outline" size="sm" onClick={() => setShown(shown + PAGE * 4)}>
						Show more ({formatNumber(plays.total - plays.items.length)} left)
					</Button>
				</div>
			) : null}
		</section>
	);
}
