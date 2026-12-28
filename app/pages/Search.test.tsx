import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { BrowserRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { enterDemo, signOut } from "../spotify/auth";
import Search from "./Search";

beforeEach(() => {
	vi.useFakeTimers();
	enterDemo();
	window.history.replaceState(null, "", "/search");
	render(
		<QueryClientProvider client={new QueryClient()}>
			<BrowserRouter>
				<Search />
			</BrowserRouter>
		</QueryClientProvider>,
	);
	fireEvent.change(screen.getByRole("searchbox", { name: "Search" }), { target: { value: "paper & ink" } });
});

afterEach(() => {
	vi.useRealTimers();
	signOut();
});

const settle = () => act(() => vi.advanceTimersByTimeAsync(400));

it("puts what's typed in the address once it settles", async () => {
	expect(window.location.search).toBe("");
	await settle();
	expect(window.location.search).toBe("?q=paper+%26+ink");
});

it("leaves alone an address that Back has changed before the page is drawn again", async () => {
	window.history.replaceState(null, "", "/search?q=night");
	await settle();
	expect(window.location.search).toBe("?q=night");
});
