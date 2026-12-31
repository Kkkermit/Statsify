import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type * as Endpoints from "../spotify/endpoints";
import type * as Platform from "../lib/platform";
import type { Device, PlaybackState, Track } from "../spotify/types";

vi.mock("../spotify/endpoints", async (original) => ({
	...(await original<typeof Endpoints>()),
	getPlaybackState: vi.fn(async () => null),
	getDevices: vi.fn(async () => []),
	transferPlayback: vi.fn(async () => {}),
	seek: vi.fn(async () => {}),
	play: vi.fn(async () => {}),
	pause: vi.fn(async () => {}),
	next: vi.fn(async () => {}),
	previous: vi.fn(async () => {}),
	setShuffle: vi.fn(async () => {}),
	setRepeat: vi.fn(async () => {}),
	setVolume: vi.fn(async () => {}),
	addToQueue: vi.fn(async () => {}),
	getQueue: vi.fn(async () => ({ upcoming: [], currentUri: null, full: false })),
}));

vi.mock("../spotify/again", () => ({ answeredAgain: vi.fn(), onAnsweredAgain: vi.fn() }));

vi.mock("../lib/platform", async (original) => ({
	...(await original<typeof Platform>()),
	openExternal: vi.fn(async () => true),
}));

const api = await import("../spotify/endpoints");
const { answeredAgain } = await import("../spotify/again");
const { SpotifyError } = await import("../spotify/client");
const { AuthError, signOut, useAuth } = await import("../spotify/auth");
const { useToasts, useAnnouncer } = await import("../lib/notify");
const { queryClient, queueKey } = await import("../spotify/queries");
const { liveProgress, shownProgress, usePlayer } = await import("./store");
const { queuedHere } = await import("./queue");

const track = { id: "abc", uri: "spotify:track:abc", name: "Abc", artists: [{ id: "band", name: "Band" }], durationMs: 200_000 } as unknown as Track;
const snapshot = (progressMs: number, over: Partial<PlaybackState> = {}): PlaybackState => ({ device: null, isPlaying: true, progressMs, shuffle: false, repeat: "off", item: track, context: null, fetchedAt: Date.now(), ...over });
const PC: Device = { id: "pc", name: "PC", type: "Computer", isActive: false, isRestricted: false, volumePercent: 50, supportsVolume: true };
const progress = () => usePlayer.getState().state?.progressMs;
const toasts = () => useToasts.getState().toasts.map((t) => t.title);
const offline = () => new SpotifyError("Can't reach Spotify.", 0, "network");
const refused = () => new SpotifyError("Player command failed: Restriction violated", 403, "restricted");

/** An answer that arrives when the test says. */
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
	useToasts.setState({ toasts: [] });
	vi.useRealTimers();
});

describe("a song that is in the list twice", () => {
	const song = (id: string) => ({ ...track, id, uri: `spotify:track:${id}`, artists: [], isLocal: false }) as unknown as Track;

	it("plays the one chosen, and on from there", async () => {
		vi.mocked(api.getDevices).mockResolvedValue([{ ...PC, isActive: true }]);
		const list = ["a", "b", "c", "a", "d"].map(song);
		const played = () => vi.mocked(api.play).mock.calls.at(-1)?.[0];
		await usePlayer.getState().playTracks(list, list[3]);
		expect(played()?.uris).toEqual(list.map((t) => t.uri));
		expect(played()?.offset).toEqual({ position: 3 });
		await usePlayer.getState().playTracks(list, list[0]);
		expect(played()?.offset).toEqual({ uri: "spotify:track:a" });
		await usePlayer.getState().playContext("spotify:playlist:p", { offsetUri: "spotify:track:a", offsetPosition: 3 });
		expect(played()?.offset).toEqual({ position: 3 });
	});
});

describe("a change Spotify reports late", () => {
	const before = { device: { ...PC, isActive: true }, isPlaying: true, shuffle: false, repeat: "off" } as const;
	const presses: [string, () => Promise<unknown>, Partial<PlaybackState>][] = [
		["volume", () => usePlayer.getState().setVolume(20), { device: { ...before.device, volumePercent: 20 } }],
		["pause", () => usePlayer.getState().togglePlay(), { isPlaying: false }],
		["shuffle", () => usePlayer.getState().toggleShuffle(), { shuffle: true }],
		["repeat", () => usePlayer.getState().cycleRepeat(), { repeat: "context" }],
	];

	it.each(presses)("stays on show: %s", async (_name, press, after) => {
		vi.useFakeTimers();
		usePlayer.setState({ state: snapshot(30_000, before) });
		vi.mocked(api.getPlaybackState).mockImplementation(async () => snapshot(31_000, before));
		await press();
		await vi.advanceTimersByTimeAsync(2_000);
		await usePlayer.getState().refresh();
		expect(usePlayer.getState().state).toMatchObject(after);
		// By now it's what Spotify does: changed back on another device, say.
		await vi.advanceTimersByTimeAsync(1_500);
		await usePlayer.getState().refresh();
		expect(usePlayer.getState().state).toMatchObject(before);
	});

	it("gives way to music a skip started, and to the device it moved to", async () => {
		const on = { ...before, device: { ...PC, id: "tv", isActive: true, volumePercent: 80 } };
		usePlayer.setState({ state: snapshot(30_000, before) });
		await usePlayer.getState().setVolume(20);
		await usePlayer.getState().togglePlay();
		await usePlayer.getState().next();
		vi.mocked(api.getPlaybackState).mockImplementation(async () => snapshot(0, on));
		await usePlayer.getState().refresh();
		expect(usePlayer.getState().state).toMatchObject(on);
	});
});

describe("seeking", () => {
	it("keeps the new position when Spotify briefly reports the old one", async () => {
		usePlayer.setState({ state: snapshot(30_000) });
		await usePlayer.getState().seek(90_000);
		expect(api.seek).toHaveBeenCalledWith(90_000);
		// Answered before Spotify applied the seek.
		vi.mocked(api.getPlaybackState).mockResolvedValueOnce(snapshot(30_500));
		await usePlayer.getState().refresh();
		expect(progress()).toBeGreaterThanOrEqual(90_000);
		expect(progress()).toBeLessThan(92_000);
		vi.mocked(api.getPlaybackState).mockResolvedValueOnce(snapshot(90_400));
		await usePlayer.getState().refresh();
		expect(progress()).toBe(90_400);
	});

	it("shows the song starting over when a seek to its last second let it end on repeat one", async () => {
		vi.useFakeTimers();
		usePlayer.setState({ state: snapshot(30_000, { repeat: "track" }) });
		await usePlayer.getState().seek(199_000);
		vi.mocked(api.getPlaybackState).mockImplementation(async () => snapshot(600, { repeat: "track" }));
		await vi.advanceTimersByTimeAsync(1_600);
		expect(liveProgress(usePlayer.getState().state)).toBeLessThan(5_000);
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
		usePlayer.getState().resetAll();
		vi.mocked(api.getDevices).mockResolvedValue([PC]);
		await vi.advanceTimersByTimeAsync(12_000);
		await opening;
		expect(api.getDevices).toHaveBeenCalledTimes(1);
		expect(api.transferPlayback).not.toHaveBeenCalled();
	});
});

describe("a change Spotify refused", () => {
	it("is taken back when Spotify can't be reached: shuffle, repeat, volume and a seek", async () => {
		usePlayer.setState({ state: snapshot(30_000, { device: { ...PC, isActive: true } }) });
		vi.mocked(api.setShuffle).mockRejectedValueOnce(offline());
		vi.mocked(api.setRepeat).mockRejectedValueOnce(offline());
		vi.mocked(api.setVolume).mockRejectedValueOnce(offline());
		vi.mocked(api.seek).mockRejectedValueOnce(offline());
		vi.mocked(api.getPlaybackState).mockRejectedValue(offline());
		const p = usePlayer.getState();
		await p.toggleShuffle();
		await p.cycleRepeat();
		await p.setVolume(90);
		await p.seek(150_000);
		const state = usePlayer.getState().state!;
		expect({ shuffle: state.shuffle, repeat: state.repeat, volume: state.device?.volumePercent }).toEqual({ shuffle: false, repeat: "off", volume: 50 });
		expect(state.progressMs).toBeLessThan(40_000);
		expect(usePlayer.getState().issue).toBe("offline");
	});

	it("goes back to what Spotify does, not to the press before it, when quick presses are all refused", async () => {
		usePlayer.setState({ state: snapshot(30_000, { device: { ...PC, isActive: true } }) });
		for (const command of [api.pause, api.play]) vi.mocked(command).mockRejectedValueOnce(offline());
		for (const command of [api.setShuffle, api.setRepeat, api.setVolume, api.seek]) vi.mocked(command).mockRejectedValueOnce(offline()).mockRejectedValueOnce(offline());
		vi.mocked(api.getPlaybackState).mockRejectedValue(offline());
		const p = usePlayer.getState();
		await Promise.all([p.togglePlay(), p.togglePlay()]);
		await Promise.all([p.toggleShuffle(), p.toggleShuffle()]);
		await Promise.all([p.cycleRepeat(), p.cycleRepeat()]);
		await Promise.all([p.setVolume(90), p.setVolume(80)]);
		await Promise.all([p.seek(150_000), p.seek(90_000)]);
		expect(usePlayer.getState().state).toMatchObject({ isPlaying: true, shuffle: false, repeat: "off", device: { volumePercent: 50 } });
		expect(progress()).toBeLessThan(40_000);
	});

	it("goes back to the press that went through when only the next one is refused", async () => {
		usePlayer.setState({ state: snapshot(30_000) });
		vi.mocked(api.setRepeat).mockResolvedValueOnce(undefined).mockRejectedValueOnce(offline());
		vi.mocked(api.getPlaybackState).mockRejectedValue(offline());
		await Promise.all([usePlayer.getState().cycleRepeat(), usePlayer.getState().cycleRepeat()]);
		expect(usePlayer.getState().state?.repeat).toBe("context");
	});

	it("shows Spotify's position after two quick seeks it refused", async () => {
		usePlayer.setState({ state: snapshot(30_000) });
		vi.mocked(api.seek).mockRejectedValueOnce(refused()).mockRejectedValueOnce(refused());
		vi.mocked(api.getPlaybackState).mockImplementation(async () => snapshot(31_000));
		await Promise.all([usePlayer.getState().seek(150_000), usePlayer.getState().seek(90_000)]);
		expect(progress()).toBeLessThan(40_000);
	});

	it("keeps a newer press that went through", async () => {
		usePlayer.setState({ state: snapshot(30_000) });
		const first = later();
		vi.mocked(api.setShuffle).mockReturnValueOnce(first.promise);
		vi.mocked(api.getPlaybackState).mockRejectedValue(offline());
		const on = usePlayer.getState().toggleShuffle();
		const off = usePlayer.getState().toggleShuffle();
		first.reject(offline());
		await Promise.all([on, off]);
		expect(usePlayer.getState().state?.shuffle).toBe(false);
		expect(api.setShuffle).toHaveBeenLastCalledWith(false);
	});

	it("says nothing when Spotify refused to pause what another device had already paused", async () => {
		usePlayer.setState({ state: snapshot(30_000) });
		vi.mocked(api.pause).mockRejectedValueOnce(refused());
		vi.mocked(api.getPlaybackState).mockResolvedValue(snapshot(31_000, { isPlaying: false }));
		await usePlayer.getState().togglePlay();
		expect(usePlayer.getState().state?.isPlaying).toBe(false);
		expect(toasts()).toEqual([]);
	});

	it("says nothing when Spotify refused to play what plays already and another press keeps it from being asked", async () => {
		usePlayer.setState({ state: snapshot(30_000) });
		const [shuffled, skipped, look] = [later(), later(), later<PlaybackState>()];
		vi.mocked(api.setShuffle).mockReturnValueOnce(shuffled.promise);
		vi.mocked(api.play).mockRejectedValueOnce(refused());
		vi.mocked(api.next).mockReturnValueOnce(skipped.promise);
		vi.mocked(api.getPlaybackState).mockReturnValueOnce(look.promise);
		const p = usePlayer.getState();
		const presses = [p.toggleShuffle(), p.togglePlay(), p.togglePlay()];
		shuffled.resolve();
		await vi.waitFor(() => expect(api.getPlaybackState).toHaveBeenCalled());
		expect(api.pause).not.toHaveBeenCalled();
		presses.push(p.next());
		look.resolve(snapshot(31_000, { shuffle: true }));
		skipped.resolve();
		await Promise.all(presses);
		expect(usePlayer.getState().state?.isPlaying).toBe(true);
		expect(toasts()).toEqual([]);
	});

	it("takes back a refused pause when Spotify can't be asked what it plays", async () => {
		usePlayer.setState({ state: snapshot(30_000) });
		vi.mocked(api.pause).mockRejectedValueOnce(refused());
		vi.mocked(api.getPlaybackState).mockRejectedValue(new SpotifyError("Service unavailable", 503, "server"));
		await usePlayer.getState().togglePlay();
		expect(usePlayer.getState().state?.isPlaying).toBe(true);
		expect(toasts()).toEqual(["Not available on this device"]);
	});

	it("still says so when the refusal left things as they were", async () => {
		usePlayer.setState({ state: snapshot(30_000) });
		vi.mocked(api.setShuffle).mockRejectedValueOnce(refused());
		vi.mocked(api.getPlaybackState).mockResolvedValue(snapshot(31_000));
		await usePlayer.getState().toggleShuffle();
		expect(usePlayer.getState().state?.shuffle).toBe(false);
		expect(toasts()).toEqual(["Not available on this device"]);
	});

	it("shows one toast for the same failure, however often it's pressed", async () => {
		usePlayer.setState({ state: snapshot(30_000) });
		vi.mocked(api.next).mockRejectedValue(new SpotifyError("Service unavailable", 503, "server"));
		for (let i = 0; i < 3; i++) await usePlayer.getState().next();
		expect(toasts()).toEqual(["Spotify had a problem"]);
	});

	it("says a press was lost on a connection that is back at once, not on one still down", async () => {
		vi.mocked(api.next).mockRejectedValueOnce(offline()).mockRejectedValueOnce(offline());
		vi.mocked(api.getPlaybackState).mockRejectedValueOnce(offline());
		await usePlayer.getState().next();
		await vi.waitFor(() => expect(usePlayer.getState().error).not.toBeNull());
		expect(usePlayer.getState().issue).toBe("offline");
		expect(toasts()).toEqual([]);

		vi.mocked(api.getPlaybackState).mockResolvedValue(snapshot(1_000));
		await usePlayer.getState().next();
		await vi.waitFor(() => expect(toasts()).toEqual(["Couldn't reach Spotify for a moment"]));
		expect(usePlayer.getState().issue).toBeNull();
	});

	it("says a device has gone offline when playback can't move to it", async () => {
		vi.mocked(api.transferPlayback).mockRejectedValueOnce(new SpotifyError("Device not found", 404, "not_found"));
		expect(await usePlayer.getState().transfer("speaker", false, "Kitchen")).toBe(false);
		expect(toasts()).toEqual(["Kitchen isn't online any more"]);
	});

	it("says nothing for a command a session change cut short", async () => {
		usePlayer.setState({ state: snapshot(30_000) });
		vi.mocked(api.next).mockRejectedValueOnce(new AuthError("Session changed", "cancelled"));
		await usePlayer.getState().next();
		expect(toasts()).toEqual([]);
	});

	it("explains a rate limit in words", async () => {
		usePlayer.setState({ state: snapshot(30_000) });
		vi.mocked(api.next).mockRejectedValueOnce(new SpotifyError("API rate limit exceeded", 429, "rate_limited"));
		await usePlayer.getState().next();
		expect(toasts()).toEqual(["Spotify asked us to slow down"]);
	});
});

