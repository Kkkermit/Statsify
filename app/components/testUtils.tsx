import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { MemoryRouter, Route, Routes } from "react-router";
import type { WidgetInstance } from "../settings/layout";

/**
 * Renders inside a router, at `route` matched against `path`, and a query client of its own, so tests never share
 * cached Spotify data. `client`: the app's, for what a store asks for again.
 */
export function renderWithProviders(ui: ReactNode, { route = "/", path = "*", client = new QueryClient({ defaultOptions: { queries: { retry: false } } }) }: { route?: string; path?: string; client?: QueryClient } = {}) {
	return render(
		<QueryClientProvider client={client}>
			<MemoryRouter initialEntries={[route]}>
				<Routes>
					<Route path={path} element={ui} />
				</Routes>
			</MemoryRouter>
		</QueryClientProvider>,
	);
}

/** A full-width widget; its options may be hostile, as storage's can. */
export const testWidget = (
	type: WidgetInstance["type"],
	options: Record<string, unknown> = {},
	id: string = type,
): WidgetInstance => ({ id, type, width: "full", options });

/** Makes `change` and draws only what React draws at once: `act` would go on to what it defers. */
export function drawAtOnce(change: () => void): void {
	const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
	env.IS_REACT_ACT_ENVIRONMENT = false;
	flushSync(change);
	env.IS_REACT_ACT_ENVIRONMENT = true;
}
