import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSettings } from "../settings/store";
import { currentSession, signOut, useAuth } from "./auth";
import { SpotifyError } from "./client";
import {
	getArtistLatest,
	getFollowedPage,
	getPlaylistItemsPage,
	resetLatestLimitForTests,
	type PacedOptions,
} from "./releaseEndpoints";

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
	new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });

/** Answers each request by its path and query, and keeps them. */
function answer(by: (path: string, params: URLSearchParams) => Response) {
	const asked: string[] = [];
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: RequestInfo | URL) => {
			const url = new URL(String(input));
			const path = url.pathname.replace(/^\/v1/, "");
			asked.push(path + url.search);
			return by(path, url.searchParams);
		}),
	);
	return asked;
}

const raw = (id: string, type: "album" | "single", date = "2026-12-01") => ({
	id,
	name: id,
	album_type: type,
	album_group: type,
	release_date: date,
	total_tracks: 3,
	artists: [{ id: "a1", name: "A" }],
});

const options = (): PacedOptions & { turns: number } => {
	const o = { session: currentSession(), turns: 0, before: async () => void (o.turns += 1) };
	return o;
};

beforeEach(() => {
	resetLatestLimitForTests();
	useSettings.setState({ clientId: "0123456789abcdef0123456789abcdef" });
	useAuth.setState({
		status: "signed-in",
		tokens: { accessToken: "a", refreshToken: "r", expiresAt: Date.now() + 3_600_000, scope: "" },
		error: null,
	});
});
afterEach(() => {
	vi.unstubAllGlobals();
	signOut();
});

describe("a request Spotify fails to answer", () => {
	it("waits for a turn before each further try, so retries keep the scan's pace and count", async () => {
		vi.useFakeTimers();
		try {
			let failures = 2;
			const asked = answer(() => (failures-- > 0 ? json({}, 500) : json({ items: [raw("si1", "single")], total: 1 })));
			const o = options();
			const latest = getArtistLatest("a1", o);
			await vi.advanceTimersByTimeAsync(10_000);
			expect((await latest).albums.map((a) => a.id)).toEqual(["si1"]);
			expect(asked).toHaveLength(3);
			expect(o.turns).toBe(3);
		} finally {
			vi.useRealTimers();
		}
	});
});

describe("an artist's latest releases", () => {
	it("is one page of albums and singles when it holds a single", async () => {
		const asked = answer(() => json({ items: [raw("al1", "album"), raw("si1", "single")], total: 30, next: "…" }));
		const o = options();
		const latest = await getArtistLatest("a1", o);
		expect(latest.total).toBe(30);
		expect(latest.albums.map((a) => [a.id, a.group, a.totalTracks])).toEqual([
			["al1", "album", 3],
			["si1", "single", 3],
		]);
		expect(asked).toEqual(["/artists/a1/albums?include_groups=album%2Csingle&limit=10"]);
		expect(o.turns).toBe(1);
	});

	it("asks once more for singles when a page of albums leaves some out", async () => {
		const asked = answer((_path, params) =>
			params.get("include_groups") === "single"
				? json({ items: [raw("si1", "single")], total: 4 })
				: json({ items: Array.from({ length: 10 }, (_, i) => raw(`al${i}`, "album")), total: 14 }),
		);
		const o = options();
		const latest = await getArtistLatest("a1", o);
		expect(latest.albums).toHaveLength(11);
		expect(asked).toEqual([
			"/artists/a1/albums?include_groups=album%2Csingle&limit=10",
			"/artists/a1/albums?include_groups=single&limit=10",
		]);
		expect(o.turns).toBe(2);
	});

	it("asks for singles only when there are more or fewer releases than last time", async () => {
		let total = 14;
		const asked = answer((_path, params) =>
			params.get("include_groups") === "single"
				? json({ items: [raw("si1", "single")], total: 4 })
				: json({ items: Array.from({ length: 10 }, (_, i) => raw(`al${i}`, "album")), total }),
		);
		expect((await getArtistLatest("a1", options(), 14)).albums).toHaveLength(10);
		expect(asked).toHaveLength(1);
		total = 15;
		expect(await getArtistLatest("a1", options(), 14)).toMatchObject({ total: 15 });
		expect(asked).toHaveLength(3);
	});

	it("doesn't ask again when the page is all there is", async () => {
		const asked = answer(() => json({ items: [raw("al1", "album")], total: 1 }));
		await getArtistLatest("a1", options());
		expect(asked).toHaveLength(1);
	});

	it("asks for five at a time where ten is refused, and remembers it", async () => {
		const asked = answer((_path, params) =>
			params.get("limit") === "10"
				? json({ error: { status: 400, message: "Invalid limit" } }, 400)
				: json({ items: [raw("si1", "single")], total: 1 }),
		);
		await getArtistLatest("a1", options());
		await getArtistLatest("a2", options());
		expect(asked).toEqual([
			"/artists/a1/albums?include_groups=album%2Csingle&limit=10",
			"/artists/a1/albums?include_groups=album%2Csingle&limit=5",
			"/artists/a2/albums?include_groups=album%2Csingle&limit=5",
		]);
	});

	it("fails at once on a 429, with Spotify's wait, rather than waiting itself", async () => {
		const asked = answer(() =>
			json({ error: { status: 429, message: "API rate limit exceeded" } }, 429, { "Retry-After": "5" }),
		);
		const error = await getArtistLatest("a1", options()).catch((err: unknown) => err);
		expect(error).toBeInstanceOf(SpotifyError);
		expect(error).toMatchObject({ code: "rate_limited", retryAfter: 5 });
		expect(asked).toHaveLength(1);
	});

	it("sends nothing for a session that has ended", async () => {
		const asked = answer(() => json({ items: [] }));
		const o = options();
		signOut();
		await expect(getArtistLatest("a1", o)).rejects.toMatchObject({ code: "cancelled" });
		expect(asked).toEqual([]);
	});
});

describe("the scan's other pages", () => {
	it("reads a playlist's songs from the legacy path where the 2026 one is missing", async () => {
		const asked = answer((path) =>
			path.endsWith("/items")
				? json({ error: { status: 404, message: "Service not found" } }, 404)
				: json({
						items: [{ track: { id: "t1", type: "track", name: "T", artists: [{ id: "a1", name: "A" }] } }],
						next: null,
					}),
		);
		const o = options();
		const page = await getPlaylistItemsPage("p1", 50, o);
		expect(page.items.map((i) => i.track.id)).toEqual(["t1"]);
		expect(page.more).toBe(false);
		expect(asked[1]).toBe("/playlists/p1/tracks?limit=50&offset=50&additional_types=track%2Cepisode");
		expect(o.turns).toBe(2);
	});

	it("follows the followed artists' cursor only while there's a next page", async () => {
		answer(() => json({ artists: { items: [{ id: "a1", name: "A" }], next: "…", cursors: { after: "a1" } } }));
		expect((await getFollowedPage(undefined, options())).after).toBe("a1");
		answer(() => json({ artists: { items: [{ id: "a1", name: "A" }], next: null, cursors: { after: "a1" } } }));
		expect((await getFollowedPage("a0", options())).after).toBeNull();
	});
});
