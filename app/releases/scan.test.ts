import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthError } from "../spotify/auth";
import { SpotifyError } from "../spotify/client";
import type { Artist, ArtistAlbum, Playlist, PlaylistItem, Track } from "../spotify/types";
import type { Kept, ReleasesDb } from "./db";
import {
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

interface Fake {
	followed?: string[];
	top?: string[];
	playlists?: Playlist[];
	items?: Record<string, PlaylistItem[]>;
	/** How each artist's check goes (default: no releases). */
	latest?: (id: string) => ArtistAlbum[] | Error;
	/** How long each request takes. */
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
		latest: (id, o) => send(`latest ${id}`, o.before, () => fake.latest?.(id) ?? []),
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

	it("waits Spotify's Retry-After after a 429, and never less than a minute", async () => {
		let refused = 0;
		const fake = fakeApi({
			followed: ["a", "b"],
			latest: (id) =>
				id === "a" && refused++ < 2 ? new SpotifyError("Too many", 429, "rate_limited", refused === 1 ? 5 : 120) : [],
		});
		const run = scan(fake.api);
		await vi.advanceTimersByTimeAsync(10 * 60_000);
		await run.done;
		const checks = fake.checks();
		expect(checks.map((c) => c.what)).toEqual(["latest a", "latest a", "latest a", "latest b"]);
		expect(checks[1].at - checks[0].at).toBeGreaterThanOrEqual(60_000);
		expect(checks[2].at - checks[1].at).toBeGreaterThanOrEqual(120_000);
		expect(run.events.filter((e) => e.type === "paused")).toHaveLength(2);
		expect(run.ctx.kept.meta.status?.pausedUntil).toBeGreaterThan(START);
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
		// The unchanged playlist isn't read again: its snapshot is the same.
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

	it("tries the artists it couldn't check again, however lately they were checked before that", async () => {
		let broken = false;
		const fake = fakeApi({
			followed: ["a", "b", "c"],
			latest: (id) => (broken && id === "b" ? new SpotifyError("Broke", 500, "server") : []),
		});
		const first = scan(fake.api);
		await vi.advanceTimersByTimeAsync(60_000);
		await first.done;
		const { kept } = first.ctx;

		// Check now, a minute later: everything again, and one fails.
		broken = true;
		kept.meta.status = { ...statusOf(kept), checkNowAt: Date.now() };
		const now = scan(fake.api, { kept, mode: "now" });
		await vi.advanceTimersByTimeAsync(60_000);
		await now.done;
		expect(now.result().outcome).toEqual({ kind: "done", failed: ["b"] });
		expect(isDue(kept, Date.now())).toBe(true);

		// Try again asks for that one only, and then nothing is due.
		broken = false;
		const before = fake.checks().length;
		const again = scan(fake.api, { kept });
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
	});

	it("finishes a Check now that was cut short, instead of calling it done", async () => {
		const fake = fakeApi({ followed: ["a", "b", "c"] });
		const first = scan(fake.api);
		await vi.advanceTimersByTimeAsync(60_000);
		await first.done;
		const { kept } = first.ctx;

		kept.meta.status = { ...statusOf(kept), checkNowAt: Date.now() };
		const now = scan(fake.api, { kept, mode: "now" });
		// Four requests for the sources, and one artist: then the page is reloaded.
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
	});
});
