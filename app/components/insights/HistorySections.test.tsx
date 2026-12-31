import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { records } from "../../analytics/history";
import { emptyDataset } from "../../history/dataset";
import { DatasetBuilder } from "../../history/datasetBuilder";
import { renderWithProviders } from "../testUtils";
import { DiscoverySection, RecordsSection, YearsSection } from "./HistorySections";

const month = (m: number) => new Date(2026, m, 1).getTime();

describe("<RecordsSection />", () => {
	it("shows the cover of the song played most in a day", () => {
		const b = new DatasetBuilder(emptyDataset("me"));
		const play = { ms: 200_000, artist: "Mara Vale", album: "Tides", uri: null, flags: 0, platform: null, country: null };
		b.add({ ...play, ts: month(10), track: "Undertow" });
		for (const i of [1, 2]) b.add({ ...play, ts: month(11) + i * 3_600_000, track: "Harbour", image: "https://i.scdn.co/image/tides" });
		const ds = b.finish();
		const { container } = renderWithProviders(<RecordsSection data={{ records: records(ds) }} ds={ds} open={vi.fn()} />);
		expect(screen.getByText("Harbour · Mara Vale")).toBeInTheDocument();
		expect(container.querySelector("img")).toHaveAttribute("src", "https://i.scdn.co/image/tides");
	});
});

describe("<YearsSection />", () => {
	it("gives every year's time in hours when the longest took days", () => {
		const hour = 3_600_000;
		const years = [
			{ year: 2024, ms: 40 * hour + 300_000, plays: 700 },
			{ year: 2025, ms: 134 * hour, plays: 2_400 },
		];
		renderWithProviders(<YearsSection data={{ years }} podcastMs={0} />);
		const rows = within(screen.getByRole("list", { name: "Listening per year" })).getAllByRole("listitem");
		expect(rows.map((r) => r.textContent)).toEqual([expect.stringContaining("134 h"), expect.stringContaining("40 h")]);
		expect(rows[0]).not.toHaveTextContent(/\d d/);
	});
});

describe("<DiscoverySection />", () => {
	it("says so when no month of the period brought a new artist, rather than charting zeros", () => {
		render(
			<DiscoverySection
				now={month(11)}
				data={{
					discovery: [
						{ t: month(10), newArtists: 0, newTracks: 0 },
						{ t: month(11), newArtists: 0, newTracks: 2 },
					],
				}}
			/>,
		);
		expect(screen.getByText("No new artists in this period.")).toBeInTheDocument();
		expect(screen.queryByRole("img", { name: /^New artists per month/ })).toBeNull();
	});

	it("doesn't say the period had none when only its latest months, the ones shown, had none", () => {
		const points = Array.from({ length: 30 }, (_, i) => ({
			t: new Date(2024, i, 1).getTime(),
			newArtists: i === 0 ? 3 : 0,
			newTracks: 0,
		}));
		render(<DiscoverySection data={{ discovery: points }} now={month(11)} />);
		expect(screen.getByText("The last 24 months of the period")).toBeInTheDocument();
		expect(screen.getByText("No new artists in these months.")).toBeInTheDocument();
	});

	it("charts every month of the period once one has a new artist", () => {
		render(
			<DiscoverySection
				now={month(11)}
				data={{
					discovery: [
						{ t: month(10), newArtists: 0, newTracks: 0 },
						{ t: month(11), newArtists: 1, newTracks: 3 },
					],
				}}
			/>,
		);
		expect(
			screen.getByRole("img", { name: /^New artists per month\. Highest: Dec ’26 with 1 new artist\./ }),
		).toBeInTheDocument();
	});
});
