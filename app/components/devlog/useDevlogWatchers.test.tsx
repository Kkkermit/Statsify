import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it } from "vitest";
import { clearDevlog, getDevlog, log } from "../../lib/devlog";
import { usePlayer } from "../../player/store";
import { useAuth } from "../../spotify/auth";
import { useDevlogWatchers } from "./useDevlogWatchers";

const wrapper = ({ children }: { children: ReactNode }) => <MemoryRouter>{children}</MemoryRouter>;
const signedIn = () =>
	useAuth.setState({
		status: "signed-in",
		tokens: { accessToken: "a", refreshToken: "r", expiresAt: Date.now() + 3_600_000, scope: "" },
	});
const text = () => JSON.stringify(getDevlog());

const IDLE = { isPlaying: false, progressMs: 0, fetchedAt: 0, item: null, context: null, shuffle: false, repeat: "off", disallows: [] } as unknown as NonNullable<ReturnType<typeof usePlayer.getState>["state"]>;

afterEach(() => {
	useAuth.setState({ status: "signed-out", signingIn: false, tokens: null, error: null });
	clearDevlog();
});

describe("the developer log across sessions", () => {
	it("forgets a signed-in account's entries when its session ends, so the next person can't read them", () => {
		signedIn();
		renderHook(() => useDevlogWatchers(), { wrapper });
		log({
			kind: "api",
			source: "spotify",
			message: "GET /v1/me/playlists → 200",
			data: { response: { body: { items: [{ name: "Secret diary playlist" }] } } },
		});
		expect(text()).toContain("Secret diary playlist");
		act(() => useAuth.setState({ status: "signed-out", tokens: null }));
		expect(text()).not.toContain("Secret diary playlist");
		expect(getDevlog().at(-1)?.message).toMatch(/signed-in → signed-out .*cleared/);
	});

	it("keeps why the session ended, which holds nothing of the account's", () => {
		signedIn();
		renderHook(() => useDevlogWatchers(), { wrapper });
		log({ kind: "api", source: "spotify sign-in", message: "POST https://accounts.spotify.com/api/token → 400", ok: false });
		act(() => useAuth.setState({ status: "signed-out", tokens: null, error: "Your session has ended. Please sign in again." }));
		expect(getDevlog().map((e) => e.message)).toEqual([
			expect.stringMatching(/token → 400$/),
			"Your session has ended. Please sign in again.",
			expect.stringMatching(/signed-in → signed-out/),
		]);
	});

	it("follows a sign-in that fails before anyone is signed in", () => {
		renderHook(() => useDevlogWatchers(), { wrapper });
		act(() => useAuth.setState({ signingIn: true }));
		act(() => useAuth.setState({ signingIn: false, error: "Spotify couldn't complete sign-in. Please try again." }));
		expect(getDevlog().filter((e) => e.source === "session").map((e) => [e.kind, e.message])).toEqual([
			["event", "Waiting for the browser to sign in"],
			["error", "Spotify couldn't complete sign-in. Please try again."],
			["event", "No longer waiting for the browser"],
		]);
	});

	it("says what kind of device plays, never its name", () => {
		renderHook(() => useDevlogWatchers(), { wrapper });
		const device = { id: "1", name: "Sam's iPhone", type: "Smartphone", isActive: true, isRestricted: false, volumePercent: 50, supportsVolume: true };
		act(() => usePlayer.setState({ state: { ...IDLE, device } }));
		expect(getDevlog().at(-1)!.message).toBe("Device: Smartphone");
		expect(text()).not.toContain("Sam");
		act(() => usePlayer.setState({ state: null }));
	});

	it("keeps them when switching accounts or signing in again (the same person, mid-task)", () => {
		signedIn();
		renderHook(() => useDevlogWatchers(), { wrapper });
		log({ kind: "info", source: "test", message: "kept entry" });
		act(() => useAuth.setState({ signingIn: true }));
		act(() => useAuth.setState({ signingIn: false, session: useAuth.getState().session + 1 }));
		expect(text()).toContain("kept entry");
	});
});
