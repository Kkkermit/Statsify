import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DiscoverySection } from "./HistorySections";

const month = (m: number) => new Date(2026, m, 1).getTime();

describe("<DiscoverySection />", () => {
	it("says so when no month of the period brought a new artist, rather than charting zeros", () => {
		render(
			<DiscoverySection
				points={[
					{ t: month(10), newArtists: 0, newTracks: 0 },
					{ t: month(11), newArtists: 0, newTracks: 2 },
				]}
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
		render(<DiscoverySection points={points} />);
		expect(screen.getByText("The last 24 months of the period")).toBeInTheDocument();
		expect(screen.getByText("No new artists in these months.")).toBeInTheDocument();
	});

	it("charts every month of the period once one has a new artist", () => {
		render(
			<DiscoverySection
				points={[
					{ t: month(10), newArtists: 0, newTracks: 0 },
					{ t: month(11), newArtists: 1, newTracks: 3 },
				]}
			/>,
		);
		expect(
			screen.getByRole("img", { name: /^New artists per month\. Highest: Dec ’26 with 1 new artist\./ }),
		).toBeInTheDocument();
	});
});
