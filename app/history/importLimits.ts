/** What one import reads at most, so a hostile or corrupt export can't exhaust memory. */
export const LIMITS = {
	/** Size of a file or zip entry (Spotify's are 10 to 15 MB). */
	fileBytes: 150 * 1024 * 1024,
	/** Uncompressed, all files together. */
	totalBytes: 1.5 * 1024 * 1024 * 1024,
	/** Plays (a heavy lifetime is 500,000). */
	records: 3_000_000,
	/**
	 * Entries in one zip (Spotify's hold a few dozen). Reading one walks the zip's whole directory, so
	 * many cost their square in time, and 98 crafted bytes can claim four billion.
	 */
	zipEntries: 10_000,
	/** Files with plays (a lifetime is a few dozen). */
	historyFiles: 500,
	/** Size of a file with another part of an export (a library of 50,000 songs is 10 MB). */
	partBytes: 50 * 1024 * 1024,
	/** Files with other parts (an export has about a dozen). */
	partFiles: 200,
};
