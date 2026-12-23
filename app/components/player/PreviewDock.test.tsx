import { act, render, screen } from "@testing-library/react";
import { LazyMotion, domAnimation } from "framer-motion";
import { afterEach, describe, expect, it, vi } from "vitest";
import { usePreview } from "../../player/preview";
import { useAuth } from "../../spotify/auth";
import type { Track } from "../../spotify/types";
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
		render(
			<LazyMotion features={domAnimation}>
				<PreviewDock />
			</LazyMotion>,
		);
		act(() => usePreview.getState().open(track));
		act(() => void vi.advanceTimersByTime(10_000));
		expect(screen.getByText("0:20")).toBeInTheDocument();
		for (let i = 0; i < 21; i++) act(() => void vi.advanceTimersByTime(1_000));
		expect(usePreview.getState().track).toBeNull();
		act(() => void vi.runOnlyPendingTimers());
		expect(vi.getTimerCount()).toBe(0);
	});
});
