interface Playing {
	/** The song the answer follows. */
	current: string;
	/** The list playing, as links in its own order; empty when that isn't known (shuffled, or never opened here). */
	order: readonly string[];
	/** Songs queued from Statsify that haven't played yet, the next one first. */
	queued: readonly string[];
	/** Whether the answer is as long as Spotify's get. A shorter one is everything there is. */
	full: boolean;
}

/**
 * With repeat off, Spotify can fill its answer for a short queue by going round the list again
 * (reported on its developer forum), with songs it never gets to: Up next ends where that starts.
 * Only where all that follows is the list again, and never before a song queued by hand.
 */
export function endWithList<T extends { uri: string }>(upcoming: T[], { current, order, queued, full }: Playing): T[] {
	if (!full || !order.length) return upcoming;
	const last = order[order.length - 1];
	const byHand = queued.reduce((end, uri) => upcoming.findIndex((t, i) => i >= end && t.uri === uri) + 1 || end, 0);
	const repeats = (from: number) => {
		const rest = upcoming.slice(from);
		return rest.every((t, i) => t.uri === order[i % order.length]) || rest.every((t) => t.uri === last);
	};
	const end = upcoming.findIndex((_, i) => i >= byHand && ((i === byHand && current === last) || upcoming[i - 1]?.uri === last) && repeats(i));
	return end < 0 ? upcoming : upcoming.slice(0, end);
}
