import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useToasts } from "../../lib/notify";
import { useLayout } from "../../settings/layout";
import { HOME, setStart } from "../../settings/start";
import { enterDemo, signOut } from "../../spotify/auth";
import { SpotifyError } from "../../spotify/client";
import { useStartGone } from "./useStartGone";

const START = { kind: "playlist" as const, id: "p1", name: "Road trip", account: "demo" };

function Page({ error }: { error: unknown }) {
	useStartGone("playlist", "p1", error);
	return <h1>Playlist</h1>;
}

/** The playlist's page answering `error`, reached as the start page or not. */
function open(error: unknown, asStart = true) {
	const router = createMemoryRouter([{ path: "*", element: <Page error={error} /> }], {
		initialEntries: [{ pathname: "/playlist/p1", state: asStart ? { start: true } : null }],
	});
	const { unmount } = render(
		<QueryClientProvider client={new QueryClient()}>
			<RouterProvider router={router} />
		</QueryClientProvider>,
	);
	return {
		router,
		dispose: () => {
			unmount();
			router.dispose();
		},
	};
}

const toasts = () => useToasts.getState().toasts.map((t) => `${t.title} · ${t.description}`);

beforeEach(() => {
	enterDemo();
	setStart(START);
	useToasts.setState({ toasts: [] });
});
afterEach(() => signOut());

describe("useStartGone", () => {
	it("opens on the Overview from now on when Spotify says the start page's item is gone, and says so", async () => {
		for (const status of [404, 400]) {
			setStart(START);
			useToasts.setState({ toasts: [] });
			const { router, dispose } = open(
				new SpotifyError("Not found", status, status === 400 ? "bad_request" : "not_found"),
			);
			await screen.findByRole("heading", { name: "Playlist" });
			expect(useLayout.getState().start).toEqual(HOME);
			expect(toasts()).toEqual(["Road trip isn't available any more · Statsify will open on Overview"]);
			const choose = useToasts.getState().toasts[0].action;
			expect(choose?.label).toBe("Choose another");
			choose?.run();
			expect(router.state.location.pathname + router.state.location.hash).toBe("/settings#layout");
			dispose();
		}
	});

	it("keeps the start page when Spotify can't be reached, fails or is busy", async () => {
		for (const error of [
			new SpotifyError("You're offline", 0, "network"),
			new SpotifyError("Server error", 500, "server"),
			new SpotifyError("Too many requests", 429, "rate_limited"),
			new SpotifyError("Forbidden", 403, "forbidden"),
		]) {
			open(error).dispose();
		}
		expect(useLayout.getState().start).toEqual(START);
		expect(toasts()).toEqual([]);
	});

	it("leaves a page reached any other way, and a start page chosen since, alone", async () => {
		open(new SpotifyError("Not found", 404, "not_found"), false).dispose();
		expect(useLayout.getState().start).toEqual(START);
		const other = { ...START, id: "p2", name: "Other" };
		setStart(other);
		open(new SpotifyError("Not found", 404, "not_found")).dispose();
		expect(useLayout.getState().start).toEqual(other);
		expect(toasts()).toEqual([]);
	});
});
