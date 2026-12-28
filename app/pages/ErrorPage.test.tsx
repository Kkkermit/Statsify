import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, MemoryRouter, Outlet, Route, Routes } from "react-router";
import { beforeEach, expect, it, vi } from "vitest";
import { RouteErrorBoundary } from "./ErrorPage";

function Broken(): never {
	throw new Error("boom");
}

beforeEach(() => {
	// React and the boundary report the crash.
	vi.spyOn(console, "error").mockImplementation(() => undefined);
});

it("puts the error screen in place of the page that crashed, and the next page in place of that", async () => {
	render(
		<MemoryRouter initialEntries={["/broken"]}>
			<Link to="/library">Library</Link>
			<Routes>
				<Route
					element={
						<RouteErrorBoundary>
							<Outlet />
						</RouteErrorBoundary>
					}
				>
					<Route path="broken" element={<Broken />} />
					<Route path="library" element={<h1>Your library</h1>} />
				</Route>
			</Routes>
		</MemoryRouter>,
	);
	expect(screen.getByRole("heading", { name: "Something went wrong" })).toBeInTheDocument();
	expect(document.title).toBe("Something went wrong · Statsify");

	await userEvent.click(screen.getByRole("link", { name: "Library" }));
	expect(await screen.findByRole("heading", { name: "Your library" })).toBeInTheDocument();
	expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});
