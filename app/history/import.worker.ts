/// <reference lib="webworker" />
/**
 * Reads Spotify data exports off the main thread: the plays into the history, and what else Account
 * data holds into parts for the user to choose from. One file is in memory at a time, not the whole
 * export, and files whose name says they are private are never opened.
 */
import { hasContent, partFile, partFileByShape, privateKind, type PartFile } from "../accountData/files";
import { PartsReader } from "../accountData/reader";
import type { FoundData, PrivateKind } from "../accountData/types";
import { clip, type Dataset } from "./dataset";
import { DatasetBuilder } from "./datasetBuilder";
import { LIMITS } from "./importLimits";
import {
	baseName,
	detectKind,
	emptyResult,
	importSources,
	ingestRecords,
	isHistoryFile,
	type FileResult,
} from "./parse";
import { readZipEntry, TooManyEntriesError, zipEntries, type ZipEntry } from "./zip";

export interface ImportRequest {
	files: File[];
	base: Dataset;
}

export type ImportMessage =
	| { type: "progress"; file: string; index: number; count: number; plays: number }
	/** `dataset` is null when the files held no plays, `found` when they held nothing else. */
	| { type: "done"; dataset: Dataset | null; results: FileResult[]; found: FoundData | null }
	/** `logAs` is the message without the name of the user's file. */
	| { type: "error"; message: string; logAs?: string };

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
	name: string;
	size: number;
	/** What its name says it holds, if not plays. */
	part: PartFile | null;
	/** Which export it is from: each zip is one, and the loose files of one folder. */
	source: string;
	load: () => Promise<string>;
}

/** One job per file worth reading, a zip's entries included. `refused`: the ones that can't be read, and why. */
async function findJobs(files: File[]): Promise<{ jobs: Job[]; refused: FileResult[]; leftAlone: Set<PrivateKind> }> {
	const jobs: Job[] = [];
	const refused: FileResult[] = [];
	const leftAlone = new Set<PrivateKind>();
	let entriesLeft = LIMITS.zipEntries;
	// One zip in memory at a time: together they can be larger than it.
	let open: { file: File; data: Uint8Array } | null = null;
	const bytesOf = async (file: File) => {
		if (open?.file !== file) {
			open = null;
			open = { file, data: new Uint8Array(await file.arrayBuffer()) };
		}
		return open.data;
	};
	const isPrivate = (path: string) => {
		const kind = isHistoryFile(path) ? null : privateKind(path);
		if (kind) leftAlone.add(kind);
		return kind !== null;
	};
	for (const [i, file] of files.entries()) {
		const lower = file.name.toLowerCase();
		if (lower.endsWith(".zip")) {
			if (file.size > LIMITS.totalBytes) {
				refused.push(emptyResult(baseName(file.name), TOO_LARGE));
				continue;
			}
			const data = await bytesOf(file);
			let entries: ZipEntry[];
			try {
				entries = zipEntries(data, entriesLeft);
				entriesLeft -= entries.length;
			} catch (err) {
				// One unreadable zip never stops the other files.
				refused.push(emptyResult(baseName(file.name), err instanceof TooManyEntriesError ? err.message : NOT_A_ZIP));
				continue;
			}
			for (const entry of entries) {
				if (isPrivate(entry.name)) continue;
				const part = isHistoryFile(entry.name) ? null : partFile(entry.name);
				if (!part && !isHistoryFile(entry.name)) continue;
				jobs.push({
					name: clip(baseName(entry.name)),
					size: entry.size,
					part,
					source: `zip ${i}`,
					load: async () => {
						const zip = await bytesOf(file);
						try {
							return decoder.decode(readZipEntry(zip, entry.name));
						} catch {
							throw new Error(NOT_JSON);
						}
					},
				});
			}
		} else if (!isPrivate(file.name) && lower.endsWith(".json")) {
			const part = isHistoryFile(file.name) ? null : partFile(file.name);
			jobs.push({
				name: baseName(file.name),
				size: file.size,
				part,
				source: file.name.slice(0, -baseName(file.name).length),
				load: () => file.text(),
			});
		}
	}
	// Extended history before Account data ("StreamingHistory…"), so a play in both counts as new once,
	// with its details. The rest comes last, so it never takes the plays' room.
	const turn = (job: Job) => (job.part ? 2 : /^StreamingHistory/i.test(job.name) ? 1 : 0);
	jobs.sort((a, b) => turn(a) - turn(b));
	return { jobs, refused, leftAlone };
}

/** The jobs one import has room for, in their order, and what is said of the others. */
function withinLimits(all: Job[]): { jobs: Job[]; refused: FileResult[]; unread: FoundData["unread"] } {
	const jobs: Job[] = [];
	const refused: FileResult[] = [];
	const unread: FoundData["unread"] = [];
	const read = { history: 0, parts: 0 };
	const over = { history: 0, parts: 0 };
	let totalBytes = 0;
	for (const job of all) {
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
	return { jobs, refused, unread };
}

/** Whether parsing a file's text would take far more memory than the text does (see `LIMITS.values`). */
function hasTooManyValues(text: string): boolean {
	let seen = 0;
	for (let i = 0; i < text.length; i++) {
		const c = text[i];
		if ((c === "," || c === "{" || c === "[") && ++seen > LIMITS.values) return true;
	}
	return false;
}

/** The history's songs, to name what a Wrapped lists as links alone. */
function* linkedSongs(ds: Dataset) {
	for (const t of ds.tracks) if (t.u) yield { name: t.n, artist: ds.artists[t.a], uri: t.u };
}

self.onmessage = async (event: MessageEvent<ImportRequest>) => {
	// Messages from the page that started a dedicated worker carry no origin.
	if (event.origin && event.origin !== self.location.origin) return;
	try {
		const { files, base } = event.data;
		const { jobs: all, refused, leftAlone } = await findJobs(files);
		const { jobs, refused: noRoom, unread } = withinLimits(all);
		const builder = new DatasetBuilder(base);
		const reader = new PartsReader();
		const results: FileResult[] = [...refused, ...noRoom];
		for (const [index, job] of jobs.entries()) {
			post({ type: "progress", file: job.name, index, count: jobs.length, plays: builder.added });
			try {
				const text = await job.load();
				if (hasTooManyValues(text)) throw new Error(TOO_LARGE);
				const contents: unknown = JSON.parse(text);
				// What is in it counts before its name: people rename files.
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
				const error = err instanceof SyntaxError ? NOT_JSON : err instanceof Error ? err.message : "Unreadable file";
				if (job.part) unread.push({ name: job.name, error });
				else results.push(emptyResult(job.name, error));
			}
		}

		const parts = reader.finish(linkedSongs(builder.ds));
		const hasParts = Object.keys(parts).length > 0;
		builder.fillIn([...(parts.library?.songs ?? []), ...(parts.playlists?.songs ?? [])]);
		const hasPlays =
			builder.netAdded !== 0 ||
			builder.replaced !== 0 ||
			builder.filledIn !== 0 ||
			results.some((r) => r.kind !== "unknown");
		if (!hasPlays && !hasParts) {
			// A file that couldn't be read may be the right one, cut short.
			const failed = results.find((r) => r.error) ?? unread[0];
			if (failed) {
				const { name, error } = failed;
				const next = error === NOT_JSON || error === NOT_A_ZIP ? " Download it again from the link in Spotify's email." : "";
				post({
					type: "error",
					message: `Nothing was imported. ${name}: ${error}.${next}`,
					logAs: `Nothing was imported: ${error}`,
				});
			} else post({ type: "error", message: leftAlone.size ? PRIVATE : NOT_FOUND });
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
