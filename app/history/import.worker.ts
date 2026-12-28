/// <reference lib="webworker" />
/**
 * Reads Spotify data exports off the main thread: the plays into the history, and what else an
 * Account data export holds into parts for the user to choose from, in one pass. Zips are read
 * one entry at a time so peak memory is a single JSON file, not the whole archive, and files whose
 * name says they are private are never opened at all.
 */
import { hasContent, partFile, partFileByShape, privateKind, type PartFile } from "../accountData/files";
import { PartsReader } from "../accountData/reader";
import type { FoundData, PrivateKind } from "../accountData/types";
import type { Dataset } from "./dataset";
import { DatasetBuilder } from "./datasetBuilder";
import { LIMITS } from "./importLimits";
import { baseName, detectKind, emptyResult, importSources, ingestRecords, isHistoryFile, type FileResult } from "./parse";
import { readZipEntry, TooManyEntriesError, zipEntries, type ZipEntry } from "./zip";

export interface ImportRequest {
	files: File[];
	base: Dataset;
}

export type ImportMessage =
	| { type: "progress"; file: string; index: number; count: number; plays: number }
	/** `dataset`: null when the files held no plays. `found`: what else they held, for the user to choose from. */
	| { type: "done"; dataset: Dataset | null; results: FileResult[]; found: FoundData | null }
	| { type: "error"; message: string };

const post = (msg: ImportMessage, transfer: Transferable[] = []) =>
	(self as unknown as Worker).postMessage(msg, transfer);
const decoder = new TextDecoder();
const NOT_FOUND =
	"Nothing from a Spotify export was found. Choose the .zip from Spotify, or the .json files inside it.";
const PRIVATE = "Nothing was imported. What you chose holds personal details, which Statsify never opens.";
const NOT_JSON = "Damaged or incomplete file";
const NO_PLAYS = "No plays in it";
const NOT_A_ZIP = "Damaged or incomplete zip";
const TOO_LARGE = "File is too large to import";
const UNFAMILIAR = "Not in a form Statsify can read";
const PARTLY = "Some of it isn't in a form Statsify can read";

interface Job {
	/** File name without the folders a zip keeps it in. */
	name: string;
	size: number;
	/** What its name says it holds besides plays, if it does. */
	part: PartFile | null;
	/** The export it is from: each zip is one, and the loose files together. */
	source: number;
	load: () => Promise<string>;
}

interface Plan {
	jobs: Job[];
	/** Files that can't be read at all, with the reason. */
	refused: FileResult[];
	unread: FoundData["unread"];
	leftAlone: Set<PrivateKind>;
}

/**
 * Expand zips into one job per file worth reading, enforcing the size and count limits before
 * reading any.
 */
async function planJobs(files: File[]): Promise<Plan> {
	const found: Job[] = [];
	const refused: FileResult[] = [];
	const leftAlone = new Set<PrivateKind>();
	const isPrivate = (path: string) => {
		const kind = isHistoryFile(path) ? null : privateKind(path);
		if (kind) leftAlone.add(kind);
		return kind !== null;
	};
	for (const [i, file] of files.entries()) {
		const lower = file.name.toLowerCase();
		if (lower.endsWith(".zip")) {
			if (file.size > LIMITS.totalBytes) {
				refused.push(emptyResult(file.name, TOO_LARGE));
				continue;
			}
			const data = new Uint8Array(await file.arrayBuffer());
			let entries: ZipEntry[];
			try {
				entries = zipEntries(data);
			} catch (err) {
				// One unreadable zip never stops the other files.
				refused.push(emptyResult(file.name, err instanceof TooManyEntriesError ? err.message : NOT_A_ZIP));
				continue;
			}
			for (const entry of entries) {
				if (isPrivate(entry.name)) continue;
				const part = isHistoryFile(entry.name) ? null : partFile(entry.name);
				if (!part && !isHistoryFile(entry.name)) continue;
				found.push({
					name: baseName(entry.name),
					size: entry.size,
					part,
					source: i + 1,
					load: async () => {
						try {
							return decoder.decode(readZipEntry(data, entry.name));
						} catch {
							// The unzipping's own reasons ("invalid distance") mean nothing to the person importing.
							throw new Error(NOT_JSON);
						}
					},
				});
			}
		} else if (!isPrivate(file.name) && lower.endsWith(".json")) {
			const part = isHistoryFile(file.name) ? null : partFile(file.name);
			found.push({ name: baseName(file.name), size: file.size, part, source: 0, load: () => file.text() });
		}
	}
	// Extended history first, Account data ("StreamingHistory…") after: a play in both is then kept
	// with the extended history's details, and Account data's copy counts as already there. The rest
	// comes last, so it never takes the room of the plays.
	const turn = (job: Job) => (job.part ? 2 : /^StreamingHistory/i.test(job.name) ? 1 : 0);
	found.sort((a, b) => turn(a) - turn(b));

	const jobs: Job[] = [];
	const unread: FoundData["unread"] = [];
	const read = { history: 0, parts: 0 };
	const over = { history: 0, parts: 0 };
	let totalBytes = 0;
	for (const job of found) {
		const kind = job.part ? "parts" : "history";
		const most = job.part ? LIMITS.partFiles : LIMITS.historyFiles;
		if (read[kind] >= most) over[kind]++;
		else if (job.size > (job.part ? LIMITS.partBytes : LIMITS.fileBytes) || totalBytes + job.size > LIMITS.totalBytes) {
			if (job.part) unread.push({ name: job.name, error: TOO_LARGE });
			else refused.push(emptyResult(job.name, TOO_LARGE));
		} else {
			totalBytes += job.size;
			read[kind]++;
			jobs.push(job);
		}
	}
	const more = (n: number) => `${n.toLocaleString()} more ${n === 1 ? "file" : "files"}`;
	const limit = (n: number) => `Not imported: one import reads up to ${n} files`;
	if (over.history) refused.push(emptyResult(more(over.history), limit(LIMITS.historyFiles)));
	if (over.parts) unread.push({ name: more(over.parts), error: limit(LIMITS.partFiles) });
	return { jobs, refused, unread, leftAlone };
}

