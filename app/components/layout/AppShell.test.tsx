import { QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { usePlayer } from "../../player/store";
import { prefetchPage } from "../../routes";
import { enterDemo, signOut } from "../../spotify/auth";
import { queryClient } from "../../spotify/queries";
import { AppShell } from "./AppShell";

const renders = vi.hoisted(() => ({ sidebar: 0 }));
vi.mock("./Sidebar", () => ({
	Sidebar: () => {
		renders.sidebar++;
		return <nav aria-label="Main" />;
	},
}));

afterEach(() => {
	signOut();
	queryClient.clear();
});

it("doesn't redraw the whole shell for every player poll", async () => {
	enterDemo();
	// The shell redraws once when the page's code arrives.
	await prefetchPage("/");
	const router = createMemoryRouter([
		{ element: <AppShell />, children: [{ index: true, element: <h1>Overview</h1> }] },
	]);
	render(
		<QueryClientProvider client={queryClient}>
			<RouterProvider router={router} />
		</QueryClientProvider>,
	);
	expect(await screen.findByRole("heading", { name: "Overview" })).toBeInTheDocument();
	await waitFor(() => expect(usePlayer.getState().loaded).toBe(true));
	const settled = renders.sidebar;
	// Each poll stores a new playback state, even when nothing changed.
	for (let i = 0; i < 5; i++) await act(() => usePlayer.getState().refresh());
	expect(renders.sidebar).toBe(settled);
});
