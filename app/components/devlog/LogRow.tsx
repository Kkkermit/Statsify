import { ChevronRight, ClipboardCopy } from "lucide-react";
import { memo, useState } from "react";
import { copyText } from "../../lib/clipboard";
import { cn } from "../../lib/cn";
import { CANCELLED, getDevlog, isProblem, WAITING, type LogEntry } from "../../lib/devlog";
import { formatDate, formatNumber } from "../../lib/format";
import { Button } from "../ui/Button";
import {
	clockTime,
	howLong,
	lastAt,
	milliseconds,
	noteOf,
	partsOf,
	statusInWords,
	textOfEntry,
	titleOf,
	triesOf,
	type Attempt,
} from "./entries";

const KIND_WORDS: Record<LogEntry["kind"], string> = {
	error: "error",
	warn: "warning",
	info: "info",
	debug: "debug",
	api: "request",
	ipc: "command",
	event: "event",
	nav: "page",
};

const badgeOf = (e: LogEntry) =>
	e.status === undefined ? KIND_WORDS[e.kind] : e.status === "network error" ? "failed" : String(e.status);

function badgeStyle(e: LogEntry): string {
	if (isProblem(e)) return e.kind === "warn" ? "bg-warning/15 text-warning" : "bg-danger/15 text-danger";
	const answered = e.status !== undefined && e.status !== WAITING && e.status !== CANCELLED;
	return answered ? "bg-accent-soft text-accent-text" : "bg-surface-3 text-muted";
}

const dateTime = (t: number) => `${formatDate(t)}, ${clockTime(t)}`;

/** Longer texts start cut off: a page of an API's answer is hundreds of lines. */
const SHOWN_LINES = 14;
const SHOWN_CHARS = 1_600;

function Part({ title, text }: { title: string; text: string }) {
	const [whole, setWhole] = useState(false);
	const lines = text.split("\n");
	const long = lines.length > SHOWN_LINES + 4 || text.length > SHOWN_CHARS * 1.5;
	const shown = whole || !long ? text : lines.slice(0, SHOWN_LINES).join("\n").slice(0, SHOWN_CHARS);
	return (
		<div>
			<h3 className="mb-1 text-xs font-semibold text-muted">{title}</h3>
			<pre className="rounded-lg bg-surface-3 p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap text-fg [overflow-wrap:anywhere]">
				{shown}
				{shown.length < text.length ? "\n…" : ""}
			</pre>
			{long ? (
				<Button variant="ghost" size="sm" className="mt-1" aria-expanded={whole} onClick={() => setWhole(!whole)}>
					{whole
						? "Show less"
						: lines.length > SHOWN_LINES
							? `Show all ${formatNumber(lines.length)} lines`
							: "Show all of it"}
				</Button>
			) : null}
		</div>
	);
}

/** Each try of a call that failed at least once: when, how it ended, and what came between. */
function Tries({ tries, id }: { tries: LogEntry[]; id: number }) {
	return (
		<div>
			<h3 className="mb-1 text-xs font-semibold text-muted">Every try</h3>
			<ol className="space-y-1 text-xs">
				{tries.map((e, i) => {
					const before = tries[i - 1];
					const gap = before ? e.t - lastAt(before) - (before.ms ?? 0) : 0;
					return (
						<li
							key={e.id}
							aria-current={e.id === id ? "true" : undefined}
							className="flex flex-wrap gap-x-3 aria-[current]:font-semibold"
						>
							<span className="font-mono text-muted tabular-nums">{clockTime(e.t)}</span>
							<span className={isProblem(e) ? "text-danger" : "text-fg"}>
								{badgeOf(e)}
								{e.count ? ` × ${formatNumber(e.count)}` : ""}
							</span>
							<span className="text-muted">
								{[
									e.ms === undefined ? "" : `answered in ${howLong(e.ms)}`,
									gap > 0 ? `${howLong(gap)} after the last` : "",
									isProblem(e) ? statusInWords(e) : "",
								]
									.filter(Boolean)
									.join(" · ")}
							</span>
						</li>
					);
				})}
			</ol>
		</div>
	);
}

