/** A fake of LRCLIB, the lyrics service. */
import type { Page } from "@playwright/test";
import { HOSTILE } from "./mock-catalogue";
import { json } from "./respond";

export interface LyricsScenario {
	/** What it has for every track (default "line"). */
	lyrics?: "word" | "line" | "plain" | "instrumental" | "missing" | "hostile";
	/** Answer 500 this many times before answering normally. */
	lyricsFailures?: number;
	/** Answer 503 (busy) this many times before answering normally. */
	lyricsBusy?: number;
}

export interface LyricsRequest {
	path: string;
	params: Record<string, string>;
	client: string | null;
	auth: string | null;
	cookie: string | null;
}

/** Line-synced test lyrics. The fake player starts paused at 0:30, on "Sing it from the top". */
const LINE_LRC = [
	"[00:20.00]Earlier line",
	"[00:26.00]Warm up the room",
	"[00:30.00]Sing it from the top",
	"[00:34.00]Then the second line",
	"[00:38.00]And a third to follow",
	"[01:10.00]After a long break",
	"[01:14.00]The final line",
].join("\n");

/** Word-synced test lyrics (LRCLIB Lyricsfile): one word per second from 0:30. */
const WORD_LYRICSFILE = `version: '1.0'
metadata:
  title: Track 1
  artist: Artist 1
  instrumental: false
lines:
  - text: Warm up the room
    start_ms: 26000
  - text: one two three
    start_ms: 30000
    end_ms: 33000
    words:
      - text: 'one '
        start_ms: 30000
      - text: 'two '
        start_ms: 31000
      - text: three
        start_ms: 32000
  - text: four five six
    start_ms: 34000
    end_ms: 37000
    words:
      - text: 'four '
        start_ms: 34000
      - text: 'five '
        start_ms: 35000
      - text: six
        start_ms: 36000
  - text: seven eight
    start_ms: 38000
    words:
      - text: 'seven '
        start_ms: 38000
      - text: eight
        start_ms: 39000
`;

/** Answers the app's lyrics lookups; the list it returns grows with each. */
export async function mockLrclib(page: Page, scenario: LyricsScenario): Promise<LyricsRequest[]> {
	const requests: LyricsRequest[] = [];
	const kind = scenario.lyrics ?? "line";
	let failures = scenario.lyricsFailures ?? 0;
	let busy = scenario.lyricsBusy ?? 0;
	await page.route("https://lrclib.net/**", (route) => {
		const url = new URL(route.request().url());
		const headers = route.request().headers();
		requests.push({
			path: url.pathname,
			params: Object.fromEntries(url.searchParams),
			client: headers["lrclib-client"] ?? null,
			auth: headers["authorization"] ?? null,
			cookie: headers["cookie"] ?? null,
		});
		if (failures > 0) {
			failures -= 1;
			return json(route, { message: "Internal error", name: "UnknownError", statusCode: 500 }, 500);
		}
		if (busy > 0) {
			busy -= 1;
			return json(route, { message: "Busy", name: "Overloaded", statusCode: 503 }, 503, { "retry-after": "1" });
		}
		if (url.pathname === "/api/search") return json(route, []);
		if (url.pathname !== "/api/get" || kind === "missing") {
			const notFound = { message: "Failed to find specified track", name: "TrackNotFound", statusCode: 404 };
			return json(route, notFound, 404);
		}
		const found = {
			id: 4242,
			trackName: url.searchParams.get("track_name"),
			artistName: url.searchParams.get("artist_name"),
			albumName: url.searchParams.get("album_name"),
			duration: Number(url.searchParams.get("duration")),
			instrumental: false,
			plainLyrics: null as string | null,
			syncedLyrics: null as string | null,
			lyricsfile: null as string | null,
			hasWordSync: false,
		};
		const plainLyrics = LINE_LRC.replace(/\[[^\]]*\]/g, "");
		switch (kind) {
			case "instrumental":
				return json(route, { ...found, instrumental: true });
			case "plain":
				return json(route, { ...found, plainLyrics });
			case "word":
				return json(route, {
					...found,
					plainLyrics,
					syncedLyrics: LINE_LRC,
					lyricsfile: WORD_LYRICSFILE,
					hasWordSync: true,
				});
			case "hostile": {
				const lrc = HOSTILE.map((h, i) => `[00:${String(28 + i * 2).padStart(2, "0")}.00]${h}`).join("\n");
				return json(route, { ...found, plainLyrics: HOSTILE.join("\n"), syncedLyrics: lrc });
			}
			default:
				return json(route, { ...found, plainLyrics, syncedLyrics: LINE_LRC });
		}
	});
	return requests;
}
