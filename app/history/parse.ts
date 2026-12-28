/**
 * Parsers for Spotify's "Download your data" exports.
 *
 * - Extended streaming history (Streaming_History_Audio_*.json): lifetime, per play, with
 *   skips/shuffle/platform/country.
 * - Account data (StreamingHistory_music_*.json / StreamingHistory*.json, _podcast_, _audiobook_):
 *   last ~year, minute precision, no URIs.
 * - Video history (Streaming_History_Video_*.json): video podcasts.
 * Podcast and audiobook plays are logged per show, apart from music, so they never skew music
 * stats. What else Account data holds (library, playlists, searches...) is for
 * `accountData/reader.ts`, in the same pass over the files (`import.worker.ts`).
 */
import { unzipSync } from "fflate";
import { FLAG, UNKNOWN_ALBUM, UNKNOWN_ARTIST, type DatasetBuilder, type SourceInfo, type SourceKind } from "./dataset";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- export records are untrusted JSON, checked field by field
type Raw = any;

export function normalizePlatform(raw: unknown): string | null {
	if (typeof raw !== "string" || !raw) return null;
	const p = raw.toLowerCase();
	if (p.includes("web_player") || p.includes("web player")) return "Web player";
	if (p.includes("windows")) return "Windows";
	if (p.includes("os x") || p.includes("macos") || p.includes("mac os")) return "macOS";
	if (p.includes("linux")) return "Linux";
	if (p.includes("android")) return p.includes("tv") ? "TV" : "Android";
	if (p.includes("ios") || p.includes("iphone") || p.includes("ipad")) return "iOS";
	if (p.includes("cast") || p.includes("sonos") || p.includes("speaker") || p.includes("echo") || p.includes("alexa") || p.includes("google_home")) return "Speaker / Cast";
	if (p.includes("tv") || p.includes("tizen") || p.includes("webos") || p.includes("roku")) return "TV";
	if (p.includes("playstation") || p.includes("xbox") || p.includes("ps4") || p.includes("ps5")) return "Console";
	if (p.includes("car") || p.includes("tesla")) return "Car";
	if (p.includes("watch") || p.includes("wear")) return "Watch";
	return "Other";
}

export type ExportKind = "extended" | "account" | "unknown";

export function detectKind(records: unknown): ExportKind {
	if (!Array.isArray(records) || records.length === 0) return "unknown";
	const sample = records.find((r) => r && typeof r === "object");
	if (!sample) return "unknown";
	if ("ts" in sample && "ms_played" in sample) return "extended";
	if ("endTime" in sample && "msPlayed" in sample) return "account";
	return "unknown";
}

/** Account-data timestamps are "YYYY-MM-DD HH:mm" in UTC. */
export function parseAccountTime(s: string): number {
	return Date.parse(`${s.replace(" ", "T")}:00Z`);
}

export interface FileResult {
	name: string;
	kind: ExportKind;
	added: number;
	/** Already in the history (including plays this file upgraded). */
	duplicates: number;
	/** Synced or Account data plays replaced by this file's more detailed copy of the same listen. */
	upgraded: number;
	podcasts: number;
	ignored: number;
	error?: string;
}

export function emptyResult(name: string, error?: string): FileResult {
	return { name, kind: "unknown", added: 0, duplicates: 0, upgraded: 0, podcasts: 0, ignored: 0, ...(error ? { error } : {}) };
}

const str = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);
const TRACK_URI = /^spotify:track:[A-Za-z0-9]{22}$/;
const COUNTRY = /^[A-Z]{2}$/;

/** Hard limits so a hostile or corrupt export can't exhaust memory. */
export const LIMITS = {
	/** Largest single JSON file / zip entry we will read (Spotify's files are ~10-15 MB). */
	fileBytes: 150 * 1024 * 1024,
	/** Total uncompressed bytes read from one import. */
	totalBytes: 1.5 * 1024 * 1024 * 1024,
	/** Plays accepted in one import (a heavy lifetime is ~500k). */
	records: 3_000_000,
	/**
	 * Entries in one zip (Spotify's exports hold a few dozen). Reading an entry walks the zip's
	 * whole directory, so many entries cost their square in time; and the count is the zip's own
	 * claim: 98 crafted bytes can claim four billion.
	 */
	zipEntries: 10_000,
	/** History files read in one import (a lifetime's extended history is a few dozen). */
	historyFiles: 500,
	/** Largest other file of an export read (a library of 50,000 songs is ~10 MB). */
	partBytes: 50 * 1024 * 1024,
	/** Files with those read in one import (an export has about a dozen). */
	partFiles: 200,
};

/** A zip claiming more entries than LIMITS.zipEntries. */
export class TooManyEntriesError extends Error {
	constructor() {
		super("Too many files inside to be a Spotify export");
		this.name = "TooManyEntriesError";
	}
}

