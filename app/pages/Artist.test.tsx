import { screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithProviders } from "../components/testUtils";
import { useHistory } from "../history/store";
import { enterDemo, signOut } from "../spotify/auth";
import { demoCatalog } from "../spotify/demo/data";
import Artist from "./Artist";

const artist = demoCatalog().artists[0] as { id: string; name: string };
const open = () => renderWithProviders(<Artist />, { route: `/artist/${artist.id}`, path: "/artist/:id" });
const loaded = () => screen.findByRole("heading", { level: 1, name: artist.name });

beforeEach(() => enterDemo());
afterEach(() => {
	useHistory.getState().reset();
	signOut();
	vi.restoreAllMocks();
});

describe("your listening on an artist's page", () => {
	it("suggests an import only once the history has opened and is empty", async () => {
		useHistory.setState({ owner: "demo", status: "loading", dataset: null });
		const page = open();
		await loaded();
		expect(screen.getByRole("status", { name: "Loading your history with this artist" })).toBeInTheDocument();
		expect(screen.queryByRole("link", { name: "Import history" })).toBeNull();
		page.unmount();

		useHistory.setState({ status: "ready" });
		open();
		await loaded();
		expect(screen.getByRole("link", { name: "Import history" })).toBeInTheDocument();
	});

	it("says when the history couldn't be opened, rather than suggesting an import", async () => {
		useHistory.setState({ owner: "demo", status: "ready", dataset: null, storageError: "The database is locked." });
		open();
		await loaded();
		expect(screen.getByRole("alert")).toHaveTextContent("The database is locked.");
		expect(screen.queryByRole("link", { name: "Import history" })).toBeNull();
	});
});
