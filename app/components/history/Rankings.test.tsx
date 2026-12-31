import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { emptyDataset } from "../../history/dataset";
import { DatasetBuilder } from "../../history/datasetBuilder";
import { renderWithProviders } from "../testUtils";
import { Rankings } from "./Rankings";

const NOW = Date.UTC(2024, 0, 10);

/** Plays of five minutes each, as many as add up to `hours`. */
function hoursOf(b: DatasetBuilder, track: string, hours: number) {
	for (let i = 0; i < hours * 12; i++)
		b.add({ ts: NOW - i * 300_000, ms: 300_000, track, artist: "Mara Vale", album: "LP", uri: null, flags: 0, platform: null, country: null });
}

describe("<Rankings />", () => {
	it("gives every song's time in hours when the longest took days", () => {
		const b = new DatasetBuilder(emptyDataset("me"));
		hoursOf(b, "Undertow", 50);
		hoursOf(b, "Harbour", 40.5);
		hoursOf(b, "Ember", 0.5);
		renderWithProviders(<Rankings ds={b.finish()} range={{}} rangeLabel="All time" now={NOW} />);
		const times = screen.getAllByRole("button", { name: /Show details$/ }).map((r) => /streams, (.*?),/.exec(r.getAttribute("aria-label") ?? "")?.[1]);
		expect(times).toEqual(["50 h", "41 h", "0.5 h"]);
	});

	it("starts from the most played on All time, whatever Streams is sorted by", async () => {
		const b = new DatasetBuilder(emptyDataset("me"));
		hoursOf(b, "Undertow", 2);
		hoursOf(b, "Harbour", 1);
		const ds = b.finish();
		const user = userEvent.setup();
		const songs = () => screen.getAllByRole("button", { name: /Show details$/ }).map((r) => r.getAttribute("aria-label")?.split(",")[0]);
		const streams = renderWithProviders(<Rankings ds={ds} range={{}} rangeLabel="All time" now={NOW} />);
		await user.selectOptions(screen.getByRole("combobox", { name: "Sort by" }), "Fewest streams");
		expect(songs()).toEqual(["Harbour", "Undertow"]);
		streams.unmount();

		const allTime = renderWithProviders(<Rankings ds={ds} range={{}} rangeLabel="All time" now={NOW} fixedKind="track" />);
		expect(songs()).toEqual(["Undertow", "Harbour"]);
		await user.selectOptions(screen.getByRole("combobox", { name: "Sort by" }), "Name A–Z");
		expect(songs()).toEqual(["Harbour", "Undertow"]);
		allTime.unmount();

		renderWithProviders(<Rankings ds={ds} range={{}} rangeLabel="All time" now={NOW} />);
		expect(screen.getByRole("combobox", { name: "Sort by" })).toHaveValue("streams-asc");
	});

	it("finds names with accents typed without them, and the other way round", async () => {
		const b = new DatasetBuilder(emptyDataset("me"));
		for (const [i, name] of ["Déjà Vu", "Smorgasbord", "Halo"].entries())
			b.add({
				ts: NOW - i * 3_600_000,
				ms: 200_000,
				track: name,
				artist: `Artist ${i}`,
				album: "LP",
				uri: null,
				flags: 0,
				platform: null,
				country: null,
			});
		const user = userEvent.setup();
		renderWithProviders(<Rankings ds={b.finish()} range={{}} rangeLabel="All time" now={NOW} />);
		const filter = screen.getByRole("searchbox", { name: "Filter songs" });
		const rows = () =>
			screen.getAllByRole("button", { name: /Show details$/ }).map((r) => r.getAttribute("aria-label")?.split(",")[0]);

		await user.type(filter, "deja vu");
		expect(rows()).toEqual(["Déjà Vu"]);
		await user.clear(filter);
		await user.type(filter, "Smörgås");
		expect(rows()).toEqual(["Smorgasbord"]);
		await user.click(screen.getByRole("button", { name: "Clear filter" }));
		expect(filter).toHaveValue("");
		expect(filter).toHaveFocus();
	});

	it("stays opened out while its period moves on with the clock", async () => {
		const b = new DatasetBuilder(emptyDataset("me"));
		for (let i = 0; i < 30; i++)
			b.add({ ts: NOW - i * 3_600_000, ms: 200_000, track: `Song ${i}`, artist: "Mara Vale", album: "LP", uri: null, flags: 0, platform: null, country: null });
		const ds = b.finish();
		const DAY = 86_400_000;
		// The parent passes a new period every minute; the button stands in for the clock.
		function Page() {
			const [now, setNow] = useState(NOW);
			return (
				<>
					<button type="button" onClick={() => setNow((n) => n + 60_000)}>
						A minute
					</button>
					<Rankings ds={ds} range={{ from: now - 7 * DAY, to: now + 1 }} rangeLabel="Past week" now={now} />
				</>
			);
		}
		const user = userEvent.setup();
		renderWithProviders(<Page />);
		const rows = () => screen.getAllByRole("button", { name: /Show details$/ }).length;
		const first = rows();
		await user.click(screen.getByRole("button", { name: /^Show more/ }));
		expect(rows()).toBeGreaterThan(first);
		await user.click(screen.getByRole("button", { name: "A minute" }));
		expect(rows()).toBeGreaterThan(first);
	});
});
