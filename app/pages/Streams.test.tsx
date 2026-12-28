import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "../components/testUtils";
import { emptyDataset } from "../history/dataset";
import { DatasetBuilder } from "../history/datasetBuilder";
import { generateDemoDataset } from "../history/demo";
import { useHistory } from "../history/store";
import Streams from "./Streams";

afterEach(() => {
	useHistory.getState().reset();
	vi.useRealTimers();
});

describe("Streams", () => {
	it("offers the import as a single link when there is no history yet", () => {
		useHistory.setState({ owner: "demo", status: "ready", dataset: null, storageError: null });
		renderWithProviders(<Streams />, { route: "/streams" });
		expect(screen.getByRole("heading", { name: "No listening history yet" })).toBeInTheDocument();
		const link = screen.getByRole("link", { name: "Import your Spotify history" });
		expect(link).toHaveAttribute("href", "/import");
		// A button inside a link is two nested controls: one Tab stop, but two roles for screen readers.
		expect(link.querySelector("button")).toBeNull();
		expect(screen.queryByRole("button", { name: "Import your Spotify history" })).toBeNull();
		// The browser has no tray to go on saving plays from.
		expect(screen.getByText(/while Statsify is open\.$/)).toBeInTheDocument();
	});

	it("pages through every play, and starts over when the range changes", { timeout: 15_000 }, async () => {
		const user = userEvent.setup();
		useHistory.setState({ owner: "demo", status: "ready", dataset: generateDemoDataset(), storageError: null });
		renderWithProviders(<Streams />, { route: "/streams?range=all" });
		const log = () => screen.getByRole("region", { name: "Every play" });
		const rows = () => within(log()).getAllByRole("listitem").length;
		expect(rows()).toBe(50);

		await user.click(within(log()).getByRole("button", { name: /^Show more/ }));
		expect(rows()).toBe(250);

		await user.click(screen.getByRole("radio", { name: "1 year" }));
		expect(rows()).toBe(50);
	});

	it("steps from a day to the next and the one before, no further than the first play and today", async () => {
		vi.useFakeTimers({ now: new Date(2024, 2, 12, 15), toFake: ["Date"] });
		const b = new DatasetBuilder(emptyDataset("demo"));
		for (const day of [9, 11])
			b.add({ ts: new Date(2024, 2, day, 12).getTime(), ms: 200_000, track: "Halo", artist: "Mara Vale", album: "LP", uri: null, flags: 0, platform: null, country: null });
		useHistory.setState({ owner: "demo", status: "ready", dataset: b.finish(), storageError: null });
		const user = userEvent.setup();
		// Over the hour the clocks go forward in the United States, too.
		renderWithProviders(<Streams />, { route: "/streams?range=custom&from=2024-03-10&to=2024-03-10" });
		const dates = () => ["From", "to"].map((name) => (screen.getByLabelText(name) as HTMLInputElement).value);
		const back = screen.getByRole("button", { name: "Previous day" });
		await user.click(back);
		expect(dates()).toEqual(["2024-03-09", "2024-03-09"]);
		await user.click(back);
		expect(back).toHaveAttribute("aria-disabled", "true");
		expect(dates()).toEqual(["2024-03-09", "2024-03-09"]);
		const on = screen.getByRole("button", { name: "Next day" });
		for (let i = 0; i < 4; i++) await user.click(on);
		expect(dates()).toEqual(["2024-03-12", "2024-03-12"]);
	});

	it("steps by the length of the period", async () => {
		useHistory.setState({ owner: "demo", status: "ready", dataset: generateDemoDataset(), storageError: null });
		const user = userEvent.setup();
		renderWithProviders(<Streams />, { route: "/streams?range=custom&from=2025-10-20&to=2025-10-26" });
		await user.click(screen.getByRole("button", { name: "Next 7 days" }));
		expect(screen.getByLabelText("From")).toHaveValue("2025-10-27");
		expect(screen.getByLabelText("to")).toHaveValue("2025-11-02");
	});
});
