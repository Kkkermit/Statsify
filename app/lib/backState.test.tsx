import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, MemoryRouter, useNavigate } from "react-router";
import { expect, it } from "vitest";
import { enterDemo, signOut } from "../spotify/auth";
import { useBackState } from "./backState";

function Filter() {
	const [text, setText] = useBackState("filter", "");
	return <input aria-label="Filter" value={text} onChange={(e) => setText(e.target.value)} />;
}
/** The page of the visit's first history entry, as Back shows it. */
const open = () => {
	cleanup();
	render(<Filter />, { wrapper: MemoryRouter });
	return screen.getByRole("textbox", { name: "Filter" });
};

it("shows a page as it was left, but not to the next account", async () => {
	act(enterDemo);
	await userEvent.type(open(), "Abba");
	expect(open()).toHaveValue("Abba");
	act(() => signOut());
	expect(open()).toHaveValue("");
});

it("comes back with the visit it was chosen on when Back leads to the page already on screen", async () => {
	function Chart() {
		const navigate = useNavigate();
		return (
			<>
				<Filter />
				<Link to="/artists">Artists</Link>
				<button onClick={() => void navigate(-1)}>Back</button>
				<button onClick={() => void navigate(1)}>Forward</button>
			</>
		);
	}
	render(<Chart />, { wrapper: MemoryRouter });
	const filter = screen.getByRole("textbox", { name: "Filter" });
	await userEvent.type(filter, "a");
	await userEvent.click(screen.getByRole("link", { name: "Artists" }));
	expect(filter).toHaveValue("a");
	await userEvent.type(filter, "b");
	await userEvent.click(screen.getByRole("button", { name: "Back" }));
	expect(filter).toHaveValue("a");
	await userEvent.click(screen.getByRole("button", { name: "Forward" }));
	expect(filter).toHaveValue("ab");
});
