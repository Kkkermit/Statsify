import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthError } from "../spotify/auth";
import { SpotifyError } from "../spotify/client";
import type { Artist, ArtistAlbum, Playlist, PlaylistItem, Track } from "../spotify/types";
import type { Kept, ReleasesDb } from "./db";
import {
	BREAKS_MS,
	DAILY_REQUESTS,
	DAY,
	isDue,
	runScan,
	browserEnv,
	statusOf,
	type ScanApi,
	type ScanContext,
	type ScanEvent,
	type ScanOutcome,
} from "./scan";

const START = new Date(2026, 11, 24, 12).getTime();

const artist = (id: string): Artist => ({
	id,
	name: `Artist ${id}`,
	uri: `spotify:artist:${id}`,
	images: [],
	genres: [],
	followers: null,
});
const song = (...ids: string[]): PlaylistItem => ({
	addedAt: null,
	track: { artists: ids.map((id) => ({ id, name: `Artist ${id}`, uri: "" })) } as Track,
});
const playlist = (id: string, snapshot: string, owner = "me"): Playlist => ({
	id,
	name: id,
	description: "",
	images: [],
	owner: { id: owner, name: owner },
	public: false,
	collaborative: false,
	trackCount: null,
	uri: `spotify:playlist:${id}`,
	snapshotId: snapshot,
});
const newAlbum = (id: string, by: string): ArtistAlbum => ({
	id,
	name: id,
	uri: `spotify:album:${id}`,
	images: [],
	albumType: "single",
	releaseDate: "2026-12-23",
	releaseYear: 2026,
	artists: [{ id: by, name: `Artist ${by}`, uri: "" }],
	group: "single",
	totalTracks: 1,
});

const tooMany = (retryAfter: number | null = 1) => new SpotifyError("Too many", 429, "rate_limited", retryAfter);

interface Fake {
	followed?: string[];
	top?: string[];
	playlists?: Playlist[];
	items?: Record<string, PlaylistItem[]>;
	latest?: (id: string) => ArtistAlbum[] | Error;
	total?: number;
	latency?: number;
}

/** A fake Spotify that records each request (what, when) and how many ran at once. */
function fakeApi(fake: Fake) {
	const log: { what: string; at: number }[] = [];
	let inFlight = 0;
	let most = 0;
	const send = async <T>(what: string, before: () => Promise<void>, answer: () => T | Error): Promise<T> => {
		await before();
		log.push({ what, at: Date.now() });
		inFlight += 1;
		most = Math.max(most, inFlight);
		await new Promise((r) => setTimeout(r, fake.latency ?? 200));
		inFlight -= 1;
		const out = answer();
		if (out instanceof Error) throw out;
		return out;
	};
	const api: ScanApi = {
		latest: (id, o, known) =>
			send(`latest ${id}${known == null ? "" : ` (had ${known})`}`, o.before, () => {
				const albums = fake.latest?.(id) ?? [];
				return albums instanceof Error ? albums : { albums, total: fake.total ?? null };
			}),
		playlistsPage: (offset, o) =>
			send(`playlists ${offset}`, o.before, () => ({
				items: (fake.playlists ?? []).slice(offset, offset + 50),
				more: offset + 50 < (fake.playlists ?? []).length,
			})),
		playlistItemsPage: (id, offset, o) =>
			send(`items ${id} ${offset}`, o.before, () => ({
				items: (fake.items?.[id] ?? []).slice(offset, offset + 50),
				more: offset + 50 < (fake.items?.[id] ?? []).length,
			})),
		followedPage: (_after, o) =>
			send("followed", o.before, () => ({ items: (fake.followed ?? []).map(artist), after: null })),
		topArtists: (range, o) => send(`top ${range}`, o.before, () => (fake.top ?? []).map(artist)),
		keptPlaylists: async () => [],
		cached: () => ({ top: {} }),
	};
	return { api, log, most: () => most, checks: () => log.filter((r) => r.what.startsWith("latest")) };
}

function memoryDb(): ReleasesDb {
	return {
		read: async () => ({ artists: [], playlists: [], meta: {} }),
		putArtist: async () => undefined,
		putPlaylists: async () => undefined,
		putMeta: async () => undefined,
	};
}