/** The history's songs that have a link, to name what a Wrapped lists as links alone. */
function* linkedSongs(ds: Dataset) {
	for (const t of ds.tracks) if (t.u) yield { name: t.n, artist: ds.artists[t.a], uri: t.u };
}

self.onmessage = async (event: MessageEvent<ImportRequest>) => {
	// A dedicated worker's messages come from the page that started it and carry no origin.
	// Anything with another origin didn't, so it is ignored rather than parsed.
	if (event.origin && event.origin !== self.location.origin) return;
	try {
		const { files, base } = event.data;
		const { jobs, refused, unread, leftAlone } = await planJobs(files);
		const builder = new DatasetBuilder(base);
		const reader = new PartsReader();
		const results: FileResult[] = [...refused];
		for (const [index, job] of jobs.entries()) {
			post({ type: "progress", file: job.name, index, count: jobs.length, plays: builder.added });
			try {
				const contents: unknown = JSON.parse(await job.load());
				// By what is in it before its name: people rename files.
				if (detectKind(contents) !== "unknown") results.push(ingestRecords(job.name, contents, builder));
				else if (isHistoryFile(job.name))
					results.push(emptyResult(job.name, hasContent(contents) ? UNFAMILIAR : NO_PLAYS));
				else {
					const part = job.part ?? partFileByShape(contents);
					const read = part && reader.read(part, job.name, contents, job.source);
					if (!part) results.push(emptyResult(job.name));
					else if (read === "partly") unread.push({ name: job.name, error: PARTLY });
					else if (!read && hasContent(contents)) unread.push({ name: job.name, error: UNFAMILIAR });
				}
			} catch (err) {
				// One unreadable file never aborts the rest of the import. The parser's own message
				// ("Expected property name at position 1") means nothing to the person importing.
				const error = err instanceof SyntaxError ? NOT_JSON : err instanceof Error ? err.message : "Unreadable file";
				if (job.part) unread.push({ name: job.name, error });
				else results.push(emptyResult(job.name, error));
			}
		}

		const parts = reader.finish(linkedSongs(builder.ds));
		const hasParts = Object.keys(parts).length > 0;
		const hasPlays = builder.netAdded !== 0 || builder.replaced !== 0 || results.some((r) => r.kind !== "unknown");
		if (!hasPlays && !hasParts) {
			// A file that couldn't be read says more than "nothing found" does: it may be the right one, cut short.
			const failed = results.find((r) => r.error) ?? unread[0];
			const message = failed
				? `Nothing was imported. ${failed.name}: ${failed.error}.`
				: leftAlone.size
					? PRIVATE
					: NOT_FOUND;
			post({ type: "error", message });
			return;
		}
		const found = hasParts || unread.length || leftAlone.size ? { parts, leftAlone: [...leftAlone], unread } : null;
		if (!hasPlays) {
			post({ type: "done", dataset: null, results, found });
			return;
		}
		for (const source of importSources(results, Date.now())) builder.addSource(source);

		const dataset = builder.finish();
		post({ type: "done", dataset, results, found }, [
			dataset.ts.buffer,
			dataset.ms.buffer,
			dataset.track.buffer,
			dataset.flags.buffer,
			dataset.platform.buffer,
			dataset.country.buffer,
		]);
	} catch (err) {
		post({ type: "error", message: err instanceof Error ? err.message : "Import failed" });
	}
};
