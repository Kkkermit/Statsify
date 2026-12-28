import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Menu } from "./Menu";

describe("<Menu />", () => {
	it("can still be closed with Esc when every item is disabled", async () => {
		const user = userEvent.setup();
		const onSelect = vi.fn();
		render(<Menu label="Add widget" items={[{ label: "Now playing", disabled: true, onSelect }]} />);
		const button = screen.getByRole("button", { name: "Add widget" });
		await user.click(button);
		expect(screen.getByRole("menu")).toHaveFocus();
		await user.keyboard("{Escape}");
		expect(screen.queryByRole("menu")).not.toBeInTheDocument();
		expect(button).toHaveFocus();
		expect(onSelect).not.toHaveBeenCalled();
	});

	it("passes a description and key shortcuts on to its button", () => {
		render(
			<>
				<p id="hint">Press Alt with an arrow to move.</p>
				<Menu
					label="Options for Top tracks"
					items={[]}
					buttonProps={{ "aria-describedby": "hint", "aria-keyshortcuts": "Alt+ArrowUp Alt+ArrowDown" }}
				/>
			</>,
		);
		const button = screen.getByRole("button", { name: "Options for Top tracks" });
		expect(button).toHaveAccessibleDescription("Press Alt with an arrow to move.");
		expect(button).toHaveAttribute("aria-keyshortcuts", "Alt+ArrowUp Alt+ArrowDown");
	});

	const page = () => (
		<>
			<h1 tabIndex={-1}>Another page</h1>
			<Menu label="Account" items={[{ label: "Settings", onSelect: () => undefined }]} />
		</>
	);

	it("closes when focus moves elsewhere on the page, where it would no longer hear Esc", async () => {
		const user = userEvent.setup();
		render(page());
		await user.click(screen.getByRole("button", { name: "Account" }));
		expect(screen.getByRole("menuitem", { name: "Settings" })).toHaveFocus();
		act(() => screen.getByRole("heading", { name: "Another page" }).focus());
		expect(screen.queryByRole("menu")).not.toBeInTheDocument();
		expect(screen.getByRole("heading", { name: "Another page" })).toHaveFocus();
	});

	it("stays open when focus leaves for another window", async () => {
		const user = userEvent.setup();
		render(page());
		await user.click(screen.getByRole("button", { name: "Account" }));
		act(() => screen.getByRole("menuitem", { name: "Settings" }).blur());
		expect(screen.getByRole("menu")).toBeInTheDocument();
	});

	it("keeps the focus when the item that has it changes, as an account's name arriving does", async () => {
		const user = userEvent.setup();
		const menu = (name: string) => <Menu label="Account" items={[{ label: name, onSelect: () => undefined }, { label: "Sign out", onSelect: () => undefined }]} />;
		const { rerender } = render(menu("Signed in"));
		await user.click(screen.getByRole("button", { name: "Account" }));
		rerender(menu("Signed in as Ana"));
		expect(screen.getByRole("menuitem", { name: "Signed in as Ana" })).toHaveFocus();
		await user.keyboard("{ArrowDown}");
		expect(screen.getByRole("menuitem", { name: "Sign out" })).toHaveFocus();
		await user.keyboard("{Escape}");
		expect(screen.queryByRole("menu")).not.toBeInTheDocument();
	});

	it("closes with Esc while its button has the focus, after a press let go elsewhere", async () => {
		const user = userEvent.setup();
		render(page());
		const button = screen.getByRole("button", { name: "Account" });
		await user.click(button);
		act(() => button.focus());
		expect(screen.getByRole("menu")).toBeInTheDocument();
		await user.keyboard("{Escape}");
		expect(screen.queryByRole("menu")).not.toBeInTheDocument();
		expect(button).toHaveFocus();
	});
});