const fresh = (): Kept => ({ artists: [], playlists: [], meta: {} });

function scan(api: ScanApi, patch: Partial<ScanContext> = {}) {
	const events: ScanEvent[] = [];
	const controller = new AbortController();
	const ctx: ScanContext = {
		api,
		db: memoryDb(),
		kept: fresh(),
		me: "me",
		session: 0,
		signal: controller.signal,
		env: browserEnv,
		gap: 1000,
		mode: "auto",
		report: (e) => events.push(e),
		...patch,
	};
	let outcome: ScanOutcome | undefined;
	let error: unknown;
	const done = runScan(ctx).then(
		(o) => (outcome = o),
		(err: unknown) => (error = err),
	);
	return { ctx, events, controller, done, result: () => ({ outcome, error }) };
}

function setVisible(visible: boolean) {
	Object.defineProperty(document, "visibilityState", { value: visible ? "visible" : "hidden", configurable: true });
	document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
	vi.useFakeTimers({ now: START });
	setVisible(true);
});
afterEach(() => {
	vi.useRealTimers();
	setVisible(true);
});

describe("the scan's pace", () => {
	it("sends one request at a time, at least a second apart", async () => {
		const fake = fakeApi({ followed: ["a", "b", "c"], top: ["d"], latency: 300 });
		const run = scan(fake.api);
		await vi.advanceTimersByTimeAsync(20_000);
		await run.done;
		expect(run.result().outcome).toEqual({ kind: "done", failed: [] });
		expect(fake.most()).toBe(1);
		const starts = fake.log.map((r) => r.at);
		for (let i = 1; i < starts.length; i++) expect(starts[i] - starts[i - 1]).toBeGreaterThanOrEqual(1000);
		// Followed, two top lists, the playlists, then the four artists.
		expect(fake.log.map((r) => r.what)).toEqual([
			"followed",
			"top medium_term",
			"top long_term",
			"playlists 0",
			"latest a",
			"latest b",
			"latest c",
			"latest d",
		]);
	});

	it("goes on at the same pace when the computer's clock is set back", async () => {
		const fake = fakeApi({ followed: ["a", "b", "c"] });
		const run = scan(fake.api);
		await vi.advanceTimersByTimeAsync(4_500);
		expect(fake.checks()).toHaveLength(1);
		vi.setSystemTime(Date.now() - 2 * 3_600_000);
		await vi.advanceTimersByTimeAsync(2_000);
		expect(fake.checks().map((c) => c.what)).toEqual(["latest a", "latest b", "latest c"]);
		await run.done;
		expect(run.result().outcome).toEqual({ kind: "done", failed: [] });
	});

	it("keeps to its pace from the last request an earlier scan sent", async () => {
		const fake = fakeApi({ followed: ["a"] });
		const kept = fresh();
		kept.meta.requests = [START - 400];
		const run = scan(fake.api, { kept });
		await vi.advanceTimersByTimeAsync(20_000);
		await run.done;
		expect(fake.log[0].at).toBe(START + 600);
	});

	it("sends nothing while the window is hidden, and carries on when it shows", async () => {
		const fake = fakeApi({ followed: ["a", "b", "c", "d", "e"] });
		const run = scan(fake.api);
		await vi.advanceTimersByTimeAsync(4_500);
		const before = fake.log.length;
		setVisible(false);
		await vi.advanceTimersByTimeAsync(10 * 60_000);
		expect(fake.log.length - before).toBeLessThanOrEqual(1);
		const hidden = fake.log.length;
		setVisible(true);
		await vi.advanceTimersByTimeAsync(20_000);
		await run.done;
		expect(fake.log.length).toBeGreaterThan(hidden);
		expect(fake.checks()).toHaveLength(5);
	});

	it("stops at once when its session ends", async () => {
		const fake = fakeApi({ followed: ["a", "b", "c", "d"] });
		const run = scan(fake.api);
		await vi.advanceTimersByTimeAsync(5_500);
		run.controller.abort(new AuthError("Session changed", "cancelled"));
		const sent = fake.log.length;
		await vi.advanceTimersByTimeAsync(60_000);
		await run.done;
		expect(run.result().error).toBeInstanceOf(AuthError);
		expect(fake.log.length).toBe(sent);
	});

	it("sends nothing more when its session ends while an answer is on its way", async () => {
		const stopDownloads = vi.spyOn(window, "stop").mockImplementation(() => undefined);
		// Slower than the pause between requests, so the next one is due as soon as the answer is here.
		const fake = fakeApi({ followed: ["a", "b", "c", "d"], latency: 1_500 });
		const run = scan(fake.api);
		await vi.advanceTimersByTimeAsync(5_000);
		run.controller.abort(new AuthError("Session changed", "cancelled"));
		const sent = fake.log.length;
		await vi.advanceTimersByTimeAsync(60_000);
		await run.done;
		expect(run.result().error).toBeInstanceOf(AuthError);
		expect(fake.log.length).toBe(sent);
		expect(run.ctx.kept.meta.requests).toHaveLength(sent);
		expect(stopDownloads).not.toHaveBeenCalled();
	});

	it("stops at a 429, and carries on where it was after a break, more slowly", async () => {
		let refused = 0;
		const fake = fakeApi({
			followed: ["a", "b", "c"],
			latest: (id) => (id === "b" && refused++ < 1 ? tooMany(5) : []),
		});
		const first = scan(fake.api);
		await vi.advanceTimersByTimeAsync(10 * 60_000);
		await first.done;
		const { kept } = first.ctx;
		const at = fake.checks()[1].at + 200;
		expect(fake.checks().map((c) => c.what)).toEqual(["latest a", "latest b"]);
		expect(first.result().outcome).toEqual({ kind: "slowed", until: at + BREAKS_MS[0], failed: [] });
		expect(statusOf(kept)).toMatchObject({ pausedUntil: at + 60_000, breaks: 1, slowdown: 2 });
		expect(isDue(kept, at + BREAKS_MS[0] - 1)).toBe(false);
		expect(isDue(kept, at + BREAKS_MS[0])).toBe(true);

		const before = fake.log.length;
		const second = scan(fake.api, { kept });
		await vi.advanceTimersByTimeAsync(60_000);
		await second.done;
		const after = fake.log.slice(before);
		expect(after.map((r) => r.what)).toEqual(["latest b", "latest c"]);
		expect(after[1].at - after[0].at).toBeGreaterThanOrEqual(2000);
		expect(second.result().outcome).toEqual({ kind: "done", failed: [] });
		expect(isDue(kept, Date.now())).toBe(false);
	});

	it("waits as long as Spotify asks when that's longer than the break", async () => {
		const fake = fakeApi({ followed: ["a"], latest: () => tooMany(6 * 3600) });
		const run = scan(fake.api);
		await vi.advanceTimersByTimeAsync(60_000);
		await run.done;
		const until = fake.checks()[0].at + 200 + 6 * 3_600_000;
		expect(run.result().outcome).toEqual({ kind: "slowed", until, failed: [] });
		expect(isDue(run.ctx.kept, until - 1)).toBe(false);
	});

	it("leaves the rest for the next day after three breaks, and starts that day with them", async () => {
		let refuse = false;
		const fake = fakeApi({ followed: ["a", "b", "c", "d"], latest: (id) => (refuse && id !== "a" ? tooMany() : []) });
		const kept = fresh();
		const run = async () => {
			const s = scan(fake.api, { kept });
			await vi.advanceTimersByTimeAsync(60_000);
			await s.done;
			return s.result().outcome;
		};
		refuse = true;
		await run();
		for (const wait of BREAKS_MS.slice(0, 2)) {
			vi.setSystemTime(Date.now() + wait);
			expect(isDue(kept, Date.now())).toBe(true);
			expect(await run()).toMatchObject({ kind: "slowed" });
		}
		vi.setSystemTime(Date.now() + BREAKS_MS[2]);
		expect(await run()).toEqual({ kind: "slowed", until: START + DAY, failed: [] });
		expect(fake.checks().filter((c) => c.what === "latest b")).toHaveLength(4);
		expect(isDue(kept, START + DAY - 1)).toBe(false);

		refuse = false;
		vi.setSystemTime(START + DAY);
		expect(isDue(kept, Date.now())).toBe(true);
		const before = fake.checks().length;
		const s = scan(fake.api, { kept });
		await vi.advanceTimersByTimeAsync(5 * 60_000);
		await s.done;
		expect(
			fake
				.checks()
				.slice(before)
				.map((c) => c.what),
		).toEqual(["latest b", "latest c", "latest d", "latest a"]);
		expect(statusOf(kept)).toMatchObject({ breaks: 0, slowdown: 4 });
	});

	it("keeps within the day's allowance, counted across scans, and says when it can go on", async () => {
		const fake = fakeApi({ followed: ["a", "b", "c"] });
		const kept = fresh();
		kept.meta.requests = Array.from({ length: DAILY_REQUESTS - 2 }, (_, i) => START - DAY + 60_000 + i);
		const run = scan(fake.api, { kept });
		await vi.advanceTimersByTimeAsync(60_000);
		await run.done;
		expect(fake.log).toHaveLength(2);
		expect(run.result().outcome).toEqual({ kind: "capped", until: START + 60_000, failed: [] });
	});

	it("stops after three failures in a row, not after failures apart", async () => {
		const broken = new SpotifyError("Broke", 500, "server");
		const apart = fakeApi({
			followed: ["a", "b", "c", "d", "e"],
			latest: (id) => (id === "b" || id === "d" ? broken : []),
		});
		const first = scan(apart.api);
		await vi.advanceTimersByTimeAsync(60_000);
		await first.done;
		expect(first.result().outcome).toEqual({ kind: "done", failed: ["b", "d"] });

		const inARow = fakeApi({ followed: ["a", "b", "c", "d", "e"], latest: (id) => (id === "a" ? [] : broken) });
		const second = scan(inARow.api);
		await vi.advanceTimersByTimeAsync(60_000);
		await second.done;
		expect(second.result().outcome).toMatchObject({ kind: "stopped", failed: ["b", "c", "d"] });
		expect(isDue(second.ctx.kept, Date.now())).toBe(false);
		expect(isDue(second.ctx.kept, Date.now() + BREAKS_MS[0])).toBe(true);
		expect(inARow.checks().map((c) => c.what)).toEqual(["latest a", "latest b", "latest c", "latest d"]);
	});

	it("takes an artist Spotify no longer has as checked", async () => {
		const fake = fakeApi({
			followed: ["gone", "b"],
			latest: (id) => (id === "gone" ? new SpotifyError("Not found", 404, "not_found") : []),
		});
		const run = scan(fake.api);
		await vi.advanceTimersByTimeAsync(60_000);
		await run.done;
		expect(run.result().outcome).toEqual({ kind: "done", failed: [] });
		expect(run.ctx.kept.artists.map((a) => a.id).sort()).toEqual(["b", "gone"]);
	});
});

