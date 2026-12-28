/**
 * LRCLIB (https://lrclib.net), a free, community-run lyrics database that needs no API key. It is
 * sent the song's title, artist, album and length, never anything about the user.
 */
import { REPO_URL } from "../lib/env";
import { readCapped } from "../lib/readCapped";
import { LIMITS, type LyricsRecord } from "./types";

export const LRCLIB_URL = "https://lrclib.net";
const API = `${LRCLIB_URL}/api`;
/** LRCLIB asks apps to say who they are; browsers don't let a page set User-Agent. */
const CLIENT = `Statsify ${__APP_VERSION__} (${REPO_URL})`;
const TIMEOUT_MS = 10_000;
/** A search answers with 20 records at most, rarely more than a few hundred KB. */
const MAX_BODY = 2_000_000;
/** Synced lyrics made for a longer or shorter version would be out of time. */
const SEARCH_DURATION_TOLERANCE_S = 3;

type LyricsErrorCode = "network" | "timeout" | "busy" | "unavailable";

const MESSAGES: Record<LyricsErrorCode, string> = {
	network: "Can't reach the lyrics service. Check your connection.",
	timeout: "The lyrics service took too long to answer.",
	busy: "The lyrics service is busy right now.",
	unavailable: "The lyrics service isn't working right now.",
};

export class LyricsError extends Error {
	constructor(readonly code: LyricsErrorCode) {
		super(MESSAGES[code]);
		this.name = "LyricsError";
	}
}

interface LyricsQuery {
	track: string;
	artist: string;
	album: string;
	durationMs: number;
}

interface Candidate extends LyricsRecord {
	duration: number | null;
}

const text = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim() && v.length <= max ? v : null);

/** Null, or null fields, for what isn't as LRCLIB documents it. */
export function normalizeRecord(raw: unknown): Candidate | null {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
	const r = raw as Record<string, unknown>;
	const lyricsfile = text(r.lyricsfile, LIMITS.lyricsfileChars);
	// Bounded: `\s*` here could be made to backtrack for a very long time.
	const wordSync = r.hasWordSync === true || (lyricsfile !== null && /\n[ \t]{0,40}words:/.test(lyricsfile));
	return {
		id: typeof r.id === "number" && Number.isSafeInteger(r.id) ? r.id : null,
		instrumental: r.instrumental === true,
		plainLyrics: text(r.plainLyrics, LIMITS.chars),
		syncedLyrics: text(r.syncedLyrics, LIMITS.chars),
		lyricsfile: wordSync ? lyricsfile : null,
		source: "lrclib",
		duration: typeof r.duration === "number" && Number.isFinite(r.duration) ? r.duration : null,
	};
}

const hasLyrics = (c: Candidate | null): c is Candidate => Boolean(c && (c.syncedLyrics || c.plainLyrics || c.lyricsfile || c.instrumental));
const rank = (c: Candidate | null) => (!c ? 0 : c.lyricsfile ? 4 : c.syncedLyrics ? 3 : c.plainLyrics ? 2 : c.instrumental ? 1 : 0);

/** Drops version and featuring tags, which LRCLIB's titles usually lack. */
export function cleanTitle(name: string): string {
	// The cap keeps the patterns below cheap on crafted names.
	const cleaned = name
		.slice(0, 300)
		.replace(/\s*[([](?:feat|ft|with)\.?\s[^)\]]*[)\]]/gi, "")
		.replace(/\s+-\s+(?:\d{4}\s+)?(?:remaster(?:ed)?|live|radio edit|single version|album version|mono|stereo|edit|acoustic|demo|bonus track|from\s).*$/i, "")
		.trim();
	return cleaned || name.trim();
}

/** The best search result of the right length, synced over plain. */
export function pickCandidate(list: Candidate[], durationMs: number): Candidate | null {
	const target = durationMs / 1000;
	const usable = list.filter((c) => hasLyrics(c) && (durationMs <= 0 || (c.duration !== null && Math.abs(c.duration - target) <= SEARCH_DURATION_TOLERANCE_S)));
	usable.sort((a, b) => rank(b) - rank(a) || Math.abs((a.duration ?? 0) - target) - Math.abs((b.duration ?? 0) - target));
	return usable[0] ?? null;
}

async function request(path: string, params: Record<string, string | undefined>, signal?: AbortSignal): Promise<unknown> {
	// The song changed while the cache was read or between two tries: "abort" has already fired.
	if (signal?.aborted) throw signal.reason ?? new DOMException("The lyrics lookup was cancelled.", "AbortError");
	const url = new URL(`${API}${path}`);
	for (const [k, v] of Object.entries(params)) if (v) url.searchParams.set(k, v);
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
	const forward = () => controller.abort();
	signal?.addEventListener("abort", forward, { once: true });
	try {
		let res: Response;
		try {
			res = await fetch(url, { headers: { "Lrclib-Client": CLIENT }, signal: controller.signal, credentials: "omit", referrerPolicy: "no-referrer" });
		} catch (err) {
			if (signal?.aborted) throw err;
			throw new LyricsError(controller.signal.aborted ? "timeout" : "network");
		}
		// 400 is for a query LRCLIB doesn't accept, such as an odd duration.
		if (res.status === 404 || res.status === 400) return null;
		if (res.status === 429 || res.status === 503) throw new LyricsError("busy");
		if (!res.ok) throw new LyricsError("unavailable");
		if (Number(res.headers.get("content-length") ?? 0) > MAX_BODY) throw new LyricsError("unavailable");
		let body: string | null;
		try {
			body = await readCapped(res, MAX_BODY);
		} catch (err) {
			if (signal?.aborted) throw err;
			throw new LyricsError(controller.signal.aborted ? "timeout" : "network");
		}
		if (body === null) throw new LyricsError("unavailable");
		try {
			return JSON.parse(body) as unknown;
		} catch {
			throw new LyricsError("unavailable");
		}
	} finally {
		clearTimeout(timer);
		signal?.removeEventListener("abort", forward);
	}
}

/** The best match of the song as named, then with a cleaned title, then of a search. Null if LRCLIB has none. */
export async function fetchLyrics(q: LyricsQuery, signal?: AbortSignal): Promise<LyricsRecord | null> {
	const track = q.track.trim();
	const artist = q.artist.trim();
	const album = q.album.trim();
	if (!track) return null;
	const duration = q.durationMs >= 1_000 && q.durationMs <= 3_600_000 ? String(Math.round(q.durationMs / 1000)) : undefined;
	const clean = cleanTitle(track);

	let best: Candidate | null = null;
	if (artist) {
		best = normalizeRecord(await request("/get", { track_name: track, artist_name: artist, album_name: album || undefined, duration }, signal));
		if (!hasLyrics(best) && (album || clean !== track)) {
			best = normalizeRecord(await request("/get", { track_name: clean, artist_name: artist, duration }, signal));
		}
	}
	if (rank(best) < 3) {
		const results = await request("/search", artist ? { track_name: clean, artist_name: artist } : { q: clean }, signal);
		const list = Array.isArray(results) ? results.slice(0, 20).map(normalizeRecord).filter((c): c is Candidate => c !== null) : [];
		const found = pickCandidate(list, q.durationMs);
		if (rank(found) > rank(best)) best = found;
	}
	if (!hasLyrics(best)) return null;
	const { duration: _duration, ...record } = best;
	return record;
}
