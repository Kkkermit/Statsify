import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useSettings } from "../settings/store";
import { useAuth } from "../spotify/auth";
import { hideQueuePanel, moveQueue, QUEUE_BUTTON, QUEUE_PANEL, toggleQueue, useQueueWindow } from "./queueView";

const wide = (matches: boolean) => vi.spyOn(window, "matchMedia").mockImplementation((media) => ({ matches, media, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList);
const shown = () => ({ beside: useSettings.getState().queueOpen, window: useQueueWindow.getState().open });

describe("where the queue shows", () => {
	beforeEach(() => {
		useSettings.setState({ queueView: "side", queueOpen: false });
		useQueueWindow.setState({ open: false });
	});
	afterEach(() => document.body.replaceChildren());

	it("the button shows and hides it beside the page", () => {
		wide(true);
		toggleQueue();
		expect(shown()).toEqual({ beside: true, window: false });
		toggleQueue();
		expect(shown()).toEqual({ beside: false, window: false });
	});

	it("opens the window when that's the choice, or there's no room beside the page", () => {
		wide(false);
		toggleQueue();
		expect(shown()).toEqual({ beside: false, window: true });
		wide(true);
		useQueueWindow.setState({ open: false });
		useSettings.setState({ queueView: "window" });
		toggleQueue();
		expect(shown()).toEqual({ beside: false, window: true });
	});

	it("moves between the two from its header, and remembers which", () => {
		wide(true);
		toggleQueue();
		moveQueue("window");
		expect(shown()).toEqual({ beside: false, window: true });
		expect(useSettings.getState().queueView).toBe("window");
		moveQueue("side");
		expect(shown()).toEqual({ beside: true, window: false });
		expect(useSettings.getState().queueView).toBe("side");
	});

	it("gives focus inside it back to the button as it closes, and leaves focus elsewhere alone", () => {
		document.body.innerHTML = `<button id="${QUEUE_BUTTON}"></button><input><aside id="${QUEUE_PANEL}"><button></button></aside>`;
		document.querySelector<HTMLElement>("aside button")!.focus();
		hideQueuePanel();
		expect(document.activeElement?.id).toBe(QUEUE_BUTTON);
		document.querySelector("input")!.focus();
		hideQueuePanel();
		expect(document.activeElement?.tagName).toBe("INPUT");
	});

	it("closes the window with the session it was opened in", () => {
		useQueueWindow.setState({ open: true });
		useAuth.setState({ session: useAuth.getState().session + 1 });
		expect(shown().window).toBe(false);
	});
});
