import { screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { calendarDays } from "../../analytics/history";
import { datasetOf } from "../../history/dataset.testdata";
import { renderWithProviders } from "../testUtils";
import { CalendarHeatmap } from "./Heatmaps";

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
		["Wed, Dec 28, 2011", "3 min · 1 play"],
		["Thu, Dec 29, 2011", "No listening"],
		["Sat, Dec 31, 2011", "3 min · 1 play"],
	]);
	expect(screen.getByText(/with listening/)).toHaveTextContent("2 of 3 days with listening");
});
