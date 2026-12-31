import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { entityRows, sortEntities } from "../../analytics/entities";
import { emptyDataset, type Dataset } from "../../history/dataset";
import { datasetOf } from "../../history/dataset.testdata";
import { DatasetBuilder } from "../../history/datasetBuilder";
import { generateDemoDataset } from "../../history/demo";
import { useHistory } from "../../history/store";
import { enterDemo, signOut } from "../../spotify/auth";
import { renderWithProviders } from "../testUtils";
import { EntitySheet } from "./EntitySheet";
import { openEntity, useEntitySheet } from "./sheetStore";

let ds: Dataset;
beforeEach(() => {
	enterDemo();
	ds = generateDemoDataset();
	useHistory.setState({ owner: "demo", status: "ready", dataset: ds, storageError: null });
});
afterEach(() => {
	useEntitySheet.getState().close();
	useHistory.getState().reset();
	signOut();
});

describe("<EntitySheet />", () => {
	it("moves focus to the new title when you open a song from inside the sheet, and again on Back", async () => {
		const user = userEvent.setup();
		const artist = sortEntities(entityRows(ds, "artist"), "streams")[0];
		renderWithProviders(<EntitySheet />);
		act(() => openEntity({ ref: artist.ref }));

		expect(await screen.findByRole("heading", { level: 2, name: artist.name })).toBeInTheDocument();
		const firstSong = within(screen.getByRole("list", { name: "Top songs" })).getAllByRole("button")[0];
		await user.click(firstSong);

		const songTitle = screen.getByRole("heading", { level: 2 });
		expect(songTitle).not.toHaveTextContent(artist.name);
		expect(songTitle).toHaveFocus();

		await user.click(screen.getByRole("button", { name: "Back" }));
		expect(screen.getByRole("heading", { level: 2, name: artist.name })).toHaveFocus();
	});

	it("says a song only ever skipped had under a minute of listening, not 0 minutes", async () => {
		const skipped = entityRows(ds, "track").find((r) => r.ms > 0 && r.ms < 30_000);
		expect(skipped).toBeDefined();
		renderWithProviders(<EntitySheet />);
		act(() => openEntity({ ref: skipped!.ref }));
		const stats = await screen.findByRole("region", { name: "All-time stats" });
		expect(stats).toHaveTextContent(/Listening time\s*< 1 min\s*< 1 minute/);
		expect(stats).not.toHaveTextContent("0 minutes");
	});

	it("says a song wasn't played in the period it was opened from, with the period's own name", async () => {
		const song = sortEntities(entityRows(ds, "track"), "streams")[0];
		renderWithProviders(<EntitySheet />);
		act(() => openEntity({ ref: song.ref, range: { from: 0, to: 1 }, rangeLabel: "Jan 6, 2025 – Jan 9, 2025" }));
		expect(await screen.findByText(/not played\. The figures below are for all time\./)).toHaveTextContent(
			"Jan 6, 2025 – Jan 9, 2025: not played.",
		);
	});

	it("doesn't say a song wasn't played when opened from all time, a period without bounds", async () => {
		const song = sortEntities(entityRows(ds, "track"), "streams")[0];
		renderWithProviders(<EntitySheet />);
		act(() => openEntity({ ref: song.ref, range: {}, rangeLabel: "All time" }));
		expect(await screen.findByRole("region", { name: "All-time stats" })).toBeInTheDocument();
		expect(screen.queryByText(/not played/)).toBeNull();
	});

	it("leaves focus to the dialog when it first opens", async () => {
		const artist = sortEntities(entityRows(ds, "artist"), "streams")[0];
		renderWithProviders(<EntitySheet />);
		act(() => openEntity({ ref: artist.ref }));
		expect(await screen.findByRole("heading", { level: 2, name: artist.name })).not.toHaveFocus();
	});

	it("leads to a search for a song named without its link, as Account data names them", async () => {
		const b = new DatasetBuilder(emptyDataset("demo"));
		b.add({ ts: Date.UTC(2025, 5, 1), ms: 200_000, track: "Tide & Moon", artist: "Mara Vale", album: "", uri: null, flags: 0, platform: null, country: null });
		useHistory.setState({ dataset: b.finish() });
		renderWithProviders(<EntitySheet />);
		act(() => openEntity({ ref: { kind: "track", track: 0 } }));
		const link = await screen.findByRole("link", { name: "Find on Spotify" });
		expect(link).toHaveAttribute("href", "/search?q=Tide%20%26%20Moon%20Mara%20Vale");
		expect(screen.queryByRole("button", { name: "Play" })).toBeNull();
	});

	it("ranks the only song of a history among one song", async () => {
		useHistory.setState({ dataset: datasetOf([{ ts: Date.UTC(2025, 5, 1), ms: 200_000, track: "Tide", artist: "Mara Vale" }]) });
		renderWithProviders(<EntitySheet />);
		act(() => openEntity({ ref: { kind: "track", track: 0 } }));
		expect(await screen.findByRole("region", { name: "All-time stats" })).toHaveTextContent(/Rank by streams\s*#1\s*of 1 song(?!s)/);
	});
});
