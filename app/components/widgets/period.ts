import type { TimeRange } from "../../spotify/types";

/** Your top artists in one genre, over one of Spotify's periods. */
export const genreLink = (range: TimeRange, genre: string): string => `/top/artists?range=${range}&genre=${encodeURIComponent(genre)}`;

/** After a widget's name, and in a sentence. Not TIME_RANGES: a file of its own that opening the Overview would wait for. */
export const PERIOD: Record<TimeRange, { title: string; span: string }> = {
	short_term: { title: "this month", span: "the last 4 weeks" },
	medium_term: { title: "· 6 months", span: "the last 6 months" },
	long_term: { title: "· 1 year", span: "the last year" },
};