/** Counts a zip's directory entries as they are read, and stops the read past the limit. */
function entryCounter(): () => void {
	let seen = 0;
	return () => {
		if (++seen > LIMITS.zipEntries) throw new TooManyEntriesError();
	};
}

const u16 = (d: Uint8Array, at: number) => d[at] | (d[at + 1] << 8);
const u32 = (d: Uint8Array, at: number) => (d[at] | (d[at + 1] << 8) | (d[at + 2] << 16) | (d[at + 3] << 24)) >>> 0;

/**
 * How many entries a zip's end record says it holds, read the way fflate's `unzipSync` reads it
 * (the ZIP64 record's count when there is one), or 0 if there's no end record to read. The
 * entry counter only sees entries fflate reaches, and fflate may give up earlier on one that
 * claims billions (it checks each entry against the file's size first): this says why.
 */
function claimedEntries(data: Uint8Array): number {
	// The end record is at most 65,535 bytes of comment from the end.
	for (let e = data.length - 22; e >= 0 && data.length - e <= 65_557; e--) {
		if (u32(data, e) !== 0x06054b50) continue;
		let count = u16(data, e + 8);
		if (e >= 20 && u32(data, e - 20) === 0x07064b50) {
			const at = u32(data, e - 12) + u32(data, e - 8) * 2 ** 32;
			if (at + 36 <= data.length && u32(data, at) === 0x06064b50) count = u32(data, at + 32);
		}
		return count;
	}
	return 0;
}

/** Refuse a zip whose directory claims more entries than LIMITS.zipEntries, before reading any. */
function refuseTooMany(data: Uint8Array): void {
	if (claimedEntries(data) > LIMITS.zipEntries) throw new TooManyEntriesError();
}

/** An extended-history record: a song play, or a podcast or audiobook play logged per show. */
function ingestExtended(r: Raw, builder: DatasetBuilder, result: FileResult): void {
	const ms = typeof r.ms_played === "number" ? r.ms_played : 0;
	const ts = Date.parse(str(r.ts) ?? "");
	const track = str(r.master_metadata_track_name);
	if (!track) {
		const audiobook = str(r.audiobook_title) ?? (str(r.audiobook_uri) || str(r.audiobook_chapter_uri) ? "Unknown audiobook" : null);
		const show = audiobook ?? str(r.episode_show_name);
		if (show || str(r.episode_name) || str(r.spotify_episode_uri)) {
			if (builder.addPodcast(ms, ts, show, audiobook ? "audiobook" : "podcast")) result.podcasts++;
		} else result.ignored++;
		return;
	}
	let flags = 0;
	if (r.skipped === true || r.reason_end === "fwdbtn") flags |= FLAG.skipped;
	if (r.shuffle === true) flags |= FLAG.shuffle;
	if (r.offline === true) flags |= FLAG.offline;
	if (r.incognito_mode === true) flags |= FLAG.incognito;
	if (r.reason_end === "trackdone") flags |= FLAG.completed;
	const uri = str(r.spotify_track_uri);
	const country = str(r.conn_country);
	builder.add({
		ts,
		ms,
		track,
		artist: str(r.master_metadata_album_artist_name) ?? UNKNOWN_ARTIST,
		album: str(r.master_metadata_album_album_name) ?? UNKNOWN_ALBUM,
		uri: uri && TRACK_URI.test(uri) ? uri : null,
		flags,
		platform: normalizePlatform(r.platform),
		country: country && COUNTRY.test(country) ? country : null,
	});
}

/**
 * How many records just like this one came before it in its file. Account data is to the minute, so
 * a song under a minute on repeat is the same record twice. Never more than fit in that minute.
 */
function repeatCounter(): (end: string, song: string, ms: number) => number {
	let minute = "";
	const seen = new Map<string, number>();
	return (end, song, ms) => {
		if (end !== minute) seen.clear();
		minute = end;
		const k = `${ms}|${song}`;
		const before = seen.get(k) ?? 0;
		seen.set(k, before + 1);
		return Math.min(before, Math.floor(59_999 / Math.max(ms, 1)));
	};
}

/** An account-data record: a song play (no album, URI or device), or a podcast or audiobook play. */
function ingestAccount(r: Raw, builder: DatasetBuilder, result: FileResult, repeats: ReturnType<typeof repeatCounter>, audiobooks: boolean): void {
	const ms = typeof r.msPlayed === "number" ? r.msPlayed : 0;
	const end = str(r.endTime);
	// Spotify doesn't say what an audiobook's keys are: these are the ones its other files use.
	const book = str(r.audiobookName) ?? str(r.audiobookTitle) ?? str(r.audiobook_title) ?? str(r.bookName) ?? str(r.bookTitle);
	if (book || audiobooks) {
		const title = book ?? str(r.podcastName) ?? str(r.title) ?? str(r.name);
		if (builder.addPodcast(ms, end ? parseAccountTime(end) : undefined, title, "audiobook")) result.podcasts++;
		return;
	}
	if (str(r.podcastName) || str(r.episodeName)) {
		if (builder.addPodcast(ms, end ? parseAccountTime(end) : undefined, str(r.podcastName))) result.podcasts++;
		return;
	}
	const track = str(r.trackName);
	if (!track || !end) {
		result.ignored++;
		return;
	}
	const artist = str(r.artistName) ?? UNKNOWN_ARTIST;
	builder.add({
		ts: parseAccountTime(end),
		ms,
		track,
		artist,
		album: UNKNOWN_ALBUM,
		uri: null,
		flags: 0,
		platform: null,
		country: null,
		repeat: repeats(end, `${artist}|${track}`, ms),
	});
}