describe("what the scan checks", () => {
	it("checks followed and top artists first, then reads the playlists and checks the artists they add", async () => {
		const fake = fakeApi({
			followed: ["a"],
			playlists: [playlist("mine", "s1"), playlist("theirs", "s1", "someone")],
			items: { mine: [song("a"), song("p", "a")], theirs: [song("x")] },
			latest: (id) => [newAlbum(`new${id}`, id)],
		});
		const run = scan(fake.api);
		await vi.advanceTimersByTimeAsync(60_000);
		await run.done;
		expect(fake.log.map((r) => r.what)).toEqual([
			"followed",
			"top medium_term",
			"top long_term",
			"playlists 0",
			"latest a",
			"items mine 0",
			"latest p",
		]);
		expect(run.ctx.kept.meta.ranked?.artists.map((a) => [a.id, a.score])).toEqual([
			["a", 12],
			["p", 1],
		]);
		expect(run.ctx.kept.artists.flatMap((a) => a.releases.map((r) => r.id)).sort()).toEqual(["newa", "newp"]);
	});

	it("checks once a day, all in one go, however long the last check took", async () => {
		const fake = fakeApi({ followed: ["a", "b", "c"], latency: 60_000 });
		const first = scan(fake.api);
		await vi.advanceTimersByTimeAsync(30 * 60_000);
		await first.done;
		const { kept } = first.ctx;
		expect(isDue(kept, START + DAY - 1)).toBe(false);
		vi.setSystemTime(START + DAY);
		expect(isDue(kept, Date.now())).toBe(true);
		const before = fake.checks().length;
		const next = scan(fake.api, { kept });
		await vi.advanceTimersByTimeAsync(30 * 60_000);
		await next.done;
		// Also those checked less than a day ago, at the end of the last check.
		expect(fake.checks()).toHaveLength(before + 3);
		expect(isDue(kept, Date.now())).toBe(false);
	});

	it("goes on from what Statsify 1.4.0 checked today, without asking for it again", async () => {
		const kept = fresh();
		const ago = (ms: number) => START - ms;
		kept.artists = [
			{ id: "a", name: "Artist a", checkedAt: ago(3_600_000), releases: [] },
			{ id: "b", name: "Artist b", checkedAt: ago(3_500_000), releases: [] },
			{ id: "c", name: "Artist c", checkedAt: ago(2 * DAY), releases: [] },
		];
		const fake = fakeApi({ followed: ["a", "b", "c", "d"] });
		expect(isDue(kept, START)).toBe(true);
		const run = scan(fake.api, { kept });
		await vi.advanceTimersByTimeAsync(60_000);
		await run.done;
		expect(fake.checks().map((c) => c.what)).toEqual(["latest d", "latest c"]);
	});

	it("says how many releases each artist had, unless one was still to come", async () => {
		let date = "2026-12-23";
		const fake = fakeApi({
			followed: ["a"],
			latest: (id) => [{ ...newAlbum("new", id), releaseDate: date }],
			total: 12,
		});
		const kept = fresh();
		const day = async (n: number) => {
			vi.setSystemTime(START + n * (DAY + 60_000));
			const before = fake.checks().length;
			const run = scan(fake.api, { kept });
			await vi.advanceTimersByTimeAsync(60_000);
			await run.done;
			return fake.checks()[before].what;
		};
		expect(await day(0)).toBe("latest a");
		// Listed a day early, so the next day's check looks in full although the total is the same.
		date = "2026-12-26";
		expect(await day(1)).toBe("latest a (had 12)");
		expect(await day(2)).toBe("latest a");
		expect(kept.artists[0].releases.map((r) => r.date)).toEqual(["2026-12-26"]);
		expect(await day(3)).toBe("latest a (had 12)");
	});

	it("keeps each playlist as it's read, so a break doesn't read them again", async () => {
		let refused = 0;
		const fake = fakeApi({
			playlists: [playlist("one", "s1"), playlist("two", "s1")],
			items: { one: [song("a")], two: [song("b")] },
		});
		const { playlistItemsPage } = fake.api;
		fake.api.playlistItemsPage = async (id, offset, o) => {
			const page = await playlistItemsPage(id, offset, o);
			if (id === "two" && refused++ < 1) throw tooMany();
			return page;
		};
		const first = scan(fake.api);
		await vi.advanceTimersByTimeAsync(60_000);
		await first.done;
		expect(first.result().outcome).toMatchObject({ kind: "slowed" });
		vi.setSystemTime(Date.now() + BREAKS_MS[0]);
		const before = fake.log.length;
		const second = scan(fake.api, { kept: first.ctx.kept });
		await vi.advanceTimersByTimeAsync(60_000);
		await second.done;
		expect(fake.log.slice(before).map((r) => r.what)).toEqual(["latest a", "items two 0", "latest b"]);
	});

	it("asks nothing again within a day, and everything a day later", async () => {
		const fake = fakeApi({ followed: ["a", "b"], playlists: [playlist("mine", "s1")], items: { mine: [song("c")] } });
		const first = scan(fake.api);
		await vi.advanceTimersByTimeAsync(60_000);
		await first.done;
		const kept = first.ctx.kept;
		expect(fake.checks()).toHaveLength(3);

		vi.setSystemTime(START + 6 * 3_600_000);
		expect(isDue(kept, Date.now())).toBe(false);
		const again = scan(fake.api, { kept });
		await vi.advanceTimersByTimeAsync(60_000);
		await again.done;
		expect(fake.checks()).toHaveLength(3);

		vi.setSystemTime(START + DAY + 3_600_000);
		expect(isDue(kept, Date.now())).toBe(true);
		const before = fake.log.length;
		const tomorrow = scan(fake.api, { kept });
		await vi.advanceTimersByTimeAsync(60_000);
		await tomorrow.done;
		expect(fake.log.slice(before).map((r) => r.what)).toEqual([
			"followed",
			"top medium_term",
			"top long_term",
			"playlists 0",
			"latest a",
			"latest b",
			"latest c",
		]);
	});

	it("tries the artists it couldn't check again on Try again, not by itself, and last the next day", async () => {
		let broken = false;
		const fake = fakeApi({
			followed: ["a", "b", "c"],
			latest: (id) => (broken && id === "b" ? new SpotifyError("Broke", 500, "server") : []),
		});
		const first = scan(fake.api);
		await vi.advanceTimersByTimeAsync(60_000);
		await first.done;
		const { kept } = first.ctx;

		broken = true;
		const now = scan(fake.api, { kept, mode: "now" });
		await vi.advanceTimersByTimeAsync(60_000);
		await now.done;
		expect(now.result().outcome).toEqual({ kind: "done", failed: ["b"] });
		expect(isDue(kept, Date.now())).toBe(false);

		broken = false;
		const before = fake.checks().length;
		const again = scan(fake.api, { kept, mode: "retry" });
		await vi.advanceTimersByTimeAsync(60_000);
		await again.done;
		expect(
			fake
				.checks()
				.slice(before)
				.map((c) => c.what),
		).toEqual(["latest b"]);
		expect(again.result().outcome).toEqual({ kind: "done", failed: [] });
		expect(isDue(kept, Date.now())).toBe(false);

		// An artist that failed is checked last.
		kept.meta.status = { ...statusOf(kept), failed: ["a"] };
		vi.setSystemTime(Date.now() + DAY);
		const sent = fake.checks().length;
		const tomorrow = scan(fake.api, { kept });
		await vi.advanceTimersByTimeAsync(60_000);
		await tomorrow.done;
		expect(fake.checks().at(-1)?.what).toBe("latest a");
		expect(fake.checks()).toHaveLength(sent + 3);
	});

	it("finishes a Check now that was cut short, instead of calling it done", async () => {
		const fake = fakeApi({ followed: ["a", "b", "c"] });
		const first = scan(fake.api);
		await vi.advanceTimersByTimeAsync(60_000);
		await first.done;
		const { kept } = first.ctx;

		const now = scan(fake.api, { kept, mode: "now" });
		// Cut short after four requests for the sources and one artist.
		await vi.advanceTimersByTimeAsync(4_500);
		now.controller.abort(new AuthError("Session changed", "cancelled"));
		await now.done;
		const checked = fake.checks().length;
		expect(checked).toBe(4);
		expect(isDue(kept, Date.now())).toBe(true);

		const after = scan(fake.api, { kept });
		await vi.advanceTimersByTimeAsync(60_000);
		await after.done;
		expect(
			fake
				.checks()
				.slice(checked)
				.map((c) => c.what),
		).toEqual(["latest b", "latest c"]);
		expect(isDue(kept, Date.now())).toBe(false);
	});

	it("reads a playlist again when it changes", async () => {
		const lists = [playlist("mine", "s1")];
		const fake = fakeApi({ playlists: lists, items: { mine: [song("c")] } });
		const first = scan(fake.api);
		await vi.advanceTimersByTimeAsync(60_000);
		await first.done;
		lists[0] = playlist("mine", "s2");
		const again = scan(fake.api, { kept: first.ctx.kept, mode: "now" });
		await vi.advanceTimersByTimeAsync(60_000);
		await again.done;
		expect(fake.log.filter((r) => r.what.startsWith("items"))).toHaveLength(2);
	});

	it("says why when there's nothing at all to go on", async () => {
		const offline = new SpotifyError("Can't reach Spotify.", 0, "network");
		const api: ScanApi = {
			...fakeApi({}).api,
			followedPage: async () => Promise.reject(offline),
			topArtists: async () => Promise.reject(offline),
			playlistsPage: async () => Promise.reject(offline),
		};
		const run = scan(api);
		await vi.advanceTimersByTimeAsync(10_000);
		await run.done;
		expect(run.result().error).toBe(offline);
		expect(isDue(run.ctx.kept, Date.now())).toBe(false);
	});
});
