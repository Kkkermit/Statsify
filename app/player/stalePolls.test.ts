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
