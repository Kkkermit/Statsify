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
