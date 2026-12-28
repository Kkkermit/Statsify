/** Reading an export's zip an entry at a time, safe against ones made to exhaust memory or time. */
import { unzipSync } from "fflate";
import { LIMITS } from "./importLimits";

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
