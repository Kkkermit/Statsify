import { describe, expect, it, vi } from "vitest";
import type * as Endpoints from "../spotify/endpoints";

vi.mock("../spotify/endpoints", async (orig) => ({
	...(await orig<typeof Endpoints>()),
	getPlaybackState: vi.fn(),
	pause: vi.fn(async () => undefined),
}));

const ep = await import("../spotify/endpoints");
const { usePlayer } = await import("./store");

const deferred = <T,>() => {
	let resolve!: (v: T) => void;
	const promise = new Promise<T>((r) => (resolve = r));
	return { promise, resolve };
};

describe("a poll that answers late", () => {
	const base = { device: null, isPlaying: true, progressMs: 1000, shuffle: false, repeat: "off" as const, item: null, context: null, fetchedAt: Date.now() };

	it("can't revert a local change made since it started", async () => {
		usePlayer.getState().resetAll();
		const gate = deferred<typeof base>();
		vi.mocked(ep.getPlaybackState).mockReturnValueOnce(gate.promise);
		const poll = usePlayer.getState().refresh();
		await new Promise((r) => setTimeout(r, 5));
		usePlayer.setState({ state: { ...base, isPlaying: true } });
		await usePlayer.getState().togglePlay();
		gate.resolve({ ...base, isPlaying: true });
		await poll;
		expect(usePlayer.getState().state?.isPlaying).toBe(false);
		usePlayer.getState().resetAll();
	});

	it("is dropped after a sign-out", async () => {
		const gate = deferred<typeof base>();
		vi.mocked(ep.getPlaybackState).mockReturnValueOnce(gate.promise);
		const poll = usePlayer.getState().refresh();
		usePlayer.getState().resetAll();
		gate.resolve({ ...base });
		await poll;
		expect(usePlayer.getState().state).toBeNull();
	});
});

describe("routine polls while Spotify can't be reached", () => {
	it("come further apart, up to half a minute, and at the usual pace once it answers", async () => {
		const { SpotifyError } = await import("../spotify/client");
		vi.useFakeTimers();
		try {
			usePlayer.getState().resetAll();
			const look = vi.mocked(ep.getPlaybackState);
			look.mockReset();
			look.mockRejectedValue(new SpotifyError("Bad gateway", 502, "server"));
			const pollFor = async (ms: number) => {
				const before = look.mock.calls.length;
				for (let t = 0; t < ms; t += 5_000) {
					await usePlayer.getState().poll();
					await vi.advanceTimersByTimeAsync(5_000);
				}
				return look.mock.calls.length - before;
			};
			expect(await pollFor(300_000)).toBeLessThan(16);
			// What a press asks for isn't held back.
			look.mockResolvedValue(null);
			await usePlayer.getState().refresh();
			expect(await pollFor(60_000)).toBe(12);
		} finally {
			vi.useRealTimers();
			usePlayer.getState().resetAll();
		}
	});
});
