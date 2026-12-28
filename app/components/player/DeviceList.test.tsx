import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Device } from "../../spotify/types";
import { DeviceList } from "./DeviceList";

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

describe("DeviceList", () => {
	it("names device types in words, not Spotify's codes", () => {
		render(
			<DeviceList
				devices={[
					device({ id: "a", name: "Kitchen", type: "CastAudio" }),
					device({ id: "b", name: "Den", type: "AVR" }),
					device({ id: "c", name: "Box", type: "STB" }),
					device({ id: "e", name: "Odd", type: "Something" }),
					device({ id: "f", name: "Hostile", type: "constructor" }),
				]}
				onPick={() => undefined}
			/>,
		);
		expect(screen.getByRole("button", { name: /Kitchen/ })).toHaveTextContent("Chromecast audio");
		expect(screen.getByRole("button", { name: /Den/ })).toHaveTextContent("AV receiver");
		expect(screen.getByRole("button", { name: /Box/ })).toHaveTextContent("Set-top box");
		expect(screen.getByRole("button", { name: /Odd/ })).toHaveTextContent("Device");
		expect(screen.getByRole("button", { name: /Hostile/ })).toHaveTextContent(/^HostileDevice$/);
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