export function ingestRecords(name: string, records: unknown, builder: DatasetBuilder): FileResult {
	const kind = detectKind(records);
	const result: FileResult = { ...emptyResult(name), kind };
	if (kind === "unknown" || !Array.isArray(records)) return result;
	const before = { added: builder.added, dup: builder.duplicates, replaced: builder.replaced, rejected: builder.rejected, podDup: builder.podcastDuplicates };
	const repeats = repeatCounter();
	const audiobooks = /^StreamingHistory_?audiobook/i.test(baseName(name));
	for (const r of records) {
		if (builder.added >= LIMITS.records || !r || typeof r !== "object") result.ignored++;
		else if (kind === "extended") ingestExtended(r, builder, result);
		else ingestAccount(r, builder, result, repeats, audiobooks);
	}
	result.upgraded = builder.replaced - before.replaced;
	result.added = builder.added - before.added - result.upgraded;
	result.duplicates = builder.duplicates - before.dup + result.upgraded + (builder.podcastDuplicates - before.podDup);
	// Plays the builder refused (no usable time or name) are ignored too.
	result.ignored += builder.rejected - before.rejected;
	return result;
}

/** One source per export kind in an import, counting every play it now provides. */
export function importSources(results: FileResult[], importedAt: number): SourceInfo[] {
	const plays = new Map<"extended" | "account", number>();
	for (const r of results) if (r.kind !== "unknown") plays.set(r.kind, (plays.get(r.kind) ?? 0) + r.added + r.upgraded);
	return [...plays].map(([kind, n]) => ({ kind, label: kindLabel(kind), plays: n, importedAt }));
}

/** One entry per kind of source, for display: an export imported again adds to it, dated by the latest import. */
export function sourceSummary(sources: SourceInfo[]): SourceInfo[] {
	const byKind = new Map<SourceInfo["kind"], SourceInfo>();
	for (const s of sources) {
		const seen = byKind.get(s.kind);
		byKind.set(s.kind, seen ? { ...seen, plays: seen.plays + s.plays, importedAt: Math.max(seen.importedAt, s.importedAt) } : { ...s });
	}
	return [...byKind.values()];
}

/** A file's name without the folders a zip keeps it in. */
export const baseName = (path: string): string => path.split(/[\\/]/).pop() ?? path;

/** Which files inside an export hold plays. */
export function isHistoryFile(name: string): boolean {
	const base = baseName(name);
	if (!base.toLowerCase().endsWith(".json")) return false;
	return /^(Streaming_History_(Audio|Video)|StreamingHistory|endsong)/i.test(base);
}

export interface ZipEntry {
	name: string;
	/** Uncompressed size claimed by the zip header (checked before anything is allocated). */
	size: number;
}

/**
 * List a zip's entries (unique names only) without decompressing them. Throws
 * TooManyEntriesError for a zip with more than LIMITS.zipEntries.
 */
export function zipEntries(data: Uint8Array): ZipEntry[] {
	refuseTooMany(data);
	const entries = new Map<string, ZipEntry>();
	const count = entryCounter();
	unzipSync(data, {
		filter: (file) => {
			count();
			if (!entries.has(file.name)) entries.set(file.name, { name: file.name, size: file.originalSize });
			return false;
		},
	});
	return [...entries.values()];
}

/** Decompress a single entry (keeps peak memory to one file at a time). Refuses oversized entries. */
export function readZipEntry(data: Uint8Array, name: string): Uint8Array | undefined {
	refuseTooMany(data);
	let seen = false;
	const count = entryCounter();
	const out = unzipSync(data, {
		filter: (file) => {
			count();
			if (file.name !== name || seen || file.originalSize > LIMITS.fileBytes) return false;
			seen = true;
			return true;
		},
	});
	return out[name];
}

export function kindLabel(kind: SourceKind | ExportKind): string {
	switch (kind) {
		case "extended":
			return "Extended streaming history";
		case "account":
			return "Account data (last year)";
		case "api":
			return "Tracked by this app";
		case "demo":
			return "Sample data";
		default:
			return "Unrecognised file";
	}
}
