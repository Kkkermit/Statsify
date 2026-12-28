import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as Platform from "../../lib/platform";
import { usePlayer } from "../../player/store";
import { useSettings } from "../../settings/store";
import { useFullscreen } from "../../visuals/fullscreen";
import { useShortcuts } from "./useShortcuts";

/** The browser (the default), or the desktop app on Windows and Linux, or on a Mac. */
const build = vi.hoisted(() => ({ desktop: false, mac: false }));
vi.mock("../../lib/platform", async (importOriginal) => ({
	...(await importOriginal<typeof Platform>()),
	get IS_DESKTOP() {
		return build.desktop;
	},
	get IS_MAC() {
		return build.mac;
	},
}));

function Shell() {
	useShortcuts();
	return (
		<>
			<a href="/top">Top</a>
			<details>
				<summary>Technical details</summary>
				<p>Stack</p>
			</details>
			<div role="switch" aria-checked="false" tabIndex={0}>
				Lyrics
			</div>
			<button type="button">Pin</button>
			<input type="range" aria-label="Seek" />
			<input type="search" aria-label="Search" />
		</>
	);
}

describe("Space", () => {
	const togglePlay = vi.fn(async () => undefined);
	beforeEach(() => {
		usePlayer.setState({ togglePlay });
		render(
			<MemoryRouter>
				<Shell />
			</MemoryRouter>,
		);
	});
	afterEach(() => togglePlay.mockClear());

	it("does nothing from an open menu, which it would act behind", () => {
		const menu = document.body.appendChild(document.createElement("div"));
		menu.setAttribute("role", "menu");
		fireEvent.keyDown(menu.appendChild(document.createElement("button")), { key: "q" });
		fireEvent.keyDown(menu, { key: " " });
		menu.remove();
		expect(togglePlay).not.toHaveBeenCalled();
	});

	it("plays or pauses from anywhere that Space does nothing else", () => {
		fireEvent.keyDown(document.body, { key: " " });
		fireEvent.keyDown(screen.getByRole("link", { name: "Top" }), { key: " " });
		expect(togglePlay).toHaveBeenCalledTimes(2);
	});

	it("plays or pauses from a slider (a click on the seek bar leaves focus there), but not from a text field", () => {
		fireEvent.keyDown(screen.getByRole("slider", { name: "Seek" }), { key: " " });
		expect(togglePlay).toHaveBeenCalledTimes(1);
		fireEvent.keyDown(screen.getByRole("searchbox", { name: "Search" }), { key: " " });
		expect(togglePlay).toHaveBeenCalledTimes(1);
	});

	it("is left to the control in focus when Space presses or toggles it", () => {
		for (const control of [screen.getByText("Technical details"), screen.getByRole("switch"), screen.getByRole("button", { name: "Pin" })]) {
			const event = fireEvent.keyDown(control, { key: " " });
			// Not taken over: the browser's own action (opening the details, pressing the button) goes ahead.
			expect(event).toBe(true);
		}
		expect(togglePlay).not.toHaveBeenCalled();
	});
});

describe("G then a letter", () => {
	function Where() {
		return <p data-testid="where">{useLocation().pathname}</p>;
	}
	beforeEach(() => {
		render(
			<MemoryRouter>
				<Shell />
				<Where />
			</MemoryRouter>,
		);
	});
	afterEach(() => useSettings.setState({ singleKeyShortcuts: true }));

	it("goes to New releases with N, unless single-key shortcuts are off", () => {
		useSettings.setState({ singleKeyShortcuts: false });
		fireEvent.keyDown(document.body, { key: "g" });
		fireEvent.keyDown(document.body, { key: "n" });
		expect(screen.getByTestId("where")).toHaveTextContent(/^\/$/);
		useSettings.setState({ singleKeyShortcuts: true });
		fireEvent.keyDown(document.body, { key: "g" });
		fireEvent.keyDown(document.body, { key: "n" });
		expect(screen.getByTestId("where")).toHaveTextContent("/releases");
	});
});

describe("Esc in a full-screen window", () => {
	beforeEach(() => {
		build.desktop = true;
		useFullscreen.setState({ windowFullscreen: true, view: null });
		render(
			<MemoryRouter>
				<Shell />
			</MemoryRouter>,
		);
	});
	afterEach(() => {
		build.desktop = false;
		build.mac = false;
		useFullscreen.setState({ windowFullscreen: false });
	});

	it("leaves full screen on Windows and Linux, like a browser", async () => {
		fireEvent.keyDown(document.body, { key: "Escape" });
		await vi.waitFor(() => expect(useFullscreen.getState().windowFullscreen).toBe(false));
	});

	it("is left alone on a Mac, where full screen is the system's (the green button, ⌃⌘F)", async () => {
		build.mac = true;
		const event = fireEvent.keyDown(document.body, { key: "Escape" });
		expect(event).toBe(true);
		await new Promise((resolve) => setTimeout(resolve, 50));
		expect(useFullscreen.getState().windowFullscreen).toBe(true);
	});
});