describe("a session change while a command is out", () => {
	it("drops its refusal: no toast, and the next account's player is left alone", async () => {
		usePlayer.setState({ state: snapshot(30_000) });
		const answer = later();
		vi.mocked(api.setShuffle).mockReturnValueOnce(answer.promise);
		const pressed = usePlayer.getState().toggleShuffle();
		// This store is reset a render later.
		useAuth.setState({ session: useAuth.getState().session + 1 });
		usePlayer.setState({ state: snapshot(5_000, { shuffle: true }) });
		answer.reject(new SpotifyError("Service unavailable", 503, "server"));
		await pressed;
		expect(toasts()).toEqual([]);
		expect(usePlayer.getState().state?.shuffle).toBe(true);
		expect(api.getPlaybackState).not.toHaveBeenCalled();
	});
});

describe("a press on a view that is out of date", () => {
	it("looks at the player again first when the last look is old (the tray)", async () => {
		vi.useFakeTimers();
		vi.mocked(api.getPlaybackState).mockResolvedValueOnce(snapshot(30_000));
		await usePlayer.getState().refresh();
		// Paused on a phone while the window is in the tray.
		await vi.advanceTimersByTimeAsync(15_000);
		vi.mocked(api.getPlaybackState).mockResolvedValue(snapshot(31_000, { isPlaying: false }));
		await usePlayer.getState().togglePlay();
		expect(api.pause).not.toHaveBeenCalled();
		expect(api.play).toHaveBeenCalledTimes(1);
		expect(usePlayer.getState().state?.isPlaying).toBe(true);
	});

	it("Play pressed when the first look failed leaves music it finds playing alone, offline until then or not", async () => {
		const p = usePlayer.getState();
		for (const failure of [offline(), new SpotifyError("Service unavailable", 503, "server")]) {
			p.resetAll();
			vi.mocked(api.getPlaybackState).mockRejectedValueOnce(failure).mockResolvedValueOnce(snapshot(30_000));
			await p.refresh();
			await p.togglePlay();
			expect(usePlayer.getState().state?.isPlaying).toBe(true);
		}
		expect(api.pause).not.toHaveBeenCalled();
		expect(api.play).not.toHaveBeenCalled();
		await p.togglePlay();
		expect(api.pause).toHaveBeenCalledTimes(1);
	});

	it("a song chosen while the press before it looks at the player goes out after that press", async () => {
		vi.useFakeTimers();
		vi.mocked(api.next).mockReset().mockResolvedValue(undefined);
		vi.mocked(api.getPlaybackState).mockResolvedValueOnce(snapshot(30_000));
		const p = usePlayer.getState();
		await p.refresh();
		await vi.advanceTimersByTimeAsync(15_000);
		const look = later<PlaybackState | null>();
		vi.mocked(api.getPlaybackState).mockReturnValueOnce(look.promise);
		const presses = [p.next(), p.togglePlay(), p.playUris([track.uri])];
		await vi.advanceTimersByTimeAsync(500);
		expect(api.play).not.toHaveBeenCalled();
		look.resolve(snapshot(45_000));
		await Promise.all(presses);
		// One look for the three.
		expect(api.getPlaybackState).toHaveBeenCalledTimes(2);
		const order = [api.next, api.pause, api.play].map((command) => vi.mocked(command).mock.invocationCallOrder);
		expect(order.flat()).toEqual(order.flat().toSorted((a, b) => a - b));
		expect(order.map((calls) => calls.length)).toEqual([1, 1, 1]);
	});

	it("a look answered while a press is on its way doesn't take it back, so a second press counts from the first", async () => {
		usePlayer.setState({ state: snapshot(30_000, { device: { ...PC, isActive: true }, repeat: "context" }) });
		const sent = later();
		vi.mocked(api.setRepeat).mockReturnValueOnce(sent.promise);
		const first = usePlayer.getState().cycleRepeat();
		expect(usePlayer.getState().state?.repeat).toBe("track");
		// Answered before Spotify carried the press out: still repeating all.
		vi.mocked(api.getPlaybackState).mockResolvedValueOnce(snapshot(30_100, { device: { ...PC, isActive: true }, repeat: "context" }));
		await usePlayer.getState().refresh();
		expect(usePlayer.getState().state?.repeat).toBe("track");
		const second = usePlayer.getState().cycleRepeat();
		sent.resolve();
		await Promise.all([first, second]);
		expect(vi.mocked(api.setRepeat).mock.calls.map(([mode]) => mode)).toEqual(["track", "off"]);
		expect(usePlayer.getState().state?.repeat).toBe("off");
	});

	it("doesn't wait for that look when the view is current", async () => {
		vi.mocked(api.getPlaybackState).mockResolvedValueOnce(snapshot(30_000));
		await usePlayer.getState().refresh();
		await usePlayer.getState().togglePlay();
		expect(api.getPlaybackState).toHaveBeenCalledTimes(1);
		expect(api.pause).toHaveBeenCalledTimes(1);
	});
});