function Details({ entry }: { entry: LogEntry }) {
	const [tries] = useState(() => triesOf(getDevlog(), entry));
	const facts: [string, string][] = [];
	if (entry.count)
		facts.push(
			["Happened", `${formatNumber(entry.count)} times`],
			["First", dateTime(entry.t)],
			["Last", dateTime(lastAt(entry))],
		);
	else facts.push(["When", dateTime(entry.t)]);
	const words = statusInWords(entry);
	if (words) facts.push(["Status", typeof entry.status === "number" ? `${entry.status}: ${words}` : words]);
	if (entry.ms !== undefined) facts.push(["Took", `${howLong(entry.ms)}${entry.count ? " at most" : ""}`]);
	facts.push(["From", entry.source]);
	if (entry.url) facts.push(["Address", `${entry.method ?? "GET"} ${entry.url}`]);
	// The row cuts long ones off.
	else facts.push(["Message", entry.message]);
	return (
		<div className="space-y-3 border-t border-line bg-surface-2/60 px-3 py-3 @3xl:px-4">
			<dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-xs">
				{facts.map(([name, value]) => (
					<div key={name} className="contents">
						<dt className="text-muted">{name}</dt>
						<dd className="whitespace-pre-wrap text-fg [overflow-wrap:anywhere]">{value}</dd>
					</div>
				))}
			</dl>
			{tries.length > 1 ? <Tries tries={tries} id={entry.id} /> : null}
			{partsOf(entry).map((p) => (
				<Part key={p.title} {...p} />
			))}
			<Button
				variant="outline"
				size="sm"
				icon={<ClipboardCopy aria-hidden className="size-4" />}
				onClick={() => void copyText(textOfEntry(entry), "Entry copied")}
			>
				Copy entry
			</Button>
		</div>
	);
}

/**
 * An entry, which opens for its details. `tabStop`: the arrow keys move between rows, so only one
 * is in the tab order.
 */
export const LogRow = memo(function LogRow({
	entry,
	attempt,
	open,
	tabStop,
	onToggle,
}: {
	entry: LogEntry;
	attempt?: Attempt;
	open: boolean;
	tabStop: boolean;
	onToggle: (id: number) => void;
}) {
	const note = noteOf(entry, attempt);
	const problem = isProblem(entry);
	return (
		<li className="border-b border-line last:border-0 [contain-intrinsic-size:auto_2.25rem] [content-visibility:auto]">
			<button
				type="button"
				data-entry={entry.id}
				aria-expanded={open}
				tabIndex={tabStop ? 0 : -1}
				onClick={() => onToggle(entry.id)}
				className="grid w-full grid-cols-[auto_auto_minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-1.5 px-3 py-2 text-left text-xs -outline-offset-2 [grid-template-areas:'main_main_main_chevron'_'time_badge_source_ms'] hover:bg-surface-2 @3xl:grid-cols-[auto_6rem_5.5rem_7.5rem_minmax(0,1fr)_auto] @3xl:px-4 @3xl:[grid-template-areas:'chevron_time_badge_source_main_ms']"
			>
				<ChevronRight
					aria-hidden
					className={cn(
						"size-3.5 self-center justify-self-end text-subtle transition-transform [grid-area:chevron]",
						open && "rotate-90",
					)}
				/>
				<span className="font-mono text-muted tabular-nums [grid-area:time]">
					{clockTime(lastAt(entry), false)}
					<span className="hidden @3xl:inline">{milliseconds(lastAt(entry))}</span>
				</span>
				<span
					className={cn(
						"justify-self-start rounded-md px-1.5 py-0.5 text-[11px] font-semibold [grid-area:badge]",
						badgeStyle(entry),
					)}
				>
					{badgeOf(entry)}
				</span>
				<span className="truncate text-muted [grid-area:source]">{entry.source}</span>
				<span className="min-w-0 [grid-area:main]">
					<span className="flex items-baseline gap-2">
						<span
							className={cn(
								"line-clamp-2 min-w-0 font-medium [overflow-wrap:anywhere] @3xl:line-clamp-1",
								problem && entry.kind !== "api" ? (entry.kind === "warn" ? "text-warning" : "text-danger") : "text-fg",
							)}
						>
							{titleOf(entry)}
						</span>
						{entry.count ? (
							<span className="shrink-0 rounded-md bg-surface-3 px-1.5 font-semibold text-fg tabular-nums">
								<span aria-hidden>×{formatNumber(entry.count)}</span>
								<span className="sr-only">{formatNumber(entry.count)} times</span>
							</span>
						) : null}
					</span>
					{note ? (
						<span className="mt-0.5 line-clamp-2 text-muted [overflow-wrap:anywhere] @3xl:line-clamp-1">{note}</span>
					) : null}
				</span>
				<span className="text-right text-muted tabular-nums [grid-area:ms]">
					{entry.ms !== undefined ? howLong(entry.ms) : ""}
				</span>
			</button>
			{open ? <Details entry={entry} /> : null}
		</li>
	);
});
