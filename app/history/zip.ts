/** Reads an export's zip one entry at a time, whatever a crafted one claims to hold. */
import { unzipSync } from "fflate";
import { LIMITS } from "./importLimits";

export class TooManyEntriesError extends Error {
	constructor() {
		super("Too many files inside to be a Spotify export");
		this.name = "TooManyEntriesError";
	}
}

/** Called for each entry read, stops the read past the limit. */
function entryCounter(): () => void {
	let seen = 0;
	return () => {
		if (++seen > LIMITS.zipEntries) throw new TooManyEntriesError();
	};
}

const u16 = (d: Uint8Array, at: number) => d[at] | (d[at + 1] << 8);
const u32 = (d: Uint8Array, at: number) => (d[at] | (d[at + 1] << 8) | (d[at + 2] << 16) | (d[at + 3] << 24)) >>> 0;

/**
 * How many entries a zip's end record claims, read as fflate reads it (the ZIP64 record's count when
 * there is one), or 0 without an end record. `entryCounter` alone isn't enough: on a zip that claims
 * billions, fflate can give up for its own reasons before reaching the limit.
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

function refuseTooMany(data: Uint8Array): void {
	if (claimedEntries(data) > LIMITS.zipEntries) throw new TooManyEntriesError();
}

export interface ZipEntry {
	name: string;
	/** Uncompressed, as the zip claims. */
	size: number;
}

/** A zip's entries, one of each name, without decompressing any. */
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

/** Decompresses one entry, unless it's too large. */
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
