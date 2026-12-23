import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as Endpoints from "../spotify/endpoints";
import type * as Platform from "../lib/platform";
import type { Device, PlaybackState, Track } from "../spotify/types";

vi.mock("../spotify/endpoints", async (original) => ({
	...(await original<typeof Endpoints>()),
	getPlaybackState: vi.fn(async () => null),
	getDevices: vi.fn(async () => []),
	transferPlayback: vi.fn(async () => {}),
	seek: vi.fn(async () => {}),
}));

vi.mock("../lib/platform", async (original) => ({
	...(await original<typeof Platform>()),
	openExternal: vi.fn(async () => true),
}));

const api = await import("../spotify/endpoints");
const { SpotifyError } = await import("../spotify/client");
const { usePlayer } = await import("./store");

const track = { id: "abc", uri: "spotify:track:abc", name: "Abc", durationMs: 200_000 } as unknown as Track;
const snapshot = (progressMs: number, over: Partial<PlaybackState> = {}): PlaybackState => ({ device: null, isPlaying: true, progressMs, shuffle: false, repeat: "off", item: track, context: null, fetchedAt: Date.now(), ...over });
const PC: Device = { id: "pc", name: "PC", type: "Computer", isActive: false, isRestricted: false, volumePercent: 50, supportsVolume: true };
const progress = () => usePlayer.getState().state?.progressMs;

/** A promise settled from outside: an answer from Spotify that arrives when the test says. */
function later<T = void>() {
	let resolve!: (value: T) => void;
	let reject!: (err: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

beforeEach(() => {
	vi.clearAllMocks();
	vi.mocked(api.getPlaybackState).mockResolvedValue(null);
	vi.mocked(api.getDevices).mockResolvedValue([]);
});

afterEach(() => {
	usePlayer.getState().resetAll();
	vi.useRealTimers();
});

describe("seeking", () => {
	it("keeps the new position when Spotify briefly reports the old one", async () => {
		usePlayer.setState({ state: snapshot(30_000) });
		await usePlayer.getState().seek(90_000);
		expect(api.seek).toHaveBeenCalledWith(90_000);
		// A poll answered before Spotify applied the seek still says 0:30.
		vi.mocked(api.getPlaybackState).mockResolvedValueOnce(snapshot(30_500));
		await usePlayer.getState().refresh();
		expect(progress()).toBeGreaterThanOrEqual(90_000);
		expect(progress()).toBeLessThan(92_000);
		// Once Spotify agrees, its numbers are used as they are.
		vi.mocked(api.getPlaybackState).mockResolvedValueOnce(snapshot(90_400));
		await usePlayer.getState().refresh();
		expect(progress()).toBe(90_400);
	});

	it("shows Spotify's position again when it refused the seek", async () => {
		usePlayer.setState({ state: snapshot(30_000) });
		vi.mocked(api.seek).mockRejectedValueOnce(new SpotifyError("Restricted", 403, "restricted"));
		vi.mocked(api.getPlaybackState).mockImplementation(async () => snapshot(30_500));
		await usePlayer.getState().seek(90_000);
		await usePlayer.getState().refresh();
		expect(progress()).toBe(30_500);
	});
});

describe("opening the Spotify app", () => {
	it("moves playback to Spotify once it shows up as a device", async () => {
		vi.useFakeTimers();
		vi.mocked(api.getDevices).mockResolvedValueOnce([]).mockResolvedValue([PC]);
		const opening = usePlayer.getState().openSpotifyApp();
		await vi.advanceTimersByTimeAsync(3_000);
		await opening;
		expect(api.transferPlayback).toHaveBeenCalledWith("pc", false);
	});

	it("stops looking after a session change", async () => {
		vi.useFakeTimers();
		const opening = usePlayer.getState().openSpotifyApp();
		await vi.advanceTimersByTimeAsync(1_500);
		expect(api.getDevices).toHaveBeenCalledTimes(1);
		// Signed out (or into another account) while Spotify was starting.
		usePlayer.getState().resetAll();
		vi.mocked(api.getDevices).mockResolvedValue([PC]);
		await vi.advanceTimersByTimeAsync(12_000);
		await opening;
		expect(api.getDevices).toHaveBeenCalledTimes(1);
		expect(api.transferPlayback).not.toHaveBeenCalled();
	});
});

describe("polling", () => {
	it("skips a routine poll while the last one is still out", async () => {
		const answer = later<PlaybackState | null>();
		vi.mocked(api.getPlaybackState).mockReturnValueOnce(answer.promise);
		const first = usePlayer.getState().poll();
		await usePlayer.getState().poll();
		expect(api.getPlaybackState).toHaveBeenCalledTimes(1);
		answer.resolve(snapshot(30_000));
		await first;
		await usePlayer.getState().poll();
		expect(api.getPlaybackState).toHaveBeenCalledTimes(2);
	});

	it("keeps the song, device and context it already had, so views of them don't render again", async () => {
		const poll = () => snapshot(30_000, { device: { ...PC, isActive: true }, context: { type: "playlist", uri: "spotify:playlist:p" } });
		vi.mocked(api.getPlaybackState).mockResolvedValueOnce(poll()).mockResolvedValueOnce(poll()).mockResolvedValueOnce(snapshot(1_000, { item: { ...track, uri: "spotify:track:next" } }));
		await usePlayer.getState().refresh();
		const first = usePlayer.getState().state!;
		await usePlayer.getState().refresh();
		const second = usePlayer.getState().state!;
		expect(second).not.toBe(first);
		expect(second.item).toBe(first.item);
		expect(second.device).toBe(first.device);
		expect(second.context).toBe(first.context);
		await usePlayer.getState().refresh();
		expect(usePlayer.getState().state!.item?.uri).toBe("spotify:track:next");
	});
});
