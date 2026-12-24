import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, useNavigate } from "react-router";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { renderWithProviders } from "../components/testUtils";
import { useShelfStore } from "../library/shelf";
import { enterDemo, signOut } from "../spotify/auth";
import Library from "./Library";

function Back() {
	const navigate = useNavigate();
	return <button onClick={() => void navigate(-1)}>Back</button>;
}

beforeEach(() => enterDemo());
afterEach(() => signOut());

describe("Library", () => {
	it("opens the tab named in the address", () => {
		renderWithProviders(<Library />, { route: "/library?tab=albums" });
		expect(screen.getByRole("radio", { name: "Albums" })).toHaveAttribute("aria-checked", "true");
	});

	it("shows its search and order again on coming back, and searches a folder opened from it afresh", async () => {
		const user = userEvent.setup();
		renderWithProviders(
			<>
				<Library />
				<Link to="/library?folder=f1">A folder</Link>
				<Back />
			</>,
			{ route: "/library" },
		);
		const search = () => screen.findByRole("searchbox", { name: "Filter playlists" });
		await user.type(await search(), "focus");
		await user.click(screen.getByRole("radio", { name: "A–Z" }));
		await user.click(screen.getByRole("link", { name: "A folder" }));
		expect(await search()).toHaveValue("");
		expect(screen.getByRole("radio", { name: "A–Z" })).toHaveAttribute("aria-checked", "true");
		await user.click(screen.getByRole("button", { name: "Back" }));
		expect(await search()).toHaveValue("focus");
	});

	it("puts focus on a folder's heading as it opens, and back on the page's on leaving it, but not off a tab", async () => {
		useShelfStore.getState().createFolder("demo", "Late nights");
		const user = userEvent.setup();
		renderWithProviders(
			<main>
				<Library />
			</main>,
			{ route: "/library" },
		);
		await user.click(await screen.findByRole("link", { name: /Late nights/ }));
		expect(await screen.findByRole("heading", { level: 2, name: "Late nights" })).toHaveFocus();
		await user.click(screen.getByRole("link", { name: "All playlists" }));
		expect(screen.getByRole("heading", { level: 1, name: "Library" })).toHaveFocus();

		await user.click(await screen.findByRole("link", { name: /Late nights/ }));
		await user.click(screen.getByRole("radio", { name: "Albums" }));
		expect(screen.getByRole("radio", { name: "Albums" })).toHaveFocus();
	});

	it("falls back to playlists for an unknown tab, so the tabs stay reachable by keyboard", () => {
		renderWithProviders(<Library />, { route: "/library?tab=podcasts" });
		const playlists = screen.getByRole("radio", { name: "Playlists" });
		expect(playlists).toHaveAttribute("aria-checked", "true");
		expect(playlists).toHaveAttribute("tabindex", "0");
	});
});
