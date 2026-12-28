export const LIMITS = {
	/** Real songs are a few KB. */
	chars: 200_000,
	/** YAML with a time for each word runs far longer than the lyrics. */
	lyricsfileChars: 500_000,
	lines: 2_000,
	wordsPerLine: 120,
} as const;

/** Lyrics as fetched and cached. */
export interface LyricsRecord {
	/** Null for the demo's lyrics. */
	id: number | null;
	instrumental: boolean;
	plainLyrics: string | null;
	/** LRC text: one `[mm:ss.xx]` timestamp per line. */
	syncedLyrics: string | null;
	/** LRCLIB's "Lyricsfile" (YAML), kept only when it times the words. */
	lyricsfile: string | null;
	source: "lrclib" | "demo";
}

/** A word or syllable. Times are in milliseconds from the start of the track. */
export interface TimedWord {
	text: string;
	/** Whether a space follows: not inside a word split into syllables, nor in CJK text. */
	space: boolean;
	start: number;
	end: number;
}

export interface TimedLine {
	kind: "line";
	start: number;
	/** When its last word ends. The line stays current until the next item starts. */
	end: number;
	text: string;
	/** Another line with the same time, usually a translation. */
	sub: string | null;
	words: TimedWord[];
}

/** An instrumental stretch, shown as "• • •". */
interface TimedGap {
	kind: "gap";
	start: number;
	end: number;
}

export type TimelineItem = TimedLine | TimedGap;

export type Lyrics =
	| { kind: "synced"; items: TimelineItem[]; wordSynced: boolean; source: LyricsRecord["source"] }
	| { kind: "plain"; lines: string[]; source: LyricsRecord["source"] }
	| { kind: "instrumental"; source: LyricsRecord["source"] }
	| { kind: "missing" };

/** As parsed, before layout. */
export interface RawWord {
	text: string;
	space: boolean;
	start: number;
}

export interface RawLine {
	time: number;
	text: string;
	/** Null when the source times the line only. */
	words: RawWord[] | null;
	/** Null when the source doesn't say. */
	end: number | null;
}
