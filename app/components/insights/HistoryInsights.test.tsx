import { screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import * as H from "../../analytics/history";
import { generateDemoDataset } from "../../history/demo";
import { setSections } from "../../settings/pageOptions";
import { renderWithProviders } from "../testUtils";
import { HistoryInsights } from "./HistoryInsights";

vi.mock("../../analytics/history", { spy: true });

it("works nothing out for the sections you've hidden", () => {
	setSections("insights", { order: [], hidden: ["records", "discovery", "years"] });
	renderWithProviders(<HistoryInsights ds={generateDemoDataset()} />);
	expect(screen.getByRole("region", { name: "Listening habits" })).toBeVisible();
	for (const hidden of ["records", "discovery", "years"] as const) expect(H[hidden], hidden).not.toHaveBeenCalled();
});
