import { screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import * as H from "../../analytics/history";
import { emptyDataset } from "../../history/dataset";
import { DatasetBuilder } from "../../history/datasetBuilder";
import { generateDemoDataset } from "../../history/demo";
import { useHistory } from "../../history/store";
import { setSections } from "../../settings/pageOptions";
import { drawAtOnce, renderWithProviders } from "../testUtils";
import { HistoryInsights } from "./HistoryInsights";

vi.mock("../../analytics/history", { spy: true });

it("works nothing out for the sections you've hidden", () => {
	setSections("insights", { order: [], hidden: ["records", "discovery", "years"] });
	renderWithProviders(<HistoryInsights ds={generateDemoDataset()} />);
	expect(screen.getByRole("region", { name: "Listening habits" })).toBeVisible();
	for (const hidden of ["records", "discovery", "years"] as const) expect(H[hidden], hidden).not.toHaveBeenCalled();
});

it("explains the calendar's colours whatever the accent", () => {
	renderWithProviders(<HistoryInsights ds={generateDemoDataset()} />);
	const calendar = screen.getByRole("region", { name: "Listening calendar" });
	expect(calendar).toHaveTextContent("A stronger colour means more listening");
	expect(calendar).not.toHaveTextContent(/green/i);
});

it("keeps the figures it has, marked busy, while those with a play just saved are worked out", async () => {
	const b = new DatasetBuilder(emptyDataset("demo"));
	const play = { ms: 200_000, track: "Halo", artist: "Mara Vale", album: "LP", uri: null, flags: 0, platform: null, country: null };
	b.add({ ...play, ts: Date.now() - 7_200_000 });
	const before = b.finish();
	useHistory.setState({ owner: "demo", status: "ready", dataset: before });
	const Page = () => <HistoryInsights ds={useHistory((s) => s.dataset)!} />;
	const { container } = renderWithProviders(<Page />);
	const more = new DatasetBuilder(before);
	more.add({ ...play, track: "Tide", ts: Date.now() - 3_600_000 });
	drawAtOnce(() => useHistory.setState({ dataset: more.finish() }));
	expect(container.querySelector("[aria-busy=true]")).not.toBeNull();
	expect(screen.queryByText("Tide")).toBeNull();
	expect((await screen.findAllByText("Tide"))[0]).toBeVisible();
	expect(container.querySelector("[aria-busy=true]")).toBeNull();
});
