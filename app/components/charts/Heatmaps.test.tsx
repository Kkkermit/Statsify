import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router";
import { afterEach, expect, it, vi } from "vitest";
import { calendarDays, heatmapDetail } from "../../analytics/history";
import { datasetOf } from "../../history/dataset.testdata";
import { renderWithProviders } from "../testUtils";
import { CalendarHeatmap, WeekHeatmap } from "./Heatmaps";

afterEach(() => {
	vi.unstubAllEnvs();
});

it("leaves out the day Samoa's calendar skipped, rather than showing the day after it twice", () => {
	vi.stubEnv("TZ", "Pacific/Apia");
	const noon = (day: number) => new Date(2011, 11, day, 12).getTime();
	const ds = datasetOf([28, 31].map((day) => ({ ts: noon(day), ms: 200_000, track: "Song", artist: "A" })));
	const { container } = renderWithProviders(
		<CalendarHeatmap days={calendarDays(ds)!} label="Listening calendar" now={noon(31)} />,
	);
	const days = Array.from(container.querySelectorAll("[data-day]"), (d) => d.getAttribute("data-tip")!.split("\n"));
	expect(days).toEqual([
		["Wed, Dec 28, 2011", "3 min · 1 stream"],
		["Thu, Dec 29, 2011", "No listening"],
		["Sat, Dec 31, 2011", "3 min · 1 stream"],
	]);
	expect(screen.getByText(/with listening/)).toHaveTextContent("2 of 3 days with listening");
});

it("keeps a readable key for a year without any listening", async () => {
	const ds = datasetOf([2019, 2021].map((year) => ({ ts: new Date(year, 5, 1, 12).getTime(), ms: 200_000, track: "Song", artist: "A" })));
	renderWithProviders(<CalendarHeatmap days={calendarDays(ds)!} label="Listening calendar" now={ds.ts[1]} />);
	await userEvent.setup().click(screen.getByRole("radio", { name: "2020" }));
	expect(screen.getByText(/with listening/)).toHaveTextContent("0 of 366 days with listening");
	const key = within(screen.getByRole("list", { name: "Key" })).getAllByRole("listitem");
	expect(key.map((item) => item.textContent)).toEqual([
		"No listening",
		"Under 5 min",
		"5 min–10 min",
		"10 min–15 min",
		"15 min–20 min",
		"20 min+",
	]);
});

it("is on the year it was left on when Back returns from a day", async () => {
	const ds = datasetOf([2009, 2011].map((year) => ({ ts: new Date(year, 5, 1, 12).getTime(), ms: 200_000, track: "Song", artist: "A" })));
	const Day = () => {
		const navigate = useNavigate();
		return <button onClick={() => void navigate(-1)}>Back</button>;
	};
	const { container } = render(
		<MemoryRouter>
			<Routes>
				<Route path="/" element={<CalendarHeatmap days={calendarDays(ds)!} label="Listening calendar" now={ds.ts[1]} />} />
				<Route path="/streams" element={<Day />} />
			</Routes>
		</MemoryRouter>,
	);
	const user = userEvent.setup();
	await user.click(screen.getByRole("radio", { name: "2009" }));
	await user.click(container.querySelector("[data-tip^='Mon, Jun 1, 2009']")!);
	await user.click(screen.getByRole("button", { name: "Back" }));
	expect(screen.getByRole("radio", { name: "2009" })).toBeChecked();
});

it("names no busiest hour when every song was skipped before it played", () => {
	const ds = datasetOf([{ ts: new Date(2020, 5, 3, 12).getTime(), ms: 0, track: "Song", artist: "A" }]);
	renderWithProviders(<WeekHeatmap detail={heatmapDetail(ds)} label="When you listen" />);
	expect(screen.queryByText(/Busiest/)).toBeNull();
	expect(screen.getByText("No listening in this period")).toBeInTheDocument();
});

it("doesn't round an hour with a sliver of the listening up to 1%", async () => {
	const monday = (hour: number, minutes: number) => ({ ts: new Date(2020, 5, 1, hour, 59).getTime(), ms: minutes * 60_000, track: "Song", artist: "A" });
	const ds = datasetOf([monday(3, 1), monday(9, 50), monday(12, 5), monday(15, 50), monday(18, 50), monday(21, 50), monday(22, 50)]);
	const { container } = renderWithProviders(<WeekHeatmap detail={heatmapDetail(ds)} label="When you listen" />);
	const user = userEvent.setup();
	const readout = () => container.querySelector("p[aria-live]")!;
	await user.click(container.querySelector('[data-cell="0-3"]')!);
	expect(readout()).toHaveTextContent("1 min · 1 stream · < 1% of your listening");
	await user.click(container.querySelector('[data-cell="0-12"]')!);
	expect(readout()).toHaveTextContent("5 min · 1 stream · 2% of your listening");
});

it("says an hour with little listening over many weeks in words", () => {
	const monday = (week: number) => new Date(2026, 0, 5 + week * 7, 9, 30).getTime();
	const ds = datasetOf([0, 1, 9].map((week) => ({ ts: monday(week), ms: 60_000, track: "Song", artist: "A" })));
	const { container } = renderWithProviders(<WeekHeatmap detail={heatmapDetail(ds)} label="When you listen" />);
	expect(container.querySelector('[data-cell="0-9"]')).toHaveAttribute("data-tip", expect.stringMatching(/, under a minute a week$/));
});
