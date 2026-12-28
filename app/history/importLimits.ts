/** What one import reads at most, so a hostile or corrupt export can't exhaust memory. */
export const LIMITS = {
	/** Size of a file or zip entry (Spotify's are 10 to 15 MB). */
	fileBytes: 150 * 1024 * 1024,
	/** Uncompressed, all files together. */
	totalBytes: 1.5 * 1024 * 1024 * 1024,
	/**
	 * Lists, objects and commas in a file (Spotify's have up to 400,000). A small zip can unpack to
	 * nothing else, which takes over twenty times its size once parsed.
	 */
	values: 6_000_000,
	/** Plays (a heavy lifetime is 500,000). */
	records: 3_000_000,
	/**
	 * Entries in an import's zips (Spotify's hold a few dozen). Reading one walks its zip's whole directory, so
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
