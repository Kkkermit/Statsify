import { act, fireEvent, render, screen } from "@testing-library/react";
import { Profiler } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { usePlayer } from "../../player/store";
import type { Device, PlaybackState, Track } from "../../spotify/types";
import { DeviceList, ProgressBar, TransportControls, VolumeControl } from "./PlayerControls";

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

const { setVolume, seek } = usePlayer.getState();
afterEach(() => {
	usePlayer.setState({ state: null, setVolume, seek });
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

describe("DeviceList", () => {
	it("names device types in words, not Spotify's codes", () => {
		render(
			<DeviceList
				devices={[
					device({ id: "a", name: "Kitchen", type: "CastAudio" }),
					device({ id: "b", name: "Den", type: "AVR" }),
					device({ id: "c", name: "Box", type: "STB" }),
					device({ id: "e", name: "Odd", type: "Something" }),
				]}
				onPick={() => undefined}
			/>,
		);
		expect(screen.getByRole("button", { name: /Kitchen/ })).toHaveTextContent("Chromecast audio");
		expect(screen.getByRole("button", { name: /Den/ })).toHaveTextContent("AV receiver");
		expect(screen.getByRole("button", { name: /Box/ })).toHaveTextContent("Set-top box");
		expect(screen.getByRole("button", { name: /Odd/ })).toHaveTextContent("Device");
		expect(screen.queryByText("CastAudio")).toBeNull();
	});

	it("says why a device can't be picked", () => {
		const onPick = vi.fn();
		render(<DeviceList devices={[device({ name: "Hotel TV", type: "TV", isRestricted: true })]} onPick={onPick} />);
		const button = screen.getByRole("button", { name: /Hotel TV/ });
		expect(button).toBeDisabled();
		expect(button).toHaveTextContent("TV · can't be controlled from here");
	});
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
		// Down to nothing by dragging: past 40 and 5 on the way.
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
		// The same gesture on the song that is playing is sent.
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
		// aria-disabled rather than disabled, which would throw keyboard focus off them.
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
