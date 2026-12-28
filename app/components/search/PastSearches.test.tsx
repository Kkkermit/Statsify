import { screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it } from "vitest";
import { useAccountData } from "../../accountData/store";
import { useAuth } from "../../spotify/auth";
import { renderWithProviders } from "../testUtils";
import PastSearches from "./PastSearches";

function keep(...queries: string[]) {
	const searches = queries.map((query, i) => ({ at: Date.UTC(2026, 5, 15) - i * 60_000, query, opened: [] }));
	const data = { version: 1 as const, owner: "demo", parts: { searches: { searches } }, importedAt: {} };
	useAccountData.setState({ owner: "demo", data, status: "ready", error: null });
}

beforeEach(() => useAuth.setState({ status: "demo" }));
afterEach(() => useAuth.setState({ status: "signed-out" }));

it("offers what was searched for more than once, the most often first", async () => {
	keep("harbour", "undertow", "undertow", "once", "Harbour", "undertow");
	renderWithProviders(<PastSearches onPick={() => {}} />);
	await screen.findByRole("region", { name: "You search for most" });
	expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["undertow", "harbour"]);
});

it("doesn't call a search made once one of those made most", () => {
	keep("harbour", "undertow");
	const { container } = renderWithProviders(<PastSearches onPick={() => {}} />);
	expect(container).toBeEmptyDOMElement();
});
