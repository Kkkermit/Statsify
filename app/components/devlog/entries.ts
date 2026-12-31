/** What the developer log's panel says about its entries, in words. */
import { CANCELLED, isProblem, WAITING, type DevlogTab, type LogEntry } from "../../lib/devlog";
import { formatNumber } from "../../lib/format";
import { asRecord } from "../../lib/validate";

const clock = new Intl.DateTimeFormat(undefined, {
	hour: "2-digit",
	minute: "2-digit",
	second: "2-digit",
	hourCycle: "h23",
});
export const milliseconds = (t: number) => `.${String(t % 1000).padStart(3, "0")}`;
export const clockTime = (t: number, whole = true) => `${clock.format(t)}${whole ? milliseconds(t) : ""}`;

/** 85 ms, 1.2 s, 1.5 min. */
export function howLong(ms: number): string {
	if (ms < 1_000) return `${Math.round(ms)} ms`;
	const [size, unit] = ms < 60_000 ? [1_000, "s"] : ms < 3_600_000 ? [60_000, "min"] : [3_600_000, "h"];
	return `${(ms / size).toFixed(1).replace(/\.0$/, "")} ${unit}`;
}

/** When it last happened, and when that was over. */
export const lastAt = (e: LogEntry) => e.last ?? e.t;
const endedAt = (e: LogEntry) => lastAt(e) + (e.ms ?? 0);

/** A request by its path: the source already says whose it is. */
export function titleOf(e: LogEntry): string {
	if (e.kind !== "api" || !e.url || !e.method) return e.message;
	return `${e.method} ${e.url.replace(/^https:\/\/(?:(?:api|accounts)\.spotify\.com|lrclib\.net)/, "")}`;
}

const response = (e: LogEntry) => asRecord(asRecord(e.data)?.response);

/** Why a call failed, as Spotify, LRCLIB or the browser put it. */
export function reasonOf(e: LogEntry): string | undefined {
	if (e.kind !== "api" || !isProblem(e)) return undefined;
	const body = asRecord(response(e)?.body) ?? asRecord(asRecord(e.data)?.error);
	const error = asRecord(body?.error) ?? body;
	const words = [error?.message, error?.reason, body?.error_description, body?.error].filter(
		(v): v is string => typeof v === "string" && v !== "",
	);
	return words.length ? [...new Set(words)].join(" · ") : undefined;
}

/** The seconds a "too many requests" asked to wait, sent as a number or a date. */
function secondsToWait(e: LogEntry): number | undefined {
	const asked = response(e)?.retryAfter;
	if (typeof asked !== "string") return undefined;
	const seconds = /^\d+$/.test(asked) ? Number(asked) : Math.ceil((Date.parse(asked) - endedAt(e)) / 1_000);
	return seconds >= 0 ? seconds : undefined;
}

/** What a request's status means, for people who don't know them by heart. */
export function statusInWords(e: LogEntry): string | undefined {
	const { status } = e;
	if (status === WAITING) return "No answer yet";
	if (status === CANCELLED) return "Cancelled by the app: the answer was no longer needed";
	if (status === "timed out") return "No answer in time";
	if (status === "network error") return "It couldn't be reached";
	if (typeof status !== "number") return undefined;
	if (status === 204) return "Done, with nothing to send back";
	if (e.ok) return status === 404 ? "Nothing found, which is an answer too" : "It worked";
	if (status === 400) return "The request was refused as wrong";
	if (status === 401) return "The sign-in had expired or was refused";
	if (status === 403) return "Not allowed";
	if (status === 404) return "Not found";
	if (status === 429) {
		const wait = secondsToWait(e);
		return `Too many requests${wait === undefined ? "" : `: asked to wait ${howLong(wait * 1_000)}`}`;
	}
	return status >= 500 ? "The server had a problem" : "Refused";
}

/** The same call this soon after it failed is another try. */
const RETRY_WITHIN_MS = 60_000;
const failedCall = (e: LogEntry) => e.ok === false && e.status !== CANCELLED;
const callOf = (e: LogEntry) => (e.method === undefined || e.status === CANCELLED ? undefined : `${e.method} ${e.url}`);

export interface Attempt {
	/** Tries before this one: before the latest, for tries that share an entry. */
	failures: number;
	/** How long after the last of them it came. An entry that several share only knows when the first and the latest did. */
	after?: number;
}

/** Of `entries`, oldest first, the calls that were tried again after failing. */
export function attemptsIn(entries: readonly LogEntry[]): Map<number, Attempt> {
	const out = new Map<number, Attempt>();
	const failing = new Map<string, { failures: number; at: number }>();
	for (const e of entries) {
		const call = callOf(e);
		if (!call) continue;
		const before = failing.get(call);
		const again =
			before && e.t - before.at < RETRY_WITHIN_MS
				? { failures: before.failures, after: Math.max(0, e.t - before.at) }
				: undefined;
		const failures = (again?.failures ?? 0) + (e.count ?? 1);
		if (again) out.set(e.id, e.count && failedCall(e) ? { failures: failures - 1 } : again);
		if (failedCall(e)) failing.set(call, { failures, at: endedAt(e) });
		else if (before) failing.delete(call);
	}
	return out;
}

/** Every try of the call `e` is one of, in order. */
export function triesOf(entries: readonly LogEntry[], e: LogEntry): LogEntry[] {
	const call = callOf(e);
	const calls = call ? entries.filter((x) => callOf(x) === call) : [];
	const follows = (i: number) => failedCall(calls[i]) && calls[i + 1].t - endedAt(calls[i]) < RETRY_WITHIN_MS;
	// By its time: a group of problems has the id of its first.
	let from = calls.findLastIndex((x) => lastAt(x) <= lastAt(e));
	if (from < 0) return [e];
	let to = from;
	while (from > 0 && follows(from - 1)) from--;
	while (to < calls.length - 1 && follows(to)) to++;
	return calls.slice(from, to + 1);
}

