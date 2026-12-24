import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { enterDemo, signOut } from "../spotify/auth";
import { DEFAULT_RELEASES, setReleasesPrefs } from "../settings/pageOptions";
import { SpotifyError } from "../spotify/client";
import * as endpoints from "../spotify/releaseEndpoints";
import { BREAKS_MS } from "./scan";
import { markSeen, seenAt } from "./seen";
import { useReleasesSummary } from "./summary";
import {
	CHECK_NOW_COOLDOWN,
	refreshReleases,
	resetReleasesForTests,
	useReleasesView,
	useSeenSince,
} from "./useReleases";

/** Thursday 24 December 2026, noon. */
const NOW = new Date(2026, 11, 24, 12).getTime();
const view = () => useReleasesView.getState();

/** Let the demo's scan run to the end (it isn't paced: its answers cost nothing). */
async function finish() {
	for (let i = 0; i < 100 && (view().progress || !view().ready); i++) await vi.advanceTimersByTimeAsync(1_000);
	expect(view().progress).toBeNull();
}

// Loaded ahead: a module loading takes real time, which fake timers don't wait for.
beforeAll(async () => {
	await Promise.all([import("../spotify/demo/api"), import("../spotify/demo/releases")]);
});

beforeEach(() => {
	vi.useFakeTimers({ now: NOW, toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
	localStorage.clear();
	setReleasesPrefs(DEFAULT_RELEASES);
	resetReleasesForTests();
	enterDemo();
});
afterEach(() => {
	signOut();
	vi.useRealTimers();
});

describe("New releases in the demo", () => {
	it("finds the demo's releases, then asks nothing more for a day", async () => {
		expect(await refreshReleases("demo")).toBe("started");
		await finish();
		const names = view().releases.map((r) => r.name);
		expect(names).toHaveLength(10);
		expect(names).not.toContain(expect.stringMatching(/The Collection/));
		expect(view().checked).toBe(view().artists);
		expect(view().checkedAt).not.toBeNull();
		expect(await refreshReleases("demo")).toBe("fresh");
	});

	it("checks everything again on Check now, then not again for a quarter of an hour", async () => {
		await refreshReleases("demo");
		await finish();
		expect(await refreshReleases("demo", "now")).toBe("started");
		expect(await refreshReleases("demo", "now")).toBe("busy");
		await finish();
		expect(await refreshReleases("demo", "now")).toBe("cooldown");
		vi.setSystemTime((view().checkNowAt ?? 0) + CHECK_NOW_COOLDOWN);
		expect(await refreshReleases("demo", "now")).toBe("started");
		await finish();
	});

	describe("when Spotify asks to slow down", () => {
		const refuseOnce = () =>
			vi
				.spyOn(endpoints, "getArtistLatest")
				.mockRejectedValueOnce(new SpotifyError("Too many", 429, "rate_limited", 1));
		afterEach(() => vi.restoreAllMocks());

		it("ends the check, says when it carries on, and carries on by itself then", async () => {
			const latest = refuseOnce();
			await refreshReleases("demo");
			await finish();
			expect(latest).toHaveBeenCalledTimes(1);
			expect(view()).toMatchObject({ unfinished: true, resumeAt: expect.any(Number) as number, stopped: null });
			// Coming back to the window, again and again, asks nothing.
			for (let i = 0; i < 4; i++) {
				expect(await refreshReleases("demo")).toBe("fresh");
				await vi.advanceTimersByTimeAsync(60_000);
			}
			expect(latest).toHaveBeenCalledTimes(1);
			await vi.advanceTimersByTimeAsync(BREAKS_MS[0]);
			await finish();
			expect(view()).toMatchObject({ unfinished: false, resumeAt: null, pausedUntil: null });
			expect(view().checked).toBe(view().artists);
		});

		it("lets Check now carry on sooner, but not before Spotify's own wait is over", async () => {
			refuseOnce();
			await refreshReleases("demo");
			await finish();
			expect(await refreshReleases("demo", "now")).toBe("paused");
			vi.setSystemTime(view().pausedUntil ?? 0);
			expect(await refreshReleases("demo", "now")).toBe("started");
			await finish();
			expect(view()).toMatchObject({ unfinished: false, resumeAt: null });
			// It finished that check rather than start another, so it didn't use up Check now.
			expect(view().checkNowAt).toBeNull();
		});

		it("carries on by itself only while the page is open once Check once a day is off", async () => {
			const latest = refuseOnce();
			setReleasesPrefs({ background: false });
			await refreshReleases("demo");
			await finish();
			await vi.advanceTimersByTimeAsync(BREAKS_MS[0] + 60_000);
			expect(latest).toHaveBeenCalledTimes(1);
			const page = renderHook(() => useSeenSince("demo"));
			expect(await refreshReleases("demo")).toBe("started");
			await finish();
			act(() => page.unmount());
		});
	});

	it("leaves Check now for later while another tab is checking", async () => {
		await refreshReleases("demo");
		await finish();
		const name = "ss.releases-scan:demo";
		const locks = {
			request: (_name: string, _options: LockOptions, scan: (lock: Lock | null) => unknown) =>
				Promise.resolve(scan(null)),
			query: () => Promise.resolve({ held: [{ name, mode: "exclusive" }], pending: [] }),
		};
		vi.stubGlobal("navigator", Object.assign(Object.create(navigator) as object, { locks }));
		try {
			expect(await refreshReleases("demo", "now")).toBe("elsewhere");
			expect(view().checkNowAt).toBeNull();
		} finally {
			vi.unstubAllGlobals();
		}
		expect(await refreshReleases("demo", "now")).toBe("started");
		await finish();
	});

	it("forgets everything when the session changes, and stops its scan", async () => {
		await refreshReleases("demo");
		await vi.advanceTimersByTimeAsync(1_500);
		expect(view().progress).not.toBeNull();
		signOut();
		expect(view()).toMatchObject({ account: null, ready: false, releases: [], progress: null });
		enterDemo();
		// A new demo session starts from nothing: the demo keeps nothing anywhere.
		expect(await refreshReleases("demo")).toBe("started");
		expect(view().releases).toEqual([]);
		await finish();
	});

	it("counts what's new since the last look, and nothing while the page is on screen", async () => {
		markSeen("demo", NOW - 5 * 86_400_000);
		await refreshReleases("demo");
		await finish();
		// Out one and three days ago: found (on a first check) when they came out.
		expect(useReleasesSummary.getState().unseen).toBe(2);
		const page = renderHook(() => useSeenSince("demo"));
		expect(page.result.current).toBe(NOW - 5 * 86_400_000);
		expect(useReleasesSummary.getState().unseen).toBe(0);
		expect(seenAt("demo")).toBe(Date.now());
		act(() => page.unmount());
		expect(useReleasesSummary.getState().unseen).toBe(0);
		// The period chosen counts too.
		markSeen("demo", NOW - 40 * 86_400_000);
		setReleasesPrefs({ days: 7 });
		expect(useReleasesSummary.getState().unseen).toBe(4);
	});
});
