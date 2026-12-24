import { act, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StartPage } from "./layout";

const TOKENS = { accessToken: "a", refreshToken: "r", expiresAt: Date.now() + 3_600_000, scope: "" };

/** A page load: what storage holds, then the app's modules read it as they load (a fresh copy of each). */
async function load({
	start,
	demo = true,
	account,
}: {
	start?: StartPage | Record<string, unknown>;
	demo?: boolean;
	account?: string;
}) {
	localStorage.clear();
	if (start) localStorage.setItem("ss.layout", JSON.stringify({ state: { start }, version: 1 }));
	if (demo) localStorage.setItem("ss.demo", "true");
	else localStorage.setItem("ss.auth", JSON.stringify(account ? { ...TOKENS, account } : TOKENS));
	vi.resetModules();
	const [route, page, layout, shelf] = await Promise.all([
		import("./startRoute"),
		import("./startPage"),
		import("./layout"),
		import("../library/shelf"),
	]);
	return { ...route, ...page, useLayout: layout.useLayout, useShelfStore: shelf.useShelfStore };
}

const item = (kind: string, id: string, account = "demo") => ({ kind, id, name: "Road trip", account });

beforeEach(() => localStorage.clear());
afterEach(() => localStorage.clear());

describe("resolveStartPath", () => {
	it("opens the Overview when nothing is chosen, and leaves any other address alone", async () => {
		const { resolveStartPath, hasStart } = await load({});
		expect(hasStart()).toBe(false);
		expect(resolveStartPath()).toBe("/");
		expect(resolveStartPath("/streams")).toBe("/streams");
	});

	it("opens a chosen page, and a playlist, album or artist of this account", async () => {
		expect((await load({ start: { kind: "page", path: "/library" } })).resolveStartPath()).toBe("/library");
		for (const kind of ["playlist", "album", "artist"])
			expect((await load({ start: item(kind, "abc123") })).resolveStartPath()).toBe(`/${kind}/abc123`);
		const signedIn = await load({ start: item("album", "x1", "user:alice"), demo: false, account: "alice" });
		expect(signedIn.resolveStartPath()).toBe("/album/x1");
		// A deep link is where the person meant to go.
		expect(signedIn.resolveStartPath("/playlist/other")).toBe("/playlist/other");
	});

	it("opens a folder this account still has; one gone opens the Overview", async () => {
		const app = await load({ start: item("folder", "f1") });
		expect(app.resolveStartPath()).toBe("/");
		app.useShelfStore.setState({
			byAccount: { demo: { pins: [], folders: [{ id: "f1", name: "Chill", playlists: [] }], labels: {} } },
		});
		expect(app.resolveStartPath()).toBe("/library?folder=f1");
	});

	it("opens the Overview for another account's item, or before the account is known, and keeps it chosen", async () => {
		const other = await load({ start: item("playlist", "p1", "user:bob"), demo: false, account: "alice" });
		expect(other.resolveStartPath()).toBe("/");
		const unknown = await load({ start: item("playlist", "p1", "user:alice"), demo: false });
		expect(unknown.resolveStartPath()).toBe("/");
		const demo = await load({ start: item("playlist", "p1", "user:alice") });
		expect(demo.resolveStartPath()).toBe("/");
		expect(demo.useLayout.getState().start).toEqual(item("playlist", "p1", "user:alice"));
	});

	it("never opens what storage holds unchecked", async () => {
		for (const start of [
			{ kind: "page", path: "https://evil.example" },
			{ kind: "page", path: "/settings" },
			{ kind: "playlist", id: "../settings", name: "x", account: "demo" },
			{ kind: "constructor", id: "a", name: "x", account: "demo" },
			{ kind: "folder", id: "a", name: "x", account: "__proto__" },
		])
			expect((await load({ start })).resolveStartPath()).toBe("/");
	});
});

function Where() {
	const { pathname, search, state } = useLocation();
	return (
		<p>
			At {pathname + search}
			{(state as { start?: boolean } | null)?.start ? " as the start page" : ""}
		</p>
	);
}

/** The app's routes, much simplified: the Overview's route, and anywhere else. */
function router(StartRoute: (props: { home: React.ReactNode }) => React.ReactNode, entries: string[]) {
	return createMemoryRouter(
		[
			{ index: true, element: <StartRoute home={<h1>Overview</h1>} /> },
			{ path: "*", element: <Where /> },
		],
		{ initialEntries: entries, initialIndex: entries.length - 1 },
	);
}

describe("<StartRoute />", () => {
	it("opens the start page in place of the page load's first address, saying it's the start page", async () => {
		const { StartRoute } = await load({ start: item("playlist", "p1") });
		render(<RouterProvider router={router(StartRoute, ["/"])} />);
		expect(await screen.findByText("At /playlist/p1 as the start page")).toBeInTheDocument();
	});

	it("opens the Overview at once when no start page is set", async () => {
		const { StartRoute, hasStart } = await load({ start: { kind: "page", path: "/" } });
		expect(hasStart()).toBe(false);
		render(<RouterProvider router={router(StartRoute, ["/"])} />);
		expect(screen.getByRole("heading", { name: "Overview" })).toBeInTheDocument();
	});

	it("opens the Overview when it's reached by navigating (the logo, the Overview link), or with more in the address", async () => {
		const { StartRoute } = await load({ start: { kind: "page", path: "/library" } });
		const app = router(StartRoute, ["/streams", "/"]);
		render(<RouterProvider router={app} />);
		expect(screen.getByRole("heading", { name: "Overview" })).toBeInTheDocument();
		const query = await load({ start: { kind: "page", path: "/library" } });
		render(<RouterProvider router={router(query.StartRoute, ["/?customise"])} />);
		expect(screen.getAllByRole("heading", { name: "Overview" })).toHaveLength(2);
	});

	it("opens the Overview on Back to the first address, with a start page chosen since", async () => {
		const { StartRoute, useLayout } = await load({});
		const app = router(StartRoute, ["/"]);
		render(<RouterProvider router={app} />);
		await act(() => app.navigate("/settings"));
		act(() => useLayout.setState({ start: { kind: "page", path: "/library" } }));
		await act(() => app.navigate(-1));
		expect(await screen.findByText(/Overview|At \/library/)).toHaveTextContent("Overview");
	});

	it("opens the Overview for a folder that has gone, says so once, and forgets it", async () => {
		const app = await load({ start: item("folder", "gone") });
		render(<RouterProvider router={router(app.StartRoute, ["/"])} />);
		expect(await screen.findByRole("heading", { name: "Overview" })).toBeInTheDocument();
		await waitFor(() => expect(app.useLayout.getState().start).toEqual({ kind: "page", path: "/" }));
		const { useToasts } = await import("../lib/notify");
		expect(useToasts.getState().toasts).toEqual([
			expect.objectContaining({
				title: "Road trip isn't available any more",
				description: "Statsify will open on Overview",
				action: expect.objectContaining({ label: "Choose another" }) as unknown,
			}),
		]);
	});
});
