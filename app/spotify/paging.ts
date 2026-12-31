import { assertSession, currentSession } from "./auth";
import { spotify } from "./client";

interface RawPage<T> {
	items: T[];
	next: string | null;
	total?: number;
	limit?: number;
}

interface CollectOptions<T> {
	max?: number;
	signal?: AbortSignal;
	/** The session the list belongs to: by default, the current one. */
	session?: number;
	/** Pages in flight at once, after the first has given the total (one by one, 10,000 songs take a minute). */
	concurrency?: number;
	/** Called with the items so far, in order. */
	onPage?: (itemsSoFar: number, total: number | null, items: readonly T[]) => void;
}

/**
 * A paged list, up to `max` items: by its `next` links or, with `max` and `concurrency` set, by
 * offset a few pages at a time.
 */
export async function collectPages<T>(firstPath: string, options: CollectOptions<T> = {}): Promise<{ items: T[]; total: number | null }> {
	const session = options.session ?? currentSession();
	const max = options.max ?? Number.POSITIVE_INFINITY;
	const items: T[] = [];
	let next: string | null = firstPath;
	let total: number | null = null;
	while (next && items.length < max) {
		const urgency = items.length ? "bulk" : "page";
		const page: RawPage<T> | undefined = await spotify<RawPage<T>>(next, { signal: options.signal, session, urgency });
		assertSession(session);
		if (!page || !Array.isArray(page.items)) break;
		const first = items.length === 0;
		items.push(...page.items);
		total = typeof page.total === "number" ? page.total : total;
		options.onPage?.(items.length, total, items);
		// Whatever `next` says: one that leads back to itself would go on for ever.
		if (page.items.length === 0) break;
		next = page.next;
		if (first && next && total !== null && Number.isFinite(max) && (options.concurrency ?? 1) > 1) {
			// The list may have grown meanwhile: on by next links.
			next = await collectRest(page, items, Math.min(total, max), session, options);
		}
	}
	return { items: items.slice(0, max), total };
}

function splitLink(link: string): [path: string, params: URLSearchParams] {
	const at = link.indexOf("?");
	return at === -1 ? [link, new URLSearchParams()] : [link.slice(0, at), new URLSearchParams(link.slice(at + 1))];
}

function pageStep(first: RawPage<unknown>, nextOffset: number): number {
	if (Number.isSafeInteger(nextOffset) && nextOffset > 0) return nextOffset;
	return typeof first.limit === "number" && first.limit > 0 ? first.limit : first.items.length;
}

/**
 * Adds the pages after `first`, up to `end`, to `items` in order. One page failing stops them all:
 * the list is only any use whole. Resolves with the last page's `next` link.
 */
async function collectRest<T>(first: RawPage<T>, items: T[], end: number, session: number, options: CollectOptions<T>): Promise<string | null> {
	const [path, params] = splitLink(first.next ?? "");
	const step = pageStep(first, Number(params.get("offset")));
	const offsets: number[] = [];
	for (let offset = step; offset < end; offset += step) offsets.push(offset);
	const pages: (T[] | undefined)[] = new Array(offsets.length);
	const stop = new AbortController();
	const forward = () => stop.abort(options.signal?.reason);
	if (options.signal?.aborted) forward();
	else options.signal?.addEventListener("abort", forward, { once: true });
	let taken = 0;
	let done = 0;
	let last: RawPage<T> | undefined;
	const worker = async () => {
		while (taken < offsets.length && !stop.signal.aborted) {
			const index = taken++;
			params.set("offset", String(offsets[index]));
			params.set("limit", String(step));
			const page = await spotify<RawPage<T> | undefined>(`${path}?${params}`, { signal: stop.signal, session, urgency: "bulk" });
			assertSession(session);
			pages[index] = Array.isArray(page?.items) ? page.items : [];
			if (index === offsets.length - 1) last = page;
			if (index !== done) continue;
			while (done < pages.length && pages[done]) {
				items.push(...(pages[done] as T[]));
				pages[done] = undefined;
				done++;
			}
			options.onPage?.(Math.min(items.length, end), first.total ?? null, items);
		}
	};
	try {
		await Promise.all(
			Array.from({ length: Math.min(options.concurrency ?? 1, offsets.length) }, () =>
				worker().catch((err: unknown) => {
					stop.abort(err);
					throw err;
				}),
			),
		);
	} finally {
		options.signal?.removeEventListener("abort", forward);
	}
	// Stopped between pages, what arrived mustn't pass for the whole list.
	stop.signal.throwIfAborted();
	return typeof last?.next === "string" && last.items?.length ? last.next : null;
}
