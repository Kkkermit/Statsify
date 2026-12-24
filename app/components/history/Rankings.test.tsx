import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { DatasetBuilder, emptyDataset } from "../../history/dataset";
import { renderWithProviders } from "../testUtils";
import { Rankings } from "./Rankings";

const NOW = Date.UTC(2024, 0, 10);

describe("<Rankings />", () => {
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
	});
});