describe("presses close together", () => {
	afterEach(() => {
		for (const command of [api.pause, api.play, api.next, api.seek, api.setShuffle, api.setRepeat, api.setVolume, api.transferPlayback]) vi.mocked(command).mockReset().mockResolvedValue(undefined);
	});

	/** Commands in the order they went out, each waiting for the test to answer it. */
	function held() {
		const sent: string[] = [];
		const answers: (() => void)[] = [];
		const hold = (name: string) => () => {
			sent.push(name);
			const answer = later();
			answers.push(answer.resolve);
			return answer.promise;
		};
		vi.mocked(api.pause).mockImplementation(hold("pause"));
		vi.mocked(api.play).mockImplementation((req) => hold(req?.uris ? `play ${req.uris[0]}` : req?.contextUri ? `play ${req.contextUri}` : "play")());
		vi.mocked(api.next).mockImplementation(hold("next"));
		vi.mocked(api.seek).mockImplementation((ms) => hold(`seek ${ms}`)());
		vi.mocked(api.setShuffle).mockImplementation((on) => hold(`shuffle ${on}`)());
		vi.mocked(api.setRepeat).mockImplementation((mode) => hold(`repeat ${mode}`)());
		vi.mocked(api.setVolume).mockImplementation((v) => hold(`volume ${v}`)());
		vi.mocked(api.transferPlayback).mockImplementation((id) => hold(`device ${id}`)());
		const answer = async () => {
			answers.shift()?.();
			await new Promise((r) => setTimeout(r));
		};
		return { sent, answer };
	}
	const start = () => usePlayer.setState({ state: snapshot(30_000, { device: { ...PC, isActive: true } }) });
	const song = (id: string) => ({ ...track, id, uri: `spotify:track:${id}`, artists: [] }) as Track;

	it("Play/Pause: the last press is what Spotify is left with, whichever command would have been faster", async () => {
		start();
		const { sent, answer } = held();
		const p = usePlayer.getState();
		const presses = [p.togglePlay(), p.togglePlay(), p.togglePlay(), p.togglePlay()];
		// Sent together, either could arrive last.
		await vi.waitFor(() => expect(sent).toEqual(["pause"]));
		await answer();
		expect(sent).toEqual(["pause", "play"]);
		await answer();
		await Promise.all(presses);
		expect(usePlayer.getState().state?.isPlaying).toBe(true);
		expect(toasts()).toEqual([]);
	});

	it("Play/Pause pressed three times pauses once: Spotify refuses to pause what is paused", async () => {
		start();
		const { sent, answer } = held();
		const p = usePlayer.getState();
		const presses = [p.togglePlay(), p.togglePlay(), p.togglePlay()];
		await vi.waitFor(() => expect(sent).toHaveLength(1));
		await answer();
		await Promise.all(presses);
		expect(sent).toEqual(["pause"]);
		expect(usePlayer.getState().state?.isPlaying).toBe(false);
	});

	it("Pause goes out again when the Play since the last one failed, which may have been carried out all the same", async () => {
		start();
		const { sent, answer } = held();
		const failing = later();
		vi.mocked(api.play).mockImplementationOnce(() => {
			sent.push("play");
			return failing.promise;
		});
		const p = usePlayer.getState();
		const presses = [p.togglePlay(), p.togglePlay()];
		await vi.waitFor(() => expect(sent).toEqual(["pause"]));
		await answer();
		presses.push(p.togglePlay());
		failing.reject(new SpotifyError("Service unavailable", 503, "server"));
		await vi.waitFor(() => expect(sent).toEqual(["pause", "play", "pause"]));
		await answer();
		await Promise.all(presses);
	});

	it("a drag, a mode or a song chosen again before the last went through: only the first and the last go out, in turn", async () => {
		start();
		const { sent, answer } = held();
		const p = usePlayer.getState();
		const a = song("a");
		const b = song("b");
		const c = song("c");
		const cases: [string, () => Promise<unknown>[], string[]][] = [
			["seek", () => [p.seek(10_000), p.seek(90_000), p.seek(50_000)], ["seek 10000", "seek 50000"]],
			["repeat", () => [p.cycleRepeat(), p.cycleRepeat(), p.cycleRepeat(), p.cycleRepeat(), p.cycleRepeat()], ["repeat context", "repeat track"]],
			["shuffle", () => [p.toggleShuffle(), p.toggleShuffle(), p.toggleShuffle(), p.toggleShuffle()], ["shuffle true", "shuffle false"]],
			["volume", () => [p.setVolume(10), p.setVolume(80), p.setVolume(35)], ["volume 10", "volume 35"]],
			["song", () => [p.playTracks([a]), p.playTracks([b]), p.playTracks([c])], ["play spotify:track:a", "play spotify:track:c"]],
			["device", () => [p.transfer("pc"), p.transfer("tv"), p.transfer("phone")], ["device pc", "device phone"]],
		];
		for (const [name, press, expected] of cases) {
			sent.length = 0;
			const presses = press();
			await vi.waitFor(() => expect(sent, name).toHaveLength(1));
			await answer();
			expect(sent, name).toEqual(expected);
			await answer();
			await Promise.all(presses);
		}
		const { state } = usePlayer.getState();
		expect({ shuffle: state?.shuffle, repeat: state?.repeat, volume: state?.device?.volumePercent }).toEqual({ shuffle: false, repeat: "track", volume: 35 });
	});

	it("Next goes out at once however often it's pressed, and a Pause after them waits: a skip starts the music", async () => {
		start();
		const { sent, answer } = held();
		const p = usePlayer.getState();
		const presses = [p.next(), p.next(), p.next(), p.togglePlay(), p.setVolume(20)];
		await vi.waitFor(() => expect(sent).toEqual(["next", "next", "next", "volume 20"]));
		await answer();
		await answer();
		expect(sent).toHaveLength(4);
		await answer();
		expect(sent.at(-1)).toBe("pause");
		await answer();
		await answer();
		await Promise.all(presses);
	});

	it("a command Spotify doesn't answer holds up the ones after it, and what is shown, for a few seconds only", async () => {
		vi.useFakeTimers();
		start();
		const { sent } = held();
		const p = usePlayer.getState();
		void p.next();
		void p.togglePlay();
		await vi.advanceTimersByTimeAsync(2_000);
		expect(sent).toEqual(["next"]);
		await vi.advanceTimersByTimeAsync(1_500);
		expect(sent).toEqual(["next", "pause"]);
		await vi.advanceTimersByTimeAsync(3_500);
		vi.mocked(api.getPlaybackState).mockResolvedValue(snapshot(37_000));
		await p.poll();
		expect(usePlayer.getState().state?.isPlaying).toBe(true);
	});

	it("a command waiting out Spotify's rate limit keeps its place, however long that takes", async () => {
		vi.useFakeTimers();
		useAuth.setState({ status: "signed-in", tokens: { accessToken: "a", refreshToken: "r", expiresAt: Date.now() + 3_600_000, scope: "" } });
		start();
		const real = await vi.importActual<typeof Endpoints>("../spotify/endpoints");
		vi.mocked(api.next).mockImplementation(real.next);
		vi.mocked(api.pause).mockImplementation(real.pause);
		const sent: string[] = [];
		vi.stubGlobal("fetch", async (url: string) => {
			sent.push(url.split("/").at(-1)!);
			return sent.length === 1 ? new Response("", { status: 429, headers: { "Retry-After": "10" } }) : new Response(null, { status: 204 });
		});
		const presses = [usePlayer.getState().next(), usePlayer.getState().togglePlay()];
		await vi.advanceTimersByTimeAsync(9_000);
		expect(sent).toEqual(["next"]);
		await vi.advanceTimersByTimeAsync(3_000);
		await Promise.all(presses);
		expect(sent).toEqual(["next", "next", "pause"]);
		vi.unstubAllGlobals();
		// The limit ends with the session.
		signOut();
	});

	it("a device picked is the one the list shows at once, so going straight back is another move", async () => {
		start();
		const { sent, answer } = held();
		const list = (active: string) => [PC, { ...PC, id: "tv", name: "TV" }].map((d) => ({ ...d, isActive: d.id === active }));
		const active = () => queryClient.getQueryData<Device[]>(["user", "devices"])?.find((d) => d.isActive)?.id;
		queryClient.setQueryData(["user", "devices"], list("pc"));
		const there = usePlayer.getState().transfer("tv");
		expect(active()).toBe("tv");
		const back = usePlayer.getState().transfer("pc");
		expect(active()).toBe("pc");
		await answer();
		await answer();
		await Promise.all([there, back]);
		expect(sent).toEqual(["device tv", "device pc"]);
		vi.mocked(api.transferPlayback).mockRejectedValueOnce(offline());
		await usePlayer.getState().transfer("tv");
		expect(active()).toBe("pc");
		queryClient.clear();
	});

	it("a device picked while a press is moving playback to another is where the music ends up", async () => {
		start();
		vi.mocked(api.getDevices).mockResolvedValue([PC]);
		const { sent, answer } = held();
		vi.mocked(api.play).mockRejectedValueOnce(new SpotifyError("No active device", 404, "no_active_device"));
		const p = usePlayer.getState();
		const presses: Promise<unknown>[] = [p.playUris([track.uri])];
		await vi.waitFor(() => expect(sent).toEqual(["device pc"]));
		presses.push(p.transfer("tv"));
		await answer();
		await answer();
		await answer();
		await Promise.all(presses);
		expect(sent).toEqual(["device pc", "play spotify:track:abc", "device tv"]);
	});

	it("a song chosen while a playlist is still being shuffled plays, not the playlist", async () => {
		start();
		const { sent, answer } = held();
		const p = usePlayer.getState();
		const list = p.playContext("spotify:playlist:p", { shuffle: true });
		const chosen = p.playTracks([song("a")]);
		for (let i = 0; i < 3; i++) await answer();
		await Promise.all([list, chosen]);
		expect(sent).toEqual(["shuffle true", "play spotify:track:a"]);
	});
});

describe("controls Spotify refuses", () => {
	it("sends nothing for what Spotify disallows now, and repeat skips a mode it refuses", async () => {
		usePlayer.setState({ state: snapshot(30_000, { disallows: { next: true, shuffle: true, repeatTrack: true }, repeat: "context" }) });
		const p = usePlayer.getState();
		await p.next();
		await p.toggleShuffle();
		await p.cycleRepeat();
		expect(api.next).not.toHaveBeenCalled();
		expect(api.setShuffle).not.toHaveBeenCalled();
		expect(api.setRepeat).toHaveBeenCalledWith("off");
	});

	it("goes back a song where Spotify allows that but not seeking, and says when it allows neither", async () => {
		usePlayer.setState({ state: snapshot(30_000, { disallows: { seek: true } }) });
		await usePlayer.getState().previous();
		expect(api.previous).toHaveBeenCalledTimes(1);
		expect(api.seek).not.toHaveBeenCalled();
		vi.mocked(api.getPlaybackState).mockResolvedValueOnce(snapshot(30_000, { disallows: { seek: true, previous: true } }));
		await usePlayer.getState().refresh();
		await usePlayer.getState().previous();
		expect(api.previous).toHaveBeenCalledTimes(1);
		expect(api.seek).not.toHaveBeenCalled();
		await vi.waitFor(() => expect(useAnnouncer.getState().message).toBe("Spotify doesn't allow going back right now"));
	});

	it("goes back a song when pressed just after Next, before a look at the player shows the new one", async () => {
		vi.useFakeTimers();
		// The first song of a playlist, 30 s in.
		usePlayer.setState({ state: snapshot(30_000, { disallows: { previous: true } }) });
		const skip = later();
		vi.mocked(api.next).mockReturnValueOnce(skip.promise);
		const next = usePlayer.getState().next();
		// The skip is still on its way.
		await usePlayer.getState().previous();
		skip.resolve();
		await next;
		await usePlayer.getState().previous();
		expect(api.previous).toHaveBeenCalledTimes(2);
		expect(api.seek).not.toHaveBeenCalled();
		vi.mocked(api.getPlaybackState).mockResolvedValueOnce(snapshot(30_000));
		await usePlayer.getState().refresh();
		await usePlayer.getState().previous();
		expect(api.previous).toHaveBeenCalledTimes(2);
		expect(api.seek).toHaveBeenCalledWith(0);
	});

	it("sends nothing to a device Spotify lets no app control", async () => {
		usePlayer.setState({ state: snapshot(30_000, { device: { ...PC, isActive: true, isRestricted: true } }) });
		const p = usePlayer.getState();
		await p.togglePlay();
		await p.next();
		await p.previous();
		await p.setVolume(10);
		for (const call of [api.pause, api.next, api.previous, api.seek, api.setVolume]) expect(call).not.toHaveBeenCalled();
		expect(toasts()).toEqual([]);
	});
});

