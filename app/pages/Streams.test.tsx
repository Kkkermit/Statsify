import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BrowserRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { drawAtOnce } from "../components/testUtils";
import { emptyDataset } from "../history/dataset";
import { DatasetBuilder } from "../history/datasetBuilder";
import { generateDemoDataset } from "../history/demo";
import { useHistory } from "../history/store";
import Streams from "./Streams";

/** In the app's own router: the page reads the address itself as well. */
function renderAt(route: string) {
	window.history.replaceState(null, "", route);
	return render(
		<QueryClientProvider client={new QueryClient()}>
			<BrowserRouter>
				<Streams />
			</BrowserRouter>
		</QueryClientProvider>,
	);
}

afterEach(() => {
	window.history.replaceState(null, "", "/");
	useHistory.getState().reset();
	vi.useRealTimers();
	vi.unstubAllEnvs();
});

describe("Streams", () => {
	it("offers the import as a single link when there is no history yet", () => {
		useHistory.setState({ owner: "demo", status: "ready", dataset: null, storageError: null });
		renderAt("/streams");
		expect(screen.getByRole("heading", { name: "No listening history yet" })).toBeInTheDocument();
		const link = screen.getByRole("link", { name: "Import your Spotify history" });
		expect(link).toHaveAttribute("href", "/import");
		// A button inside a link would be two nested controls, with two roles for screen readers.
		expect(link.querySelector("button")).toBeNull();
		expect(screen.queryByRole("button", { name: "Import your Spotify history" })).toBeNull();
		// The browser has no tray to go on saving plays from.
		expect(screen.getByText(/while Statsify is open\.$/)).toBeInTheDocument();
	});

	it("pages through every play, and starts over when the range changes", { timeout: 15_000 }, async () => {
		const user = userEvent.setup();
		useHistory.setState({ owner: "demo", status: "ready", dataset: generateDemoDataset(), storageError: null });
		renderAt("/streams?range=all");
		const log = () => screen.getByRole("region", { name: "Every play" });
		const rows = () => within(log()).getAllByRole("listitem").length;
		expect(rows()).toBe(50);

		await user.click(within(log()).getByRole("button", { name: /^Show more/ }));
		expect(rows()).toBe(250);

		await user.click(screen.getByRole("radio", { name: "1 year" }));
		expect(rows()).toBe(50);
	});

	it("keeps the figures it has, marked busy, while those with a play just saved are worked out", async () => {
		const b = new DatasetBuilder(emptyDataset("demo"));
		const play = { ms: 200_000, track: "Halo", artist: "Mara Vale", album: "LP", uri: null, flags: 0, platform: null, country: null };
		b.add({ ...play, ts: Date.now() - 7_200_000 });
		const before = b.finish();
		useHistory.setState({ owner: "demo", status: "ready", dataset: before, storageError: null });
		const { container } = renderAt("/streams");
		const more = new DatasetBuilder(before);
		more.add({ ...play, ts: Date.now() - 3_600_000 });
		drawAtOnce(() => useHistory.setState({ dataset: more.finish() }));
		expect(container.querySelector("[aria-busy=true]")).not.toBeNull();
		expect(screen.getByText("1 play, short ones included, newest first")).toBeVisible();
		expect(await screen.findByText("2 plays, short ones included, newest first")).toBeVisible();
		expect(container.querySelector("[aria-busy=true]")).toBeNull();
	});

	it("steps from a day to the next and the one before, no further than the first play and today", async () => {
		vi.useFakeTimers({ now: new Date(2024, 2, 12, 15), toFake: ["Date"] });
		const b = new DatasetBuilder(emptyDataset("demo"));
		for (const day of [9, 11])
			b.add({ ts: new Date(2024, 2, day, 12).getTime(), ms: 200_000, track: "Halo", artist: "Mara Vale", album: "LP", uri: null, flags: 0, platform: null, country: null });
		useHistory.setState({ owner: "demo", status: "ready", dataset: b.finish(), storageError: null });
		const user = userEvent.setup();
		// Over the hour the clocks go forward in the United States, too.
		renderAt("/streams?range=custom&from=2024-03-10&to=2024-03-10");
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

	it("says which day an hour belongs to, and tells the two 1 AMs apart when the clocks go back", async () => {
		vi.stubEnv("TZ", "Europe/London");
		const b = new DatasetBuilder(emptyDataset("demo"));
		for (const ts of [Date.UTC(2025, 9, 25, 14, 5), Date.UTC(2025, 9, 26, 0, 30), Date.UTC(2025, 9, 26, 1, 30)])
			b.add({ ts, ms: 200_000, track: "Halo", artist: "Mara Vale", album: "LP", uri: null, flags: 0, platform: null, country: null });
		useHistory.setState({ owner: "demo", status: "ready", dataset: b.finish(), storageError: null });
		const user = userEvent.setup();
		const hours = async (route: string) => {
			const { unmount } = renderAt(route);
			const chart = screen.getByRole("region", { name: /^Streams · / });
			const label = within(chart).getByRole("img").getAttribute("aria-label");
			await user.click(within(chart).getByRole("button", { name: "Table" }));
			const rows = within(chart).getAllByRole("row").slice(1).map((r) => r.textContent!.replace(/\s/g, " "));
			unmount();
			return { label, rows };
		};

		const weekend = await hours("/streams?range=custom&from=2025-10-25&to=2025-10-26");
		expect(weekend.rows).toHaveLength(49);
		expect(weekend.rows[15]).toBe("Sat 3:00 PM13 min");
		expect(weekend.rows[39]).toBe("Sun 2:00 PM00 min");
		expect(weekend.label).toMatch(/Highest: Sat.*3\sPM with 1 stream\./);

		const sunday = await hours("/streams?range=custom&from=2025-10-26&to=2025-10-26");
		expect(sunday.rows.slice(0, 4)).toEqual(["12:00 AM00 min", "1:00 AM GMT+113 min", "1:00 AM GMT13 min", "2:00 AM00 min"]);
	});

	it("steps over a day the calendar skipped", async () => {
		// Samoa went from Thursday 29 to Saturday 31 December 2011.
		vi.stubEnv("TZ", "Pacific/Apia");
		const b = new DatasetBuilder(emptyDataset("demo"));
		b.add({ ts: new Date(2011, 11, 20, 12).getTime(), ms: 200_000, track: "Halo", artist: "Mara Vale", album: "LP", uri: null, flags: 0, platform: null, country: null });
		useHistory.setState({ owner: "demo", status: "ready", dataset: b.finish(), storageError: null });
		const user = userEvent.setup();
		renderAt("/streams?range=custom&from=2011-12-31&to=2011-12-31");
		await user.click(screen.getByRole("button", { name: "Previous day" }));
		expect(screen.getByLabelText("From")).toHaveValue("2011-12-29");
		expect(screen.getByLabelText("to")).toHaveValue("2011-12-29");
		await user.click(screen.getByRole("button", { name: "Next day" }));
		expect(screen.getByLabelText("From")).toHaveValue("2011-12-31");
		expect(screen.getByLabelText("to")).toHaveValue("2011-12-31");
	});

	it("names an empty period's dates as its heading does", () => {
		vi.useFakeTimers({ now: new Date(2024, 2, 12, 15), toFake: ["Date"] });
		const b = new DatasetBuilder(emptyDataset("demo"));
		b.add({ ts: new Date(2024, 0, 2, 12).getTime(), ms: 200_000, track: "Halo", artist: "Mara Vale", album: "LP", uri: null, flags: 0, platform: null, country: null });
		useHistory.setState({ owner: "demo", status: "ready", dataset: b.finish(), storageError: null });
		const { unmount } = renderAt("/streams?range=custom&from=2024-02-05&to=2024-02-09");
		expect(screen.getByRole("heading", { level: 2, name: "Feb 5, 2024 – Feb 9, 2024" })).toBeInTheDocument();
		expect(screen.getByText(/^Nothing was played between Feb 5, 2024 and Feb 9, 2024\./)).toBeInTheDocument();
		unmount();
		renderAt("/streams?range=custom&from=2024-02-05&to=2024-02-05");
		expect(screen.getByText(/^Nothing was played on Feb 5, 2024\./)).toBeInTheDocument();
	});

	it("averages over the days there have been when a period runs past today", () => {
		vi.useFakeTimers({ now: new Date(2024, 2, 12, 15), toFake: ["Date"] });
		const b = new DatasetBuilder(emptyDataset("demo"));
		for (const minute of [0, 10, 20, 30])
			b.add({ ts: new Date(2024, 2, 12, 12, minute).getTime(), ms: 200_000, track: "Halo", artist: "Mara Vale", album: "LP", uri: null, flags: 0, platform: null, country: null });
		useHistory.setState({ owner: "demo", status: "ready", dataset: b.finish(), storageError: null });
		// Next, from the ten days before, leads here.
		renderAt("/streams?range=custom&from=2024-03-11&to=2024-03-20");
		expect(screen.getByRole("region", { name: "Totals" })).toHaveTextContent("Streams42 a day on average");
	});

	it("takes a step for each press, however fast, and stops at the first play and today", () => {
		vi.useFakeTimers({ now: new Date(2024, 2, 12, 15), toFake: ["Date"] });
		const b = new DatasetBuilder(emptyDataset("demo"));
		for (const day of [2, 11])
			b.add({ ts: new Date(2024, 2, day, 12).getTime(), ms: 200_000, track: "Halo", artist: "Mara Vale", album: "LP", uri: null, flags: 0, platform: null, country: null });
		useHistory.setState({ owner: "demo", status: "ready", dataset: b.finish(), storageError: null });
		renderAt("/streams?range=custom&from=2024-03-07&to=2024-03-07");
		// Before the page has drawn the step before.
		const press = (name: string, times: number) =>
			act(() => {
				for (let i = 0; i < times; i++) screen.getByRole("button", { name }).click();
			});
		press("Previous day", 3);
		expect(screen.getByLabelText("From")).toHaveValue("2024-03-04");
		press("Previous day", 9);
		expect(screen.getByLabelText("From")).toHaveValue("2024-03-02");
		press("Next day", 30);
		expect(screen.getByLabelText("From")).toHaveValue("2024-03-12");
	});

	it("steps by the length of the period", async () => {
		useHistory.setState({ owner: "demo", status: "ready", dataset: generateDemoDataset(), storageError: null });
		const user = userEvent.setup();
		renderAt("/streams?range=custom&from=2025-10-20&to=2025-10-26");
		await user.click(screen.getByRole("button", { name: "Next 7 days" }));
		expect(screen.getByLabelText("From")).toHaveValue("2025-10-27");
		expect(screen.getByLabelText("to")).toHaveValue("2025-11-02");
	});
});
