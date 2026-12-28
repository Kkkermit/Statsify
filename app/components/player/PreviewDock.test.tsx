import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { usePreview } from "../../player/preview";
import { useAuth } from "../../spotify/auth";
import type { Track } from "../../spotify/types";
import { useFullscreen } from "../../visuals/fullscreen";
import { PreviewDock } from "./PreviewDock";

const track = {
	id: "a",
	uri: "spotify:track:a",
	name: "Song A",
	kind: "track",
	artists: [{ name: "Artist" }],
	album: { images: [] },
	previewUrl: null,
} as unknown as Track;

afterEach(() => {
	usePreview.getState().close();
	useAuth.setState({ status: "signed-out" });
	vi.useRealTimers();
});

describe("PreviewDock", () => {
	it("ends the demo's 30-second preview, and its clock, at 0:00", () => {
		vi.useFakeTimers();
		useAuth.setState({ status: "demo" });
		render(<PreviewDock />);
		act(() => usePreview.getState().open(track));
		act(() => void vi.advanceTimersByTime(10_000));
		expect(screen.getByText("0:20")).toBeInTheDocument();
		for (let i = 0; i < 21; i++) act(() => void vi.advanceTimersByTime(1_000));
		expect(usePreview.getState().track).toBeNull();
		act(() => void vi.runOnlyPendingTimers());
		expect(vi.getTimerCount()).toBe(0);
	});

	it("stops the preview when the full-screen player covers it", () => {
		render(<PreviewDock />);
		act(() => usePreview.getState().open(track));
		act(() => useFullscreen.setState({ view: "cover" }));
		expect(usePreview.getState().track).toBeNull();
		act(() => useFullscreen.setState({ view: null }));
	});
});
