import { act, fireEvent, render, screen } from "@testing-library/react";
import { Profiler } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { usePlayer } from "../../player/store";
import type { Device, PlaybackState, Track } from "../../spotify/types";
import { PlayButton } from "./PlayButton";
import { ProgressBar, TransportControls, VolumeControl } from "./PlayerControls";

const device = (over: Partial<Device>): Device => ({
	id: "d",
	name: "Device",
	type: "Computer",
	isActive: false,
	isRestricted: false,
	volumePercent: 50,
	supportsVolume: true,
	...over,
});

const { setVolume, seek, next } = usePlayer.getState();
afterEach(() => {
	usePlayer.setState({ state: null, starting: null, setVolume, seek, next });
	vi.useRealTimers();
});

const song = (id: string, durationMs = 200_000) =>
	({ id, uri: `spotify:track:${id}`, name: id, durationMs }) as unknown as Track;
const playing = (progressMs: number, over: Partial<PlaybackState> = {}): PlaybackState => ({
	device: device({ isActive: true }),
	isPlaying: true,
	progressMs,
	shuffle: false,
	repeat: "off",
	item: song("a"),
	context: null,
	fetchedAt: Date.now(),
	...over,
});

describe("VolumeControl", () => {
	it("mute is a toggle: it keeps its name and says whether it's on", () => {
		const setVolumeMock = vi.fn(() => Promise.resolve());
		usePlayer.setState({
			setVolume: setVolumeMock,
			state: { device: device({ isActive: true, volumePercent: 40 }) } as unknown as PlaybackState,
		});
		render(<VolumeControl />);
		const mute = screen.getByRole("button", { name: "Mute" });
		expect(mute).toHaveAttribute("aria-pressed", "false");
		fireEvent.click(mute);
		expect(setVolumeMock).toHaveBeenCalledWith(0);
		expect(screen.getByRole("button", { name: "Mute" })).toHaveAttribute("aria-pressed", "true");
		expect(screen.getByRole("slider", { name: "Volume" })).toHaveValue("0");
	});
});

describe("VolumeControl, more than one of them", () => {
	const at = (volumePercent: number) => ({ device: device({ isActive: true, volumePercent }) }) as unknown as PlaybackState;
	const drag = (volume: number) => {
		const slider = screen.getByRole("slider", { name: "Volume" });
		fireEvent.input(slider, { target: { value: String(volume) } });
		return slider;
	};

	it("turning Mute off goes back to the volume before it, in another view too", () => {
		const set = vi.fn(async (v: number) => usePlayer.setState({ state: at(v) }));
		usePlayer.setState({ setVolume: set, state: at(80) });
		const bar = render(<VolumeControl />);
		// Dragged down to nothing, past 40 and 5 on the way.
		drag(40);
		drag(5);
		fireEvent.pointerUp(drag(0));
		expect(set).toHaveBeenLastCalledWith(0);
		bar.unmount();
		render(<VolumeControl />);
		fireEvent.click(screen.getByRole("button", { name: "Mute" }));
		expect(set).toHaveBeenLastCalledWith(80);
	});

	it("keeps the slider under the pointer when the answer to the last drag arrives during the next", async () => {
		const answers: (() => void)[] = [];
		const set = vi.fn(() => new Promise<void>((resolve) => answers.push(resolve)));
		usePlayer.setState({ setVolume: set, state: at(50) });
		render(<VolumeControl />);
		fireEvent.pointerUp(drag(30));
		const slider = drag(90);
		await act(async () => answers[0]());
		expect(slider).toHaveValue("90");
		fireEvent.pointerUp(slider);
		expect(set).toHaveBeenLastCalledWith(90);
	});
});

