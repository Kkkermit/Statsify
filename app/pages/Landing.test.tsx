import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it } from "vitest";
import { useSettings } from "../settings/store";
import Landing from "./Landing";

afterEach(() => useSettings.setState({ clientId: "" }));

const landing = () =>
	render(
		<QueryClientProvider client={new QueryClient()}>
			<MemoryRouter>
				<Landing />
			</MemoryRouter>
		</QueryClientProvider>,
	);

describe("<Landing />", () => {
	it("says that setting up takes someone with Premium, until it's done", () => {
		useSettings.setState({ clientId: "0123456789abcdef0123456789abcdef" });
		landing();
		expect(screen.queryByText(/someone with Premium/)).toBeNull();
		act(() => useSettings.setState({ clientId: "" }));
		expect(screen.getByText(/once someone with Premium sets it up/)).toBeInTheDocument();
	});

	it("promises a view of the desktop only in the desktop app", () => {
		landing();
		expect(screen.getByText(/see-through/)).toHaveTextContent("in the desktop app");
		expect(screen.queryByText(/shows your desktop/)).toBeNull();
	});
});
