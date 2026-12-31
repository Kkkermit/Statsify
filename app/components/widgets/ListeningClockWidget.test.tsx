import { screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { datasetOf } from "../../history/dataset.testdata";
import { useHistory } from "../../history/store";
import { useAuth } from "../../spotify/auth";
import { renderWithProviders, testWidget } from "../testUtils";
import { ListeningClockWidget } from "./ListeningClockWidget";

const DAY = new Date(2026, 5, 15, 12).getTime();

function show(playedAt: Date) {
	const dataset = datasetOf([{ ts: playedAt.getTime(), ms: 200_000, track: "Undertow", artist: "Mara Vale" }]);
	useHistory.setState({ owner: "demo", status: "ready", dataset, storageError: null });
	renderWithProviders(<ListeningClockWidget widget={testWidget("listening-clock")} options={{}} day={DAY} />);
}

beforeEach(() => useAuth.setState({ status: "demo" }));
afterEach(() => {
	useHistory.getState().reset();
	useAuth.setState({ status: "signed-out" });
});

describe("the listening clock", () => {
	it("draws the hours of the last 90 days", () => {
		show(new Date(2026, 5, 1, 9));
		expect(screen.getByRole("img", { name: /Highest: 9 AM with 3 min/ })).toBeVisible();
	});

	it("says what it shows once, and the days it covers under it", () => {
		show(new Date(2026, 5, 1, 9));
		expect(screen.getByRole("region", { name: "When you listen" })).toBeVisible();
		expect(screen.getAllByText(/by hour of day/)).toHaveLength(1);
		expect(screen.getAllByText(/90 days/)).toHaveLength(1);
	});

	it("doesn't tell someone with years of history that nothing has been played", () => {
		show(new Date(2024, 5, 1, 9));
		expect(screen.getByText("Nothing in the last 90 days")).toBeVisible();
		expect(screen.queryByText("No listening data yet")).toBeNull();
	});
});
