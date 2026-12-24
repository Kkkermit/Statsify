import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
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
