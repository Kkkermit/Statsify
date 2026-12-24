import type { TimeRange } from "../../spotify/types";

/**
 * How a widget names its period: after its name ("Top tracks this month") and in a sentence ("over
 * the last 4 weeks"). Its own words rather than TIME_RANGES', a file of its own that opening the
 * Overview would otherwise wait for.
 */
export const PERIOD: Record<TimeRange, { title: string; span: string }> = {
	short_term: { title: "this month", span: "the last 4 weeks" },
	medium_term: { title: "· 6 months", span: "the last 6 months" },
	long_term: { title: "· 1 year", span: "the last year" },
};
