import { screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { renderWithProviders } from "../components/testUtils";
import { datasetOf } from "../history/dataset.testdata";
import { useHistory } from "../history/store";
import { useAuth } from "../spotify/auth";
import Recent from "./Recent";

function showLog(plays: number) {
	const first = new Date(2024, 0, 1).getTime();
	const dataset = datasetOf(
		Array.from({ length: plays }, (_, i) => ({ ts: first + i * 3_600_000, ms: 200_000, track: `Song ${i}`, artist: "Mara Vale" })),
	);
	useHistory.setState({ owner: "demo", status: "ready", dataset, storageError: null });
	window.history.replaceState(null, "", "/recent?view=log");
	renderWithProviders(<Recent />, { route: "/recent?view=log" });
}

beforeEach(() => useAuth.setState({ status: "demo" }));
afterEach(() => {
	window.history.replaceState(null, "", "/");
	useHistory.getState().reset();
	useAuth.setState({ status: "signed-out" });
});

it("names the time from the first of the last plays to the last", async () => {
	useAuth.setState({ status: "demo" });
	renderWithProviders(<Recent />, { route: "/recent" });
	const tile = await screen.findByText("Time span");
	expect(tile.closest(".card")).toHaveTextContent(/From first to last play$/);
});

describe("the saved log", () => {
	it("says where the plays before its latest 300 are", () => {
		showLog(1_234);
		expect(screen.getAllByRole("row")).toHaveLength(301);
		expect(screen.getByText(/The latest 300 of 1,234 plays\./)).toBeVisible();
		expect(screen.getByRole("link", { name: "See every play on Streams" })).toHaveAttribute("href", "/streams?range=all");
	});

	it("says nothing more when it holds them all", () => {
		showLog(300);
		expect(screen.getAllByRole("row")).toHaveLength(301);
		expect(screen.queryByText(/The latest 300/)).toBeNull();
	});
});
