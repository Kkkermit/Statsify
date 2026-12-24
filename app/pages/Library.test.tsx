import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, useNavigate } from "react-router";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { renderWithProviders } from "../components/testUtils";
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

	it("falls back to playlists for an unknown tab, so the tabs stay reachable by keyboard", () => {
		renderWithProviders(<Library />, { route: "/library?tab=podcasts" });
		const playlists = screen.getByRole("radio", { name: "Playlists" });
		expect(playlists).toHaveAttribute("aria-checked", "true");
		expect(playlists).toHaveAttribute("tabindex", "0");
	});
});