describe("ProgressBar", () => {
	it("turns the second over on time, rendering once a second while playing", () => {
		vi.useFakeTimers();
		usePlayer.setState({ state: playing(41_600) });
		let renders = 0;
		render(
			<Profiler id="progress" onRender={() => (renders += 1)}>
				<ProgressBar />
			</Profiler>,
		);
		expect(screen.getByText("0:41")).toBeInTheDocument();
		act(() => void vi.advanceTimersByTime(410));
		expect(screen.getByText("0:42")).toBeInTheDocument();
		renders = 0;
		for (let i = 0; i < 10; i++) act(() => void vi.advanceTimersByTime(500));
		expect(screen.getByText("0:47")).toBeInTheDocument();
		expect(renders).toBe(5);
	});

	it("drops a drag let go after its song ended, rather than seeking the next one", () => {
		const seekMock = vi.fn(() => Promise.resolve());
		usePlayer.setState({ seek: seekMock, state: playing(150_000, { isPlaying: false }) });
		render(<ProgressBar />);
		const slider = screen.getByRole("slider", { name: "Seek" });
		fireEvent.change(slider, { target: { value: "190000" } });
		act(() => usePlayer.setState({ state: playing(1_000, { item: song("b") }) }));
		fireEvent.pointerUp(slider);
		expect(seekMock).not.toHaveBeenCalled();
		// The same gesture on the song that is playing.
		fireEvent.change(slider, { target: { value: "60000" } });
		fireEvent.pointerUp(slider);
		expect(seekMock).toHaveBeenCalledWith(60_000);
	});
});

describe("TransportControls", () => {
	it("greys out what Spotify refuses now, keeping Previous while it can start the song again", () => {
		usePlayer.setState({
			state: playing(5_000, {
				disallows: { next: true, shuffle: true, repeatContext: true, repeatTrack: true, previous: true },
			}),
		});
		render(<TransportControls />);
		// aria-disabled: `disabled` would throw keyboard focus off them.
		for (const name of ["Next", "Shuffle", "Repeat"]) expect(screen.getByRole("button", { name })).toHaveAttribute("aria-disabled", "true");
		expect(screen.getByRole("button", { name: "Previous" })).not.toHaveAttribute("aria-disabled");
		expect(screen.getByRole("button", { name: "Pause" })).not.toHaveAttribute("aria-disabled");
	});

	it("greys out everything on a device Spotify lets no app control", () => {
		usePlayer.setState({ state: playing(5_000, { device: device({ isActive: true, isRestricted: true }) }) });
		render(
			<>
				<TransportControls />
				<VolumeControl />
			</>,
		);
		for (const name of ["Shuffle", "Previous", "Pause", "Next", "Repeat"])
			expect(screen.getByRole("button", { name })).toHaveAttribute("aria-disabled", "true");
		expect(screen.getByRole("button", { name: "Mute" })).toBeDisabled();
		expect(screen.getByRole("slider", { name: "Volume" })).toBeDisabled();
	});
});

describe("a control whose song isn't known yet", () => {
	const working = (name: string) => screen.getByRole("button", { name }).getAttribute("aria-busy") === "true";

	it("shows that it is working, with the name, the focus and the presses it had", () => {
		const nextMock = vi.fn(() => Promise.resolve());
		usePlayer.setState({ next: nextMock, state: playing(30_000) });
		render(<TransportControls />);
		const button = screen.getByRole("button", { name: "Next" });
		button.focus();
		fireEvent.click(button);
		act(() => usePlayer.setState({ starting: { by: "next" } }));
		expect(["Previous", "Pause", "Next"].filter(working)).toEqual(["Next"]);
		expect(screen.getByRole("button", { name: "Next" })).toBe(button);
		expect(button).toHaveFocus();
		expect(button).toBeEnabled();
		fireEvent.click(button);
		expect(nextMock).toHaveBeenCalledTimes(2);
		// The song on show is the answer.
		act(() => usePlayer.setState({ starting: { by: "next", song: song("b") } }));
		expect(working("Next")).toBe(false);
		act(() => usePlayer.setState({ starting: { by: "previous" } }));
		expect(["Previous", "Pause", "Next"].filter(working)).toEqual(["Previous"]);
	});

	it("is the only one of several that start music, and lets go once a newer press takes over", () => {
		const start = () => usePlayer.setState({ starting: { by: "list" } });
		render(
			<>
				<PlayButton onPlay={start}>One</PlayButton>
				<PlayButton onPlay={start}>Two</PlayButton>
				<PlayButton onPlay={() => {}}>Nothing to play</PlayButton>
			</>,
		);
		fireEvent.click(screen.getByRole("button", { name: "One" }));
		fireEvent.click(screen.getByRole("button", { name: "Nothing to play" }));
		expect(["One", "Two", "Nothing to play"].filter(working)).toEqual(["One"]);
		fireEvent.click(screen.getByRole("button", { name: "Two" }));
		expect(["One", "Two"].filter(working)).toEqual(["Two"]);
		act(() => usePlayer.setState({ starting: null }));
		expect(["One", "Two"].filter(working)).toEqual([]);
	});
});