/** What there is to say about an entry beside its title. */
export function noteOf(e: LogEntry, attempt?: Attempt): string {
	const notes: string[] = [];
	const said = e.status === 429 || e.status === "timed out" ? statusInWords(e) : reasonOf(e);
	if (said) notes.push(said);
	if (attempt) {
		const tries = `${formatNumber(attempt.failures)} failed ${attempt.failures === 1 ? "try" : "tries"}`;
		const wait = attempt.after === undefined ? "" : `${howLong(attempt.after)} `;
		notes.push(e.ok ? `Worked after ${tries}` : `Tried again ${wait}after ${tries}`);
	}
	return notes.join(" · ");
}

const CONSOLE = new Set(["console", "uncaught", "promise"]);

export function onTab(e: LogEntry, tab: DevlogTab): boolean {
	switch (tab) {
		case "errors":
			return isProblem(e);
		case "network":
			return e.kind === "api";
		case "desktop":
			return e.kind === "ipc";
		case "console":
			return CONSOLE.has(e.source);
		case "events":
			return e.kind !== "api" && e.kind !== "ipc" && !CONSOLE.has(e.source);
		default:
			return true;
	}
}

/** Whether an entry holds every word of the filter, and none that starts with a minus. */
export function filterFor(query: string): (e: LogEntry) => boolean {
	const words = query
		.toLowerCase()
		.split(/\s+/)
		.filter((w) => w && w !== "-");
	if (!words.length) return () => true;
	return (e) => words.every((w) => (w[0] === "-" ? !searchText(e).includes(w.slice(1)) : searchText(e).includes(w)));
}

/** Entries never change once logged (a change is a new one), so what is searched of each is put together once. */
const searchTexts = new WeakMap<LogEntry, string>();
function searchText(e: LogEntry): string {
	let text = searchTexts.get(e);
	if (text === undefined) {
		text = `${e.kind} ${e.source} ${e.message} ${e.status ?? ""} ${reasonOf(e) ?? ""}`.toLowerCase();
		searchTexts.set(e, text);
	}
	return text;
}

/**
 * One entry for each problem, however often and far apart it came up: the latest, with the id of
 * the first, so it stays the same row when it comes up again. Takes and gives newest first.
 */
export function groupProblems(entries: readonly LogEntry[]): LogEntry[] {
	const groups = new Map<string, LogEntry[]>();
	for (const e of entries) {
		const key = `${e.kind} ${e.source} ${e.message}`;
		const group = groups.get(key);
		if (group) group.push(e);
		else groups.set(key, [e]);
	}
	return [...groups.values()].map((group) =>
		group.length === 1
			? group[0]
			: {
					...group[0],
					id: group.at(-1)!.id,
					count: group.reduce((n, e) => n + (e.count ?? 1), 0),
					t: group.at(-1)!.t,
					last: lastAt(group[0]),
				},
	);
}

/** `value` as text to read: an error as its stack, a line each, and the rest as JSON. */
export function textOf(value: unknown): string {
	if (typeof value === "string") return value;
	const fields = asRecord(value);
	if (
		!fields ||
		typeof fields.name !== "string" ||
		typeof fields.message !== "string" ||
		typeof fields.stack !== "string"
	)
		return JSON.stringify(value, null, 2) ?? "";
	const { name, message, stack, cause, ...others } = fields;
	// Only Chromium starts the stack with the error's name and message.
	const lines = [
		(stack as string).startsWith(name as string)
			? (stack as string)
			: `${name as string}: ${message as string}\n${stack as string}`,
	];
	if (Object.keys(others).length) lines.push(JSON.stringify(others, null, 2));
	if (cause !== undefined) lines.push(`Caused by: ${textOf(cause)}`);
	return lines.join("\n");
}

const PARTS: Record<string, string> = {
	request: "Sent",
	args: "Sent",
	response: "Answer",
	result: "Answer",
	error: "Error",
};

/** An entry's data in the parts someone looks for. */
export function partsOf(e: LogEntry): { title: string; text: string }[] {
	const fields = asRecord(e.data);
	if (!fields) return e.data === undefined ? [] : [{ title: "Data", text: textOf(e.data) }];
	if ("stack" in fields) return [{ title: "Error", text: textOf(fields) }];
	const parts: { title: string; text: string }[] = [];
	const rest: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(fields)) {
		const says = JSON.stringify(value);
		if (says === undefined || says === "{}" || says === "null") continue;
		if (PARTS[key]) parts.push({ title: PARTS[key], text: textOf(value) });
		else rest[key] = value;
	}
	if (Object.keys(rest).length) parts.push({ title: "Data", text: textOf(rest) });
	return parts;
}

const levelOf = (e: LogEntry) => (isProblem(e) && e.kind !== "warn" ? "ERROR" : e.kind.toUpperCase());

/** An entry as a line of text, for a report. */
export function lineOf(e: LogEntry): string {
	const extra = [
		e.ms === undefined ? "" : howLong(e.ms),
		e.count ? `${formatNumber(e.count)} times until ${new Date(lastAt(e)).toISOString()}` : "",
		noteOf(e),
	].filter(Boolean);
	return `${new Date(e.t).toISOString()} ${levelOf(e).padEnd(5)} ${e.source}: ${e.message}${extra.length ? ` (${extra.join(", ")})` : ""}`;
}

/** An entry in full, as "Copy entry" copies it. */
export const textOfEntry = (e: LogEntry): string =>
	[lineOf(e), ...partsOf(e).map((p) => `${p.title}:\n${p.text}`)].join("\n\n");