describe("playing from the queue", () => {
	const song = (n: number) => ({ ...track, id: `q${n}`, uri: `spotify:track:q${n}`, name: `Queued ${n}` }) as Track;
	const upcoming = [song(1), song(2), song(3), song(4)];
	const playing = () => usePlayer.getState().state?.item?.uri;
	const queued = () => queryClient.getQueryData<{ upcoming: Track[] }>(queueKey())?.upcoming.map((t) => t.name);
	/** Skips that wait for the test to let each one through. */
	const heldSkips = (n: number) => {
		const answers = Array.from({ length: n }, () => later());
		for (const a of answers) vi.mocked(api.next).mockReturnValueOnce(a.promise);
		return answers;
	};

	beforeEach(() => {
		// Without answers left over from other tests' skips.
		vi.mocked(api.next).mockReset().mockResolvedValue(undefined);
		usePlayer.setState({ state: snapshot(30_000, { context: { type: "playlist", uri: "spotify:playlist:p" } }) });
		queryClient.setQueryData(queueKey(), { upcoming, currentUri: track.uri, full: false });
	});
	afterEach(() => queryClient.clear());

	it("skips once per song before it, in turn, showing the song and what follows it at once", async () => {
		const skips = heldSkips(3);
		const jump = usePlayer.getState().playFromQueue(upcoming[2], 2);
		expect(playing()).toBe(upcoming[2].uri);
		expect(queued()).toEqual(["Queued 4"]);
		for (let i = 0; i < 3; i++) {
			await vi.waitFor(() => expect(api.next).toHaveBeenCalledTimes(i + 1));
			// Showing a song passed over.
			vi.mocked(api.getPlaybackState).mockResolvedValueOnce(snapshot(0, { item: upcoming[i] }));
			await usePlayer.getState().refresh();
			expect(playing()).toBe(upcoming[2].uri);
			skips[i].resolve();
		}
		await jump;
		expect(api.next).toHaveBeenCalledTimes(3);
		expect(api.play).not.toHaveBeenCalled();
		// The playlist goes on after it.
		expect(usePlayer.getState().state?.context?.uri).toBe("spotify:playlist:p");
		await vi.waitFor(() => expect(useAnnouncer.getState().message).toBe("Playing Queued 3"));
	});

	it("keeps what follows the song when Spotify's answer for the queue was already on its way", async () => {
		const answer = later<{ upcoming: Track[] }>();
		const asked = queryClient.fetchQuery({ queryKey: queueKey(), queryFn: () => answer.promise, staleTime: 0 });
		const jump = usePlayer.getState().playFromQueue(upcoming[1], 1);
		// Asked before the skips.
		answer.resolve({ upcoming });
		await asked.catch(() => undefined);
		expect(queued()).toEqual(["Queued 3", "Queued 4"]);
		await jump;
	});

	it("skips once for the first song in Up next", async () => {
		await usePlayer.getState().playFromQueue(upcoming[0], 0);
		expect(api.next).toHaveBeenCalledTimes(1);
		expect(playing()).toBe(upcoming[0].uri);
	});

	it("adds to the queue only once a jump is done: a song added before would move where it lands", async () => {
		const skips = heldSkips(2);
		const jump = usePlayer.getState().playFromQueue(upcoming[1], 1);
		const added = usePlayer.getState().addToQueue(song(9));
		for (let i = 0; i < 2; i++) {
			await vi.waitFor(() => expect(api.next).toHaveBeenCalledTimes(i + 1));
			expect(api.addToQueue).not.toHaveBeenCalled();
			skips[i].resolve();
		}
		await Promise.all([jump, added]);
		expect(api.addToQueue).toHaveBeenCalledWith(song(9).uri);
	});

	it("ignores another press while a jump is under way, which would count from the wrong song", async () => {
		const skips = heldSkips(2);
		const jump = usePlayer.getState().playFromQueue(upcoming[1], 1);
		await usePlayer.getState().playFromQueue(upcoming[3], 1);
		skips.forEach((s) => s.resolve());
		await jump;
		expect(api.next).toHaveBeenCalledTimes(2);
		expect(playing()).toBe(upcoming[1].uri);
	});

	it("stops for a new list played meanwhile: no more skips after the one out, which goes first", async () => {
		const skips = heldSkips(4);
		const jump = usePlayer.getState().playFromQueue(upcoming[3], 3);
		await vi.waitFor(() => expect(api.next).toHaveBeenCalledTimes(1));
		const album = usePlayer.getState().playContext("spotify:album:a");
		await Promise.resolve();
		// It could reach Spotify before the skip still out, which would pass its first song.
		expect(api.play).not.toHaveBeenCalled();
		vi.mocked(api.getPlaybackState).mockResolvedValue(snapshot(300, { item: song(9) }));
		skips[0].resolve();
		await Promise.all([jump, album]);
		expect(api.next).toHaveBeenCalledTimes(1);
		expect(api.play).toHaveBeenCalledWith(expect.objectContaining({ contextUri: "spotify:album:a" }));
		// Of the list, not of the song the skips were heading for.
		await vi.waitFor(() => expect(useAnnouncer.getState().message).toBe("Playing Queued 9 by Band"));
	});

	it("moves on from the song chosen: Next, Previous and a seek wait for the skips to reach it", async () => {
		const skips = heldSkips(2);
		const jump = usePlayer.getState().playFromQueue(upcoming[1], 1);
		await vi.waitFor(() => expect(api.next).toHaveBeenCalledTimes(1));
		const presses = [usePlayer.getState().next(), usePlayer.getState().previous(), usePlayer.getState().seek(60_000)];
		// Shown at once; Spotify hears of it when it plays the song.
		expect(progress()).toBe(60_000);
		skips[0].resolve();
		await vi.waitFor(() => expect(api.next).toHaveBeenCalledTimes(2));
		expect(api.previous).not.toHaveBeenCalled();
		expect(api.seek).not.toHaveBeenCalled();
		skips[1].resolve();
		await Promise.all([jump, ...presses]);
		expect(api.next).toHaveBeenCalledTimes(3);
		expect(api.seek).toHaveBeenCalledWith(60_000);
	});

	it("Next and then Pause pressed during a jump go out in that order: a skip starts the music", async () => {
		const [first] = heldSkips(1);
		const p = usePlayer.getState();
		const presses = [p.playFromQueue(upcoming[0], 0), p.next(), p.togglePlay()];
		first.resolve();
		await Promise.all(presses);
		expect(vi.mocked(api.pause).mock.invocationCallOrder[0]).toBeGreaterThan(vi.mocked(api.next).mock.invocationCallOrder[1]);
	});

	it("a seek pressed during a long jump keeps its place against the looks after it lands", async () => {
		vi.useFakeTimers();
		const skips = heldSkips(1);
		const jump = usePlayer.getState().playFromQueue(upcoming[0], 0);
		const seek = usePlayer.getState().seek(60_000);
		// Longer than a seek is usually given to land.
		await vi.advanceTimersByTimeAsync(5_000);
		skips[0].resolve();
		await Promise.all([jump, seek]);
		expect(api.seek).toHaveBeenCalledWith(60_000);
		// Answered before Spotify moved there.
		vi.mocked(api.getPlaybackState).mockResolvedValueOnce(snapshot(1_000, { item: upcoming[0] }));
		await usePlayer.getState().refresh();
		expect(progress()).toBeGreaterThanOrEqual(60_000);
	});

	it("stops at a refusal and shows what Spotify plays after the skips it carried out", async () => {
		vi.mocked(api.next).mockResolvedValueOnce(undefined).mockRejectedValueOnce(new SpotifyError("Service unavailable", 503, "server"));
		vi.mocked(api.getPlaybackState).mockResolvedValue(snapshot(0, { item: upcoming[0] }));
		await usePlayer.getState().playFromQueue(upcoming[3], 3);
		expect(api.next).toHaveBeenCalledTimes(2);
		await vi.waitFor(() => expect(playing()).toBe(upcoming[0].uri));
		expect(toasts()).toEqual(["Spotify had a problem"]);
	});

	it("sends no more skips once the session has changed", async () => {
		const skips = heldSkips(1);
		const jump = usePlayer.getState().playFromQueue(upcoming[3], 3);
		await vi.waitFor(() => expect(api.next).toHaveBeenCalledTimes(1));
		useAuth.setState({ session: useAuth.getState().session + 1 });
		skips[0].resolve();
		await jump;
		expect(api.next).toHaveBeenCalledTimes(1);
		expect(toasts()).toEqual([]);
	});

	it("carries on from where it was on the device Spotify moves to", async () => {
		vi.mocked(api.next)
			.mockResolvedValueOnce(undefined)
			.mockRejectedValueOnce(new SpotifyError("Player command failed: No active device found", 404, "no_active_device"));
		vi.mocked(api.getDevices).mockResolvedValue([PC]);
		await usePlayer.getState().playFromQueue(upcoming[2], 2);
		expect(api.transferPlayback).toHaveBeenCalledWith("pc", false);
		// One before the device was lost, and two after.
		expect(api.next).toHaveBeenCalledTimes(4);
		expect(vi.mocked(api.next).mock.calls.slice(2)).toEqual([["pc"], ["pc"]]);
	});

	describe("from a list shown for a while", () => {
		const shownFor = (ms: number) => queryClient.setQueryData(queueKey(), { upcoming, currentUri: track.uri, full: false }, { updatedAt: Date.now() - ms });

		it("counts its skips on the queue as it is now: a song has ended since, or one was added on a phone", async () => {
			shownFor(10_000);
			vi.mocked(api.getQueue).mockResolvedValueOnce({ upcoming: upcoming.slice(1), currentUri: upcoming[0].uri, full: false });
			await usePlayer.getState().playFromQueue(upcoming[2], 2);
			expect(api.next).toHaveBeenCalledTimes(2);

			vi.mocked(api.next).mockClear();
			usePlayer.setState({ state: snapshot(30_000) });
			shownFor(10_000);
			vi.mocked(api.getQueue).mockResolvedValueOnce({ upcoming: [song(9), ...upcoming], currentUri: track.uri, full: false });
			await usePlayer.getState().playFromQueue(upcoming[2], 2);
			expect(api.next).toHaveBeenCalledTimes(4);
		});

		it("plays the nearest of two of the same song, and skips nothing for one that plays by now", async () => {
			shownFor(10_000);
			vi.mocked(api.getQueue).mockResolvedValueOnce({ upcoming: [song(3), song(1), song(3), song(4)], currentUri: track.uri, full: false });
			await usePlayer.getState().playFromQueue(upcoming[2], 2);
			expect(api.next).toHaveBeenCalledTimes(3);

			vi.mocked(api.next).mockClear();
			usePlayer.setState({ state: snapshot(30_000) });
			shownFor(10_000);
			vi.mocked(api.getQueue).mockResolvedValueOnce({ upcoming: upcoming.slice(1), currentUri: upcoming[0].uri, full: false });
			await usePlayer.getState().playFromQueue(upcoming[0], 0);
			expect(api.next).not.toHaveBeenCalled();
			expect(playing()).toBe(upcoming[0].uri);
		});

		it("counts from the song on show while Spotify's queue still follows the one before it", async () => {
			usePlayer.setState({ state: snapshot(1_000, { item: upcoming[0] }) });
			vi.mocked(api.getQueue).mockResolvedValueOnce({ upcoming, currentUri: track.uri, full: false });
			await usePlayer.getState().playFromQueue(upcoming[2], 1);
			expect(api.next).toHaveBeenCalledTimes(2);
		});

		it("counts from the song Spotify names once the one on show has ended, on a list of two that repeats", async () => {
			usePlayer.setState({ state: snapshot(track.durationMs) });
			shownFor(10_000);
			vi.mocked(api.getQueue).mockResolvedValueOnce({ upcoming: [track, song(1), track], currentUri: song(1).uri, full: false });
			await usePlayer.getState().playFromQueue(song(1), 0);
			expect(api.next).not.toHaveBeenCalled();
			expect(playing()).toBe(song(1).uri);
		});

		it("looks at the player first just after Next: the song on show is the one skipped from", async () => {
			usePlayer.setState({ loaded: true });
			await usePlayer.getState().next();
			vi.mocked(api.getPlaybackState).mockResolvedValueOnce(snapshot(500, { item: upcoming[0] }));
			vi.mocked(api.getQueue).mockResolvedValueOnce({ upcoming, currentUri: track.uri, full: false });
			// The third row of the list from before the skip.
			await usePlayer.getState().playFromQueue(upcoming[2], 2);
			expect(api.next).toHaveBeenCalledTimes(1 + 2);
		});

		it("counts to the song's place now when Spotify's queue moved on while the press waited for a look at the player", async () => {
			// Back from the tray, a song later.
			usePlayer.setState({ loaded: true });
			shownFor(30_000);
			const look = later<PlaybackState>();
			vi.mocked(api.getPlaybackState).mockReturnValueOnce(look.promise);
			const jump = usePlayer.getState().playFromQueue(upcoming[2], 2);
			queryClient.setQueryData(queueKey(), { upcoming: upcoming.slice(1), currentUri: upcoming[0].uri, full: false });
			look.resolve(snapshot(500, { item: upcoming[0] }));
			await jump;
			expect(api.next).toHaveBeenCalledTimes(2);
		});

		it("counts from the song Next goes to while that press is still on its way", async () => {
			vi.mocked(api.getPlaybackState).mockResolvedValue(snapshot(31_000));
			await usePlayer.getState().refresh();
			shownFor(0);
			const [skip] = heldSkips(1);
			vi.mocked(api.getQueue).mockImplementation(async () => (skipped ? { upcoming: upcoming.slice(1), currentUri: upcoming[0].uri, full: false } : { upcoming, currentUri: track.uri, full: false }));
			let skipped = false;
			const next = usePlayer.getState().next();
			const jump = usePlayer.getState().playFromQueue(upcoming[2], 2);
			await new Promise((resolve) => setTimeout(resolve, 50));
			skipped = true;
			skip.resolve();
			await Promise.all([next, jump]);
			expect(api.next).toHaveBeenCalledTimes(1 + 2);
		});

		it("counts from the song Previous went back to while the one it left is still on show", async () => {
			vi.mocked(api.getPlaybackState).mockResolvedValue(snapshot(1_000));
			await usePlayer.getState().refresh();
			shownFor(0);
			vi.mocked(api.previous).mockResolvedValue(undefined);
			vi.mocked(api.getQueue).mockResolvedValue({ upcoming: [track, ...upcoming], currentUri: "spotify:track:before", full: false });
			// What plays now isn't known in time.
			vi.mocked(api.getPlaybackState).mockReturnValue(new Promise(() => {}));
			await usePlayer.getState().previous();
			await usePlayer.getState().playFromQueue(upcoming[1], 1);
			expect(api.next).toHaveBeenCalledTimes(3);
		});

		it("skips to another copy of the song that plays already", async () => {
			shownFor(10_000);
			vi.mocked(api.getQueue).mockResolvedValueOnce({ upcoming: [song(1), track], currentUri: track.uri, full: false });
			await usePlayer.getState().playFromQueue(track, 1);
			expect(api.next).toHaveBeenCalledTimes(2);
		});

		it("says so when the song has left the queue, and plays nothing else", async () => {
			// From a menu that was open as it left.
			await usePlayer.getState().playFromQueue(upcoming[2], -1);
			expect(toasts()).toEqual(["“Queued 3” isn't in the queue any more"]);
			useToasts.setState({ toasts: [] });
			shownFor(10_000);
			vi.mocked(api.getQueue).mockResolvedValueOnce({ upcoming: [song(7), song(8)], currentUri: track.uri, full: false });
			vi.mocked(api.getPlaybackState).mockResolvedValue(snapshot(31_000));
			await usePlayer.getState().playFromQueue(upcoming[2], 2);
			expect(api.next).not.toHaveBeenCalled();
			expect(playing()).toBe(track.uri);
			expect(toasts()).toEqual(["“Queued 3” isn't in the queue any more"]);
		});

		it("goes by the list on show when Spotify doesn't answer for the queue", async () => {
			vi.useFakeTimers();
			shownFor(10_000);
			vi.mocked(api.getQueue).mockReturnValueOnce(new Promise(() => {}));
			const jump = usePlayer.getState().playFromQueue(upcoming[1], 1);
			await vi.advanceTimersByTimeAsync(2_000);
			await jump;
			expect(api.next).toHaveBeenCalledTimes(2);
		});
	});

	it("plays the song chosen while the music is paused, after the skips to it", async () => {
		usePlayer.setState({ state: snapshot(30_000, { isPlaying: false }) });
		// Spotify may have started it with the skip, and then refuses to play what plays.
		vi.mocked(api.play).mockRejectedValueOnce(refused());
		await usePlayer.getState().playFromQueue(upcoming[1], 1);
		expect(api.play).toHaveBeenCalledTimes(1);
		expect(vi.mocked(api.play).mock.invocationCallOrder[0]).toBeGreaterThan(vi.mocked(api.next).mock.invocationCallOrder[1]);
		expect(usePlayer.getState().state?.isPlaying).toBe(true);
		expect(toasts()).toEqual([]);
	});

	it("doesn't go back to the song it left when Spotify is a moment behind, only to one played again", async () => {
		await usePlayer.getState().playFromQueue(upcoming[1], 1);
		vi.mocked(api.getPlaybackState).mockResolvedValue(snapshot(31_000));
		await usePlayer.getState().refresh();
		expect(playing()).toBe(upcoming[1].uri);
		vi.spyOn(performance, "now").mockReturnValue(performance.now() + 5_000);
		await usePlayer.getState().refresh();
		expect(playing()).toBe(track.uri);
	});

	it("shows the song it left again when Previous goes back to it", async () => {
		await usePlayer.getState().playFromQueue(upcoming[0], 0);
		await usePlayer.getState().previous();
		vi.mocked(api.getPlaybackState).mockResolvedValueOnce(snapshot(0));
		await usePlayer.getState().refresh();
		expect(playing()).toBe(track.uri);
	});

	it("keeps the list it shows when repeat is pressed on the way", async () => {
		const skips = heldSkips(1);
		const jump = usePlayer.getState().playFromQueue(upcoming[0], 0);
		const looks = vi.spyOn(queryClient, "invalidateQueries");
		await vi.waitFor(() => expect(api.next).toHaveBeenCalled());
		await usePlayer.getState().cycleRepeat();
		expect(looks).not.toHaveBeenCalled();
		skips[0].resolve();
		await jump;
		expect(looks).toHaveBeenCalled();
	});

	it("adds an album's songs one at a time, in order, and says so once", async () => {
		await usePlayer.getState().addToQueue([song(5), { ...song(6), isLocal: true }, song(7)], "The Album");
		expect(vi.mocked(api.addToQueue).mock.calls).toEqual([[song(5).uri], [song(7).uri]]);
		expect(toasts()).toEqual(["Added “The Album” to the queue"]);
	});

	it("a tap right after a song was added waits for Spotify's queue to have it, and lands on the song tapped", async () => {
		vi.useFakeTimers();
		queryClient.setQueryData(queueKey(), { upcoming, currentUri: track.uri, full: false });
		vi.mocked(api.getQueue).mockResolvedValue({ upcoming: [song(9), ...upcoming], currentUri: track.uri, full: false });
		vi.mocked(api.getQueue).mockResolvedValueOnce({ upcoming, currentUri: track.uri, full: false });
		await usePlayer.getState().addToQueue(song(9));
		const jump = usePlayer.getState().playFromQueue(upcoming[1], 1);
		await vi.advanceTimersByTimeAsync(3_000);
		await jump;
		expect(api.next).toHaveBeenCalledTimes(3);
	});

	it("doesn't wait for a song added before when it has played, or can't be told apart in Spotify's 20", async () => {
		vi.useFakeTimers();
		const tapSecond = async (list: Track[]) => {
			vi.mocked(api.next).mockClear();
			usePlayer.setState({ state: snapshot(30_000) });
			queryClient.setQueryData(queueKey(), { upcoming: list, currentUri: track.uri, full: list.length === 20 }, { updatedAt: Date.now() - 10_000 });
			vi.mocked(api.getQueue).mockResolvedValue({ upcoming: list, currentUri: track.uri, full: list.length === 20 });
			void usePlayer.getState().playFromQueue(list[1], 1);
			await vi.advanceTimersByTimeAsync(100);
			expect(api.next).toHaveBeenCalledTimes(2);
		};
		await usePlayer.getState().addToQueue(song(9));
		queryClient.setQueryData(queueKey(), { upcoming: [song(9), ...upcoming], currentUri: track.uri, full: false });
		await usePlayer.getState().playFromQueue(song(9), 0);
		await tapSecond(upcoming);
		// Last of the 20 on show, and pushed out by the copy just added.
		const full = Array.from({ length: 20 }, (_, i) => song(i + 1));
		queryClient.setQueryData(queueKey(), { upcoming: full, currentUri: track.uri, full: true });
		await usePlayer.getState().addToQueue(song(20));
		await tapSecond([song(20), ...full.slice(0, 19)]);
		// The last song of a long album is past them.
		await usePlayer.getState().addToQueue(Array.from({ length: 25 }, (_, i) => song(i + 1)), "The Album");
		await tapSecond(full);
	});

	it("looks for a song added until Spotify's queue has it, once for each look however many were added", async () => {
		vi.useFakeTimers();
		const looks = vi.spyOn(queryClient, "invalidateQueries");
		for (const n of [5, 6, 7]) await usePlayer.getState().addToQueue(song(n));
		await vi.advanceTimersByTimeAsync(10_000);
		// Only the last goes on asking.
		expect(looks).toHaveBeenCalledTimes(3 + 3);
	});

	it("keeps which songs were queued here until they play", async () => {
		const p = usePlayer.getState();
		await p.addToQueue([song(5), song(6), song(7)], "The Album");
		expect(queuedHere()).toHaveLength(3);
		vi.mocked(api.getPlaybackState).mockResolvedValueOnce(snapshot(0, { item: song(6) }));
		await p.refresh();
		expect(queuedHere()).toEqual([song(7).uri]);
	});

	it("goes on showing what plays while an album is being added", async () => {
		const first = later();
		vi.mocked(api.addToQueue).mockReturnValueOnce(first.promise as never);
		const adding = usePlayer.getState().addToQueue([song(5), song(6)], "The Album");
		await vi.waitFor(() => expect(api.addToQueue).toHaveBeenCalled());
		vi.mocked(api.getPlaybackState).mockResolvedValueOnce(snapshot(0, { item: song(3) }));
		await usePlayer.getState().refresh();
		expect(playing()).toBe(song(3).uri);
		first.resolve();
		await adding;
	});

	it("says that an album is on its way at once, and so when another is added meanwhile", async () => {
		const first = later();
		vi.mocked(api.addToQueue).mockReturnValueOnce(first.promise as never);
		const added = usePlayer.getState().addToQueue([song(5), song(6)], "The Album");
		expect(toasts()).toEqual(["Adding “The Album” to the queue"]);
		await usePlayer.getState().addToQueue([song(7), song(8)], "Another");
		expect(toasts()).toEqual(["Adding “The Album” to the queue", "Still adding songs to the queue"]);
		first.resolve();
		await added;
		expect(api.addToQueue).toHaveBeenCalledTimes(2);
		expect(toasts()).toEqual(["Still adding songs to the queue", "Added “The Album” to the queue"]);
	});

	it("says how much of an album it added when Spotify refuses partway", async () => {
		vi.mocked(api.addToQueue).mockResolvedValueOnce(undefined).mockRejectedValueOnce(new SpotifyError("Service unavailable", 503, "server"));
		await usePlayer.getState().addToQueue([song(5), song(6), song(7)], "The Album");
		expect(api.addToQueue).toHaveBeenCalledTimes(2);
		// One message with the reason, in place of the one that said it was under way.
		expect(useToasts.getState().toasts).toMatchObject([{ title: "Added 1 of 3 songs from “The Album” to the queue", description: expect.stringContaining("Spotify had a problem.") }]);
	});

	it("adds the first 50 songs of a very long album, and says so", async () => {
		await usePlayer.getState().addToQueue(Array.from({ length: 60 }, (_, i) => song(i)), "The Box Set");
		expect(api.addToQueue).toHaveBeenCalledTimes(50);
		expect(toasts()).toEqual(["Added the first 50 songs from “The Box Set” to the queue"]);
	});

	it("adds no more of an album, and says nothing, once the session has changed", async () => {
		vi.useFakeTimers();
		const first = later();
		vi.mocked(api.addToQueue).mockReturnValueOnce(first.promise as never);
		const adding = usePlayer.getState().addToQueue([song(5), song(6)], "The Album");
		useToasts.setState({ toasts: [] });
		useAuth.setState({ session: useAuth.getState().session + 1 });
		await vi.advanceTimersByTimeAsync(2_000);
		first.resolve();
		await adding;
		expect(api.addToQueue).toHaveBeenCalledTimes(1);
		expect(toasts()).toEqual([]);
	});

	it("a Pause pressed while an album is added goes out between two of its songs", async () => {
		const first = later();
		vi.mocked(api.addToQueue).mockReturnValueOnce(first.promise as never);
		const added = usePlayer.getState().addToQueue([song(5), song(6), song(7)], "The Album");
		const paused = usePlayer.getState().togglePlay();
		first.resolve();
		await Promise.all([added, paused]);
		expect(vi.mocked(api.pause).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(api.addToQueue).mock.invocationCallOrder[2]);
	});

	it("looks at the queue again when a song starts over: it was queued twice, and one of them has gone", async () => {
		const looks = vi.spyOn(queryClient, "invalidateQueries");
		usePlayer.setState({ state: snapshot(195_000) });
		vi.mocked(api.getPlaybackState).mockResolvedValueOnce(snapshot(200_000));
		await usePlayer.getState().refresh();
		expect(looks).not.toHaveBeenCalled();
		vi.mocked(api.getPlaybackState).mockResolvedValueOnce(snapshot(1_000));
		await usePlayer.getState().refresh();
		expect(looks).toHaveBeenCalledTimes(1);
	});

	it("looks at the queue once more when Spotify has had time to change it: after shuffle, repeat or a list played", async () => {
		vi.useFakeTimers();
		usePlayer.setState({ state: snapshot(30_000) });
		vi.mocked(api.getPlaybackState).mockImplementation(async () => ({ ...usePlayer.getState().state!, fetchedAt: Date.now() }));
		const looks = vi.spyOn(queryClient, "invalidateQueries");
		const p = usePlayer.getState();
		for (const press of [p.toggleShuffle, p.cycleRepeat, () => p.playContext("spotify:playlist:p"), () => p.playTracks([{ ...song(5), artists: [] }]), () => p.playUris([song(5).uri])]) {
			await press();
			await vi.advanceTimersByTimeAsync(1_000);
			looks.mockClear();
			// Another press meanwhile doesn't make it forget.
			await p.seek(20_000);
			await vi.advanceTimersByTimeAsync(5_000);
			expect(looks).toHaveBeenCalledTimes(1);
		}
		looks.mockClear();
		await p.seek(20_000);
		await vi.advanceTimersByTimeAsync(5_000);
		expect(looks).not.toHaveBeenCalled();
	});

	it("looks at the queue again when Next lands on the same song: another copy of it", async () => {
		usePlayer.setState({ state: snapshot(4_000) });
		queryClient.setQueryData(queueKey(), { upcoming: [track, ...upcoming], currentUri: track.uri, full: false });
		await usePlayer.getState().next();
		const looks = vi.spyOn(queryClient, "invalidateQueries");
		vi.mocked(api.getPlaybackState).mockImplementation(async () => snapshot(500));
		await usePlayer.getState().refresh();
		await usePlayer.getState().refresh();
		expect(looks).toHaveBeenCalledTimes(1);
	});

	it("sends nothing when Spotify doesn't allow skipping, or for a song past what Up next shows", async () => {
		await usePlayer.getState().playFromQueue(upcoming[0], 20);
		usePlayer.setState({ state: snapshot(30_000, { disallows: { next: true } }) });
		await usePlayer.getState().playFromQueue(upcoming[0], 0);
		expect(api.next).not.toHaveBeenCalled();
		expect(toasts()).toEqual(["Spotify doesn't allow skipping right now"]);
		expect(queued()).toHaveLength(4);
	});

	it("blames an ad for a refused skip, but not on a device no app can control", async () => {
		const reasons = () => useToasts.getState().toasts.map((t) => t.description);
		usePlayer.setState({ state: snapshot(30_000, { disallows: { next: true } }) });
		await usePlayer.getState().playFromQueue(upcoming[0], 0);
		expect(reasons()).toEqual(["It may be playing an ad."]);
		useToasts.setState({ toasts: [] });
		usePlayer.setState({ state: snapshot(30_000, { device: { ...PC, isActive: true, isRestricted: true } }) });
		await usePlayer.getState().playFromQueue(upcoming[0], 0);
		expect(reasons()).toEqual([undefined]);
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

	it.each([
		["can't be reached", offline()],
		["fails", new SpotifyError("Service unavailable", 503, "server")],
		["refuses to say", new SpotifyError("User not registered", 403, "forbidden")],
	])("looks less and less often while Spotify %s", async (_, failure) => {
		vi.useFakeTimers();
		vi.mocked(api.getPlaybackState).mockRejectedValue(failure);
		for (let s = 0; s < 65; s += 5) {
			await usePlayer.getState().poll();
			await vi.advanceTimersByTimeAsync(5_000);
		}
		expect(api.getPlaybackState).toHaveBeenCalledTimes(4);
	});

	it("has what else failed loaded again by the first look answered after one that failed", async () => {
		vi.mocked(api.getPlaybackState).mockRejectedValueOnce(offline()).mockResolvedValue(snapshot(1_000));
		await usePlayer.getState().refresh();
		expect(answeredAgain).not.toHaveBeenCalled();
		await usePlayer.getState().refresh();
		await usePlayer.getState().refresh();
		expect(answeredAgain).toHaveBeenCalledOnce();
	});

	it("goes on showing what plays when the computer's clock is set back after a press", async () => {
		vi.useFakeTimers();
		vi.mocked(api.getDevices).mockResolvedValue([{ ...PC, isActive: true }]);
		vi.mocked(api.getPlaybackState).mockImplementation(async () => snapshot(60_000));
		await usePlayer.getState().refresh();
		await usePlayer.getState().seek(60_000);
		await vi.advanceTimersByTimeAsync(5_000);
		vi.setSystemTime(Date.now() - 7_200_000);
		vi.mocked(api.getPlaybackState).mockImplementation(async () => snapshot(90_000, { isPlaying: false }));
		await usePlayer.getState().refresh();
		expect(usePlayer.getState().state).toMatchObject({ progressMs: 90_000, isPlaying: false });
	});

	it("looks before Play or Pause once the computer has slept, though the page's own clock stood still", async () => {
		vi.useFakeTimers();
		vi.mocked(api.getDevices).mockResolvedValue([{ ...PC, isActive: true }]);
		vi.mocked(api.getPlaybackState).mockImplementation(async () => snapshot(60_000));
		await usePlayer.getState().refresh();
		vi.setSystemTime(Date.now() + 8 * 3_600_000);
		vi.mocked(api.getPlaybackState).mockImplementation(async () => snapshot(60_000, { isPlaying: false }));
		await usePlayer.getState().togglePlay();
		expect(api.pause).not.toHaveBeenCalled();
		expect(api.play).toHaveBeenCalled();
	});

	it.each([
		["over the limit", 429, "rate_limited"],
		["down", 503, "server"],
	] as const)("doesn't blame the connection once Spotify answers that it's %s", async (_, status, code) => {
		vi.mocked(api.getPlaybackState).mockRejectedValueOnce(offline());
		await usePlayer.getState().refresh();
		expect(usePlayer.getState().issue).toBe("offline");
		vi.mocked(api.getPlaybackState).mockRejectedValueOnce(new SpotifyError("Refused", status, code));
		await usePlayer.getState().refresh();
		expect(usePlayer.getState()).toMatchObject({ issue: null, error: { code } });
	});

	it("says nothing of a look that failed after a later one was answered", async () => {
		const first = later<PlaybackState | null>();
		vi.mocked(api.getPlaybackState).mockReturnValueOnce(first.promise).mockResolvedValueOnce(snapshot(1_000));
		const look = usePlayer.getState().refresh();
		await usePlayer.getState().refresh();
		first.reject(offline());
		await look;
		expect(usePlayer.getState()).toMatchObject({ issue: null, error: null });
	});

	it("keeps the song, device and context it already had, so views of them don't render again", async () => {
		const poll = () => snapshot(30_000, { device: { ...PC, isActive: true }, context: { type: "playlist", uri: "spotify:playlist:p" } });
		vi.mocked(api.getPlaybackState).mockResolvedValueOnce(poll()).mockResolvedValueOnce(poll()).mockResolvedValueOnce(snapshot(1_000, { item: { ...track, uri: "spotify:track:next" } }));
		await usePlayer.getState().refresh();
		const first = usePlayer.getState().state!;
		await usePlayer.getState().refresh();
		const second = usePlayer.getState().state!;
		expect(second).not.toBe(first);
		expect([second.item, second.device, second.context]).toEqual([first.item, first.device, first.context]);
		expect(second.item).toBe(first.item);
		expect(second.device).toBe(first.device);
		expect(second.context).toBe(first.context);
		await usePlayer.getState().refresh();
		expect(usePlayer.getState().state!.item?.uri).toBe("spotify:track:next");
	});

	it("doesn't step the time on show back for a poll a moment behind it, only for a real move", async () => {
		vi.useFakeTimers();
		vi.mocked(api.getPlaybackState).mockResolvedValueOnce(snapshot(64_900));
		await usePlayer.getState().refresh();
		await vi.advanceTimersByTimeAsync(5_000);
		// Behind the 1:09.9 on show.
		vi.mocked(api.getPlaybackState).mockResolvedValueOnce(snapshot(69_600));
		await usePlayer.getState().refresh();
		const state = () => usePlayer.getState().state;
		expect(shownProgress(state())).toBe(69_900);
		expect(liveProgress(state())).toBe(69_600);
		expect(shownProgress(state(), Date.now() + 500)).toBe(70_100);
		// Moved back on another device.
		vi.mocked(api.getPlaybackState).mockResolvedValueOnce(snapshot(20_000));
		await usePlayer.getState().refresh();
		expect(shownProgress(state())).toBe(20_000);
	});

	it("keeps the time on show where it was through a press of shuffle, repeat or volume", async () => {
		vi.useFakeTimers();
		vi.mocked(api.getPlaybackState).mockResolvedValueOnce(snapshot(64_900, { device: PC }));
		await usePlayer.getState().refresh();
		await vi.advanceTimersByTimeAsync(5_000);
		vi.mocked(api.getPlaybackState).mockResolvedValueOnce(snapshot(69_600, { device: PC }));
		await usePlayer.getState().refresh();
		const shown = () => shownProgress(usePlayer.getState().state);
		expect(shown()).toBe(69_900);
		await usePlayer.getState().toggleShuffle();
		expect(shown()).toBe(69_900);
		await usePlayer.getState().cycleRepeat();
		expect(shown()).toBe(69_900);
		// Refused.
		vi.mocked(api.getPlaybackState).mockReturnValue(new Promise(() => {}));
		vi.mocked(api.setVolume).mockRejectedValueOnce(offline());
		await usePlayer.getState().setVolume(20);
		expect(shown()).toBe(69_900);
	});

	it("doesn't show a device playback has just been moved from", async () => {
		vi.useFakeTimers();
		usePlayer.setState({ state: snapshot(30_000, { device: { ...PC, isActive: true } }) });
		const old = later<PlaybackState | null>();
		vi.mocked(api.getPlaybackState).mockReturnValueOnce(old.promise);
		const poll = usePlayer.getState().refresh();
		await vi.advanceTimersByTimeAsync(100);
		await usePlayer.getState().transfer("speaker", false, "Speaker");
		old.resolve(snapshot(31_000, { device: { ...PC, isActive: true } }));
		await poll;
		expect(usePlayer.getState().state?.progressMs).toBe(30_000);
	});
});

describe("a press shown before Spotify answers", () => {
	const song = (n: number) => ({ ...track, id: `s${n}`, uri: `spotify:track:s${n}`, name: `Song ${n}` }) as Track;
	const upcoming = [song(1), song(2), song(3), song(4)];
	const playlist = { type: "playlist", uri: "spotify:playlist:p" };
	const store = () => usePlayer.getState();
	const playing = () => store().state?.item?.name;
	const heard = () => useAnnouncer.getState().message;
	const live = () => liveProgress(store().state);
	const queueOnHand = (over: object = {}) => queryClient.setQueryData(queueKey(), { upcoming, currentUri: track.uri, full: false, ...over });
	// What the tests above announce last comes 50 ms later.
	beforeAll(() => new Promise((resolve) => setTimeout(resolve, 100)));

	const look = (item: Track, progressMs = 500) => {
		vi.mocked(api.getPlaybackState).mockResolvedValue(snapshot(progressMs, { item, context: playlist }));
		return store().refresh();
	};

	beforeEach(() => {
		vi.useFakeTimers();
		for (const command of [api.next, api.previous, api.play, api.addToQueue, api.transferPlayback]) vi.mocked(command).mockReset().mockResolvedValue(undefined);
		vi.mocked(api.getPlaybackState).mockReset().mockResolvedValue(null);
		useAnnouncer.setState({ message: "" });
		usePlayer.setState({ state: snapshot(30_000, { context: playlist }) });
	});
	afterEach(() => queryClient.clear());

	it("shows the song chosen, held at 0:00 until Spotify takes it, and then says that it plays", async () => {
		const answer = later();
		vi.mocked(api.play).mockReturnValueOnce(answer.promise);
		const press = store().playTracks(upcoming, song(2));
		expect(store().state).toMatchObject({ item: song(2), isPlaying: true, context: null });
		await vi.advanceTimersByTimeAsync(2_000);
		expect(live()).toBe(0);
		expect(heard()).toBe("");
		answer.resolve();
		await press;
		await vi.advanceTimersByTimeAsync(400);
		expect(live()).toBe(400);
		expect(heard()).toBe("Playing Song 2 by Band");
	});

	it.each([
		["a refusal", refused, "Not available on this device"],
		["a server error", () => new SpotifyError("Service unavailable", 503, "server"), "Spotify had a problem"],
		["a lost connection", offline, null],
		["a rate limit", () => new SpotifyError("Too many requests", 429, "rate_limited", 90_000), "Spotify asked us to slow down"],
		["no Premium", () => new SpotifyError("Premium required", 403, "premium_required"), null],
	])("goes back to the song that still plays after %s", async (_, error, title) => {
		queueOnHand();
		vi.mocked(api.play).mockRejectedValue(error());
		vi.mocked(api.next).mockRejectedValue(error());
		// Up to the minute for the refusal, which is checked against it; no answer for the rest.
		vi.mocked(api.getPlaybackState).mockImplementation(error === refused ? async () => snapshot(30_000 + Date.now() - start, { context: playlist }) : () => new Promise(() => {}));
		const start = Date.now();
		const before = store().state;
		for (const press of [() => store().next(), () => store().playTracks(upcoming, song(2))]) {
			useToasts.setState({ toasts: [] });
			const done = press();
			expect(playing()).not.toBe("Abc");
			await done;
			expect(store().state).toMatchObject({ item: before?.item, context: playlist, isPlaying: true });
			await vi.advanceTimersByTimeAsync(1_000);
			expect(live()).toBe(30_000 + Date.now() - start);
			expect(store().starting).toBeNull();
			expect(toasts()).toEqual(title ? [title] : []);
			if (!title) expect(store().issue).not.toBeNull();
		}
		expect(heard()).toBe("");
	});

	it("shows nothing again when the first song of all is refused", async () => {
		usePlayer.setState({ state: null });
		vi.mocked(api.play).mockRejectedValue(new SpotifyError("Service unavailable", 503, "server"));
		vi.mocked(api.getPlaybackState).mockReturnValue(new Promise(() => {}));
		const press = store().playTracks(upcoming);
		expect(playing()).toBe("Song 1");
		await press;
		expect(store().state).toBeNull();
	});

	it("of two songs chosen quickly keeps the second, whatever becomes of the first", async () => {
		const answers = [later(), later()];
		vi.mocked(api.play).mockReturnValueOnce(answers[0].promise).mockReturnValueOnce(answers[1].promise);
		vi.mocked(api.getPlaybackState).mockReturnValue(new Promise(() => {}));
		const presses = [store().playTracks(upcoming, song(1)), store().playTracks(upcoming, song(3))];
		expect(playing()).toBe("Song 3");
		answers[0].reject(new SpotifyError("Service unavailable", 503, "server"));
		await presses[0];
		expect(playing()).toBe("Song 3");
		answers[1].resolve();
		await presses[1];
		await vi.advanceTimersByTimeAsync(100);
		expect(playing()).toBe("Song 3");
		expect(heard()).toBe("Playing Song 3 by Band");
	});

	it("goes back to the song Spotify took when only the press after it is refused", async () => {
		const answers = [later(), later()];
		vi.mocked(api.play).mockReturnValueOnce(answers[0].promise).mockReturnValueOnce(answers[1].promise);
		vi.mocked(api.getPlaybackState).mockReturnValue(new Promise(() => {}));
		const presses = [store().playTracks(upcoming, song(1)), store().playTracks(upcoming, song(3))];
		answers[0].resolve();
		await presses[0];
		answers[1].reject(new SpotifyError("Service unavailable", 503, "server"));
		await presses[1];
		expect(playing()).toBe("Song 1");
	});

	it("moves on a song with each Next while Up next is in step, and Spotify ends up where it says", async () => {
		queueOnHand();
		const answers = [later(), later(), later()];
		for (const a of answers) vi.mocked(api.next).mockReturnValueOnce(a.promise);
		const presses = [1, 2, 3].map((n) => {
			const press = store().next();
			expect(playing()).toBe(`Song ${n}`);
			return press;
		});
		expect(api.next).toHaveBeenCalledTimes(3);
		answers.forEach((a) => a.resolve());
		await Promise.all(presses);
		// Spotify can still name a song passed over.
		for (const passed of [track, song(1), song(2)]) {
			await look(passed, 60_000);
			expect(playing()).toBe("Song 3");
		}
		await look(song(3));
		expect(playing()).toBe("Song 3");
		expect(store().starting).toBeNull();
		await vi.advanceTimersByTimeAsync(100);
		expect(heard()).toBe("Playing Song 3 by Band");
	});

	it("shows and says what Spotify plays when Next went somewhere else than Up next said", async () => {
		queueOnHand();
		await store().next();
		expect(playing()).toBe("Song 1");
		await look(song(9));
		expect(playing()).toBe("Song 9");
		await vi.advanceTimersByTimeAsync(100);
		expect(heard()).toBe("Playing Song 9 by Band");
	});

	it("shows the song it left again if that's what Spotify still plays seconds later", async () => {
		queueOnHand();
		await store().next();
		await look(track, 31_000);
		expect(playing()).toBe("Song 1");
		await vi.advanceTimersByTimeAsync(3_100);
		await look(track, 34_000);
		expect(playing()).toBe("Abc");
	});

	it("leaves it to Spotify to say whether Next started music that was paused", async () => {
		queueOnHand();
		usePlayer.setState({ state: snapshot(30_000, { isPlaying: false, context: playlist }) });
		await store().next();
		expect(store().state).toMatchObject({ item: song(1), isPlaying: false });
		await vi.advanceTimersByTimeAsync(100);
		expect(heard()).toBe("");
		await look(song(1));
		await vi.advanceTimersByTimeAsync(100);
		expect(store().state?.isPlaying).toBe(true);
		expect(heard()).toBe("Playing Song 1 by Band");
	});

	it.each([
		["Up next hasn't been asked for", () => queryClient.clear()],
		["it follows another song", () => queueOnHand({ currentUri: song(9).uri })],
		["it is over a minute old", () => void vi.setSystemTime(Date.now() + 61_000)],
		["the song repeats", () => usePlayer.setState({ state: snapshot(30_000, { repeat: "track", context: playlist }) })],
		["shuffle has been pressed since", () => store().toggleShuffle()],
		["a list has been played since", () => store().playContext("spotify:album:a")],
		["a song has been queued since", () => store().addToQueue(song(8))],
		["the song on show is over", () => usePlayer.setState({ state: snapshot(200_000, { context: playlist }) })],
	])("doesn't guess where Next goes when %s, and says it is working until a look names the song", async (_, change) => {
		queueOnHand();
		await vi.advanceTimersByTimeAsync(10);
		await change();
		await store().next();
		expect(playing()).toBe("Abc");
		expect(store().starting).toMatchObject({ by: "next" });
		expect(store().starting?.song).toBeUndefined();
		await look(song(5));
		expect(playing()).toBe("Song 5");
		expect(store().starting).toBeNull();
		await vi.advanceTimersByTimeAsync(100);
		expect(heard()).toBe("Playing Song 5 by Band");
	});

	it("works until the look after Previous, and on a song that starts over for no longer than that", async () => {
		usePlayer.setState({ state: snapshot(1_000) });
		const press = store().previous();
		expect(store().starting).toMatchObject({ by: "previous" });
		await press;
		// Spotify hasn't got there yet.
		await look(track, 1_500);
		expect(store().starting).not.toBeNull();
		await vi.advanceTimersByTimeAsync(1_100);
		await look(track, 1_100);
		expect(store().starting).toBeNull();
		// Said once: the song is the one on show.
		await vi.advanceTimersByTimeAsync(100);
		expect(heard()).toBe("Playing Abc by Band");
	});

	it("doesn't guess where Next goes from the song a Previous, unseen yet, has left", async () => {
		queueOnHand();
		usePlayer.setState({ state: snapshot(1_000, { context: playlist }) });
		await store().previous();
		await store().next();
		expect(playing()).toBe("Abc");
		expect(store().starting).toMatchObject({ by: "next" });
		// Back a song and on again: the one that was playing.
		await look(track, 1_200);
		await vi.advanceTimersByTimeAsync(1_100);
		await look(track, 1_100);
		expect(playing()).toBe("Abc");
		expect(store().starting).toBeNull();

		// Known again, Next shows its song at once.
		await store().next();
		expect(playing()).toBe("Song 1");
		await store().previous();
		await store().next();
		await look(song(1));
		expect(playing()).toBe("Song 1");
	});

	it("shows what plays when the first of two quick Nexts is refused", async () => {
		queueOnHand();
		const answers = [later(), later()];
		for (const a of answers) vi.mocked(api.next).mockReturnValueOnce(a.promise);
		vi.mocked(api.getPlaybackState).mockReturnValue(new Promise(() => {}));
		const presses = [store().next(), store().next()];
		expect(playing()).toBe("Song 2");
		answers[0].reject(new SpotifyError("Service unavailable", 503, "server"));
		await presses[0];
		expect(store().starting).toMatchObject({ by: "next" });
		expect(store().starting?.song).toBeUndefined();
		answers[1].resolve();
		await presses[1];
		await vi.advanceTimersByTimeAsync(100);
		expect(heard()).toBe("");
		await look(song(1));
		expect(playing()).toBe("Song 1");
		expect(store().starting).toBeNull();
		await vi.advanceTimersByTimeAsync(100);
		expect(heard()).toBe("Playing Song 1 by Band");
	});

	it("shows the song Previous went back to though Next was answered last", async () => {
		queueOnHand();
		const skip = later();
		vi.mocked(api.next).mockReturnValueOnce(skip.promise);
		const next = store().next();
		await store().previous();
		skip.resolve();
		await next;
		await look(track, 1_000);
		expect(playing()).toBe("Abc");
		expect(store().starting).toBeNull();
	});

	it("doesn't guess where Next goes from a queue asked for just after shuffle", async () => {
		queueOnHand();
		vi.mocked(api.getPlaybackState).mockResolvedValue(snapshot(31_000, { shuffle: true, context: playlist }));
		await store().toggleShuffle();
		await vi.advanceTimersByTimeAsync(500);
		// Still in the list's own order.
		queueOnHand();
		await store().next();
		expect(playing()).toBe("Abc");
		await vi.advanceTimersByTimeAsync(2_000);
		await look(song(9));
		// The answer from before it settled is no better later on.
		await store().next();
		expect(playing()).toBe("Song 9");
		await look(song(5));
		await vi.advanceTimersByTimeAsync(10);
		queueOnHand({ currentUri: song(5).uri });
		await store().next();
		expect(playing()).toBe("Song 1");
	});

	it("shows where Next goes just after a list has started, once the queue is that list's", async () => {
		await store().playTracks([song(5), ...upcoming]);
		await vi.advanceTimersByTimeAsync(100);
		queueOnHand({ currentUri: song(5).uri });
		await store().next();
		expect(playing()).toBe("Song 1");
		await store().next();
		expect(playing()).toBe("Song 2");
	});

	it("does so once a look has said which song the list started with", async () => {
		await store().playContext(playlist.uri);
		await look(song(5));
		await vi.advanceTimersByTimeAsync(10);
		queueOnHand({ currentUri: song(5).uri });
		await store().next();
		expect(playing()).toBe("Song 1");
	});

	it.each<[string, Track, string]>([
		["is still the one from before", song(1), track.uri],
		["is about the same song, which played before too", track, track.uri],
	])("doesn't guess where Next goes just after a list has started, while the queue %s", async (_, first, currentUri) => {
		await store().playTracks([first, song(7)]);
		await vi.advanceTimersByTimeAsync(100);
		queueOnHand({ currentUri });
		await store().next();
		expect(playing()).toBe(first.name);
		expect(store().starting).toMatchObject({ by: "next" });
	});

	it("Play goes ahead while Next, pressed on paused music, waits for a device", async () => {
		queueOnHand();
		usePlayer.setState({ state: snapshot(30_000, { isPlaying: false, context: playlist }) });
		const devices = later<Device[]>();
		vi.mocked(api.next).mockRejectedValueOnce(new SpotifyError("No active device found", 404, "no_active_device"));
		vi.mocked(api.getDevices).mockReturnValueOnce(devices.promise);
		const next = store().next();
		await vi.advanceTimersByTimeAsync(100);
		await store().togglePlay();
		devices.resolve([PC]);
		await next;
		expect(api.play).toHaveBeenCalledTimes(1);
		expect(api.next).toHaveBeenCalledTimes(2);
	});

	it("goes by Spotify once it has taken back a song that took long to start", async () => {
		usePlayer.setState({ state: snapshot(30_000, { isPlaying: false, context: playlist }) });
		const answer = later();
		vi.mocked(api.play).mockReturnValueOnce(answer.promise);
		const press = store().playTracks(upcoming, song(2));
		await vi.advanceTimersByTimeAsync(4_000);
		vi.mocked(api.getPlaybackState).mockResolvedValue(snapshot(30_000, { isPlaying: false, context: playlist }));
		await store().refresh();
		expect(playing()).toBe("Abc");
		answer.resolve();
		await press;
		await vi.advanceTimersByTimeAsync(10);
		await look(song(2));
		expect(store().state).toMatchObject({ item: song(2), isPlaying: true });
		await vi.advanceTimersByTimeAsync(100);
		expect(heard()).toBe("Playing Song 2 by Band");
	});

	it("keeps the first song of all on show while Spotify still says that nothing plays", async () => {
		usePlayer.setState({ state: null });
		await store().playTracks(upcoming, song(2));
		await store().refresh();
		expect(playing()).toBe("Song 2");
		await vi.advanceTimersByTimeAsync(3_100);
		await store().refresh();
		expect(store().state).toBeNull();
	});

	it("starts the song that plays again from 0:00, not from where Spotify says a moment longer", async () => {
		usePlayer.setState({ state: snapshot(60_000, { context: null }) });
		await store().playTracks([track, song(1)], track);
		await vi.advanceTimersByTimeAsync(400);
		vi.mocked(api.getPlaybackState).mockImplementation(async () => snapshot(60_400));
		await store().refresh();
		expect(live()).toBeLessThan(1_000);

		// Refused, Spotify's time is the right one.
		vi.mocked(api.play).mockRejectedValueOnce(new SpotifyError("Service unavailable", 503, "server"));
		await store().playTracks([track, song(1)], track);
		await store().refresh();
		expect(live()).toBeGreaterThan(60_000);
	});

	it("shows music started on a phone while a playlist waits for a device here", async () => {
		const devices = later<Device[]>();
		vi.mocked(api.play).mockRejectedValueOnce(new SpotifyError("No active device found", 404, "no_active_device"));
		vi.mocked(api.getDevices).mockReturnValueOnce(devices.promise);
		const press = store().playContext("spotify:playlist:q");
		await vi.advanceTimersByTimeAsync(100);
		await look(song(9));
		expect(playing()).toBe("Song 9");
		expect(store().starting).toMatchObject({ by: "list" });
		devices.resolve([]);
		await press;
	});

	it("says which song Play starts: the one on show at once, or with none, the one Spotify then plays", async () => {
		usePlayer.setState({ state: snapshot(30_000, { isPlaying: false }) });
		await store().togglePlay();
		expect(store().starting).toBeNull();
		await vi.advanceTimersByTimeAsync(100);
		expect(heard()).toBe("Playing Abc by Band");

		usePlayer.setState({ state: null });
		const press = store().togglePlay();
		expect(store().starting).toMatchObject({ by: "play" });
		await press;
		await look(song(6));
		expect(store().starting).toBeNull();
		await vi.advanceTimersByTimeAsync(100);
		expect(heard()).toBe("Playing Song 6 by Band");
	});

	it("neither shows a song nor works while Spotify allows no skipping (an ad, some podcasts)", async () => {
		queueOnHand();
		usePlayer.setState({ state: snapshot(30_000, { disallows: { next: true, previous: true, seek: true } }) });
		await store().next();
		await store().previous();
		expect(playing()).toBe("Abc");
		expect(store().starting).toBeNull();
		expect(api.next).not.toHaveBeenCalled();
	});

	it("lets the song after a podcast be controlled, unless it is refused", async () => {
		const disallows = { shuffle: true, next: true } as const;
		usePlayer.setState({ state: snapshot(30_000, { disallows }) });
		vi.mocked(api.getPlaybackState).mockReturnValue(new Promise(() => {}));
		vi.mocked(api.play).mockRejectedValueOnce(new SpotifyError("Service unavailable", 503, "server"));
		const press = store().playTracks(upcoming);
		expect(store().state?.disallows).toBeUndefined();
		await press;
		expect(store().state?.disallows).toEqual(disallows);
	});

	it("starts a playlist at the song chosen, and leaves shuffle as it is", async () => {
		usePlayer.setState({ state: snapshot(30_000, { shuffle: true }) });
		const press = store().playContext("spotify:playlist:q", { offsetUri: song(3).uri, song: song(3) });
		expect(store().state).toMatchObject({ item: song(3), context: { type: "playlist", uri: "spotify:playlist:q" }, shuffle: true });
		await press;
		expect(api.setShuffle).not.toHaveBeenCalled();
	});

	it("says a whole playlist is starting, as its first song isn't known", async () => {
		const press = store().playContext("spotify:playlist:q", { shuffle: true });
		expect(playing()).toBe("Abc");
		expect(store().starting).toMatchObject({ by: "list" });
		await press;
		await look(song(4));
		await vi.advanceTimersByTimeAsync(100);
		expect(heard()).toBe("Playing Song 4 by Band");
		expect(store().starting).toBeNull();
	});

	it("shows a song chosen during a jump through the queue at once, and Spotify plays it after the skip on its way", async () => {
		queueOnHand();
		const skip = later();
		vi.mocked(api.next).mockReturnValueOnce(skip.promise);
		const jump = store().playFromQueue(song(3), 2);
		await vi.advanceTimersByTimeAsync(0);
		const press = store().playTracks([song(7)]);
		expect(playing()).toBe("Song 7");
		skip.resolve();
		await Promise.all([jump, press]);
		expect(playing()).toBe("Song 7");
		expect(api.next).toHaveBeenCalledTimes(1);
		await look(song(7));
		expect(playing()).toBe("Song 7");
	});

	it("Next pressed during a jump goes on from the song the jump reaches", async () => {
		queueOnHand();
		const skip = later();
		vi.mocked(api.next).mockReturnValueOnce(skip.promise);
		const jump = store().playFromQueue(song(1), 0);
		await vi.advanceTimersByTimeAsync(0);
		const press = store().next();
		expect(playing()).toBe("Song 1");
		expect(store().starting).toMatchObject({ by: "next" });
		skip.resolve();
		await Promise.all([jump, press]);
		expect(api.next).toHaveBeenCalledTimes(2);
		await look(song(2));
		expect(playing()).toBe("Song 2");
		expect(store().starting).toBeNull();
	});

	it("keeps the song on show while a device is found for it", async () => {
		usePlayer.setState({ state: null });
		const noDevice = new SpotifyError("No active device found", 404, "no_active_device");
		const devices = later<Device[]>();
		vi.mocked(api.play).mockRejectedValueOnce(noDevice);
		vi.mocked(api.getDevices).mockReturnValueOnce(devices.promise);
		const press = store().playTracks(upcoming);
		await vi.advanceTimersByTimeAsync(10);
		// Nothing plays yet.
		vi.mocked(api.getPlaybackState).mockResolvedValue(null);
		await store().refresh();
		expect(playing()).toBe("Song 1");
		devices.resolve([PC]);
		await press;
		expect(api.transferPlayback).toHaveBeenCalledWith("pc", false);
		expect(playing()).toBe("Song 1");
	});

	it("shows nothing again when there is no device to play on", async () => {
		usePlayer.setState({ state: null });
		vi.mocked(api.play).mockRejectedValue(new SpotifyError("No active device found", 404, "no_active_device"));
		const press = store().playTracks(upcoming);
		expect(playing()).toBe("Song 1");
		await press;
		expect(store()).toMatchObject({ state: null, issue: "no_device", starting: null });
	});

	it("goes by what plays when Spotify leaves the press unanswered, and the press shows that it is working", async () => {
		const answer = later();
		vi.mocked(api.play).mockReturnValueOnce(answer.promise);
		const press = store().playTracks(upcoming, song(2));
		await vi.advanceTimersByTimeAsync(3_100);
		await look(track, 34_000);
		expect(playing()).toBe("Abc");
		expect(store().starting).toMatchObject({ by: "list" });
		expect(store().starting?.song).toBeUndefined();
		answer.resolve();
		await press;
		await look(song(2));
		expect(playing()).toBe("Song 2");
		expect(store().starting).toBeNull();
	});

	it("shows nothing of a press from before a sign-out", async () => {
		const answer = later();
		vi.mocked(api.play).mockReturnValueOnce(answer.promise);
		const press = store().playTracks(upcoming, song(2));
		useAuth.setState({ session: useAuth.getState().session + 1 });
		store().resetAll();
		answer.reject(offline());
		await press;
		expect(store()).toMatchObject({ state: null, starting: null, issue: null });
		expect(toasts()).toEqual([]);
	});

	it("says that a song is in the queue at once, and takes that back with the reason if it isn't", async () => {
		const answer = later();
		vi.mocked(api.addToQueue).mockReturnValueOnce(answer.promise);
		const add = store().addToQueue(song(1));
		expect(toasts()).toEqual(["Added “Song 1” to the queue"]);
		answer.reject(new SpotifyError("Service unavailable", 503, "server"));
		await add;
		expect(useToasts.getState().toasts).toMatchObject([{ title: "“Song 1” wasn't added to the queue", description: expect.stringContaining("Spotify had a problem."), tone: "error" }]);
		await store().addToQueue(song(2));
		expect(toasts()[1]).toBe("Added “Song 2” to the queue");
	});
});
