import { screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { emptyDataset } from "../../history/dataset";
import { DatasetBuilder } from "../../history/datasetBuilder";
import { formatTime } from "../../lib/format";
import { renderWithProviders } from "../testUtils";
import { PlayLog } from "./PlayLog";

it("gives every play its clock time, under the day it was played", () => {
	const at = (day: number, hour: number, minute = 0) => new Date(2024, 0, day, hour, minute).getTime();
	const b = new DatasetBuilder(emptyDataset("me"));
	const plays: [string, number][] = [
		["Ember", at(2, 23, 59)],
		["Harbour", at(9, 23, 50)],
		["Undertow", at(10, 0, 5)],
		["Halo", at(10, 11, 55)],
	];
	for (const [track, ts] of plays)
		b.add({
			ts,
			ms: 200_000,
			track,
			artist: "Mara Vale",
			album: "LP",
			uri: null,
			flags: 0,
			platform: null,
			country: null,
		});
	const window = { from: at(1, 0), to: at(11, 0) };
	renderWithProviders(
		<PlayLog ds={b.finish()} window={window} range={window} rangeLabel="All time" now={at(10, 12)} />,
	);

	const log = screen.getByRole("region", { name: "Every play" });
	const days = within(log)
		.getAllByRole("heading", { level: 4 })
		.map((h) => h.textContent);
	expect(days).toEqual(["Today", "Yesterday", expect.stringMatching(/2.*2024/)]);
	const today = within(within(log).getByRole("list", { name: "Today" })).getAllByRole("listitem");
	expect(today.map((row) => row.textContent)).toEqual([
		expect.stringMatching(new RegExp(`^Halo.*${formatTime(at(10, 11, 55))}$`)),
		expect.stringMatching(new RegExp(`^Undertow.*${formatTime(at(10, 0, 5))}$`)),
	]);
	expect(log).not.toHaveTextContent(/ago/);
});
