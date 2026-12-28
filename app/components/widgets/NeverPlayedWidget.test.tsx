import { cleanup, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useAccountData } from "../../accountData/store";
import type { AccountData, Parts } from "../../accountData/types";
import { emptyDataset, type SourceKind } from "../../history/dataset";
import { DatasetBuilder } from "../../history/datasetBuilder";
import { useHistory } from "../../history/store";
import { useAuth } from "../../spotify/auth";
import { renderWithProviders } from "../testUtils";
import { NeverPlayedWidget } from "./NeverPlayedWidget";

const DAY = new Date(2026, 5, 15, 12).getTime();

function history(kind: SourceKind) {
	const b = new DatasetBuilder(emptyDataset("demo"));
	b.add({
		ts: new Date(2025, 7, 1).getTime(),
		ms: 200_000,
		track: "Undertow",
		artist: "Mara Vale",
		album: "Tides",
		uri: null,
		flags: 0,
		platform: null,
		country: null,
	});
	return { ...b.finish(), sources: [{ kind, label: "test", plays: 1, importedAt: DAY }] };
}

const saved = (...names: string[]): Partial<Parts> => ({
	library: {
		songs: names.map((name) => ({ name, artist: "Mara Vale", album: null, uri: null })),
		albums: [],
		artists: [],
		shows: [],
		episodes: [],
		hiddenSongs: [],
		hiddenArtists: [],
	},
});

function show(parts: Partial<Parts> | null, kind: SourceKind = "extended") {
	useHistory.setState({ owner: "demo", status: "ready", dataset: history(kind), storageError: null });
	const data: AccountData | null = parts && { version: 1, owner: "demo", parts, importedAt: {} };
	useAccountData.setState({ owner: "demo", data, status: "ready", error: null });
	renderWithProviders(
		<NeverPlayedWidget
			widget={{ id: "never-played", type: "never-played", width: "half", options: {} }}
			options={{}}
			day={DAY}
		/>,
	);
}

beforeEach(() => useAuth.setState({ status: "demo" }));
afterEach(() => useAuth.setState({ status: "signed-out" }));

describe("the Saved, never played widget", () => {
	it("lists the saved songs the history has never seen", async () => {
		show(saved("Undertow", "Harbour"));
		expect(await screen.findByRole("list", { name: "Saved, never played" })).toHaveTextContent("Harbour");
		expect(screen.queryByText("Undertow")).toBeNull();
		expect(screen.getByRole("link", { name: /See all/ })).toHaveAttribute("href", "/insights?tab=export");
	});

	it.each([
		["nothing was kept", null],
		["what was kept has no songs", saved()],
	])("points to Import when %s, with no link to see them all", (_, parts) => {
		show(parts);
		expect(screen.getByRole("heading", { name: "Nothing to compare yet" })).toBeInTheDocument();
		expect(screen.getByRole("link", { name: "Import" })).toHaveAttribute("href", "/import");
		expect(screen.queryByRole("link", { name: /See all/ })).toBeNull();
	});

	it("doesn't call a song never played from the plays Statsify saved itself", async () => {
		show(saved("Harbour"), "api");
		expect(await screen.findByRole("heading", { name: "Your history is missing" })).toBeInTheDocument();
		expect(screen.queryByText("Harbour")).toBeNull();
	});

	it("says how far the history it checked goes, and doesn't save a playlist as never played on a year of it", async () => {
		show(saved("Harbour"));
		// Its one play is from the August before.
		expect(await screen.findByText(/checked against your history in August 2025$/)).toBeInTheDocument();
		cleanup();
		show(saved("Harbour"), "account");
		expect(await screen.findByText(/^1 not played in August 2025/)).toBeInTheDocument();
		expect(screen.getByRole("button", { name: /^Save/ })).toHaveAttribute(
			"data-tip",
			expect.stringContaining("not played lately"),
		);
	});

	it("says so when every saved song has been played", async () => {
		show(saved("Undertow"));
		expect(await screen.findByRole("heading", { name: "You've played them all" })).toBeInTheDocument();
	});
});
