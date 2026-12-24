import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { ChoiceMenu } from "./ChoiceMenu";
import { Menu, type MenuItem } from "./Menu";

function ViewOptions({ onAction = () => undefined }: { onAction?: () => void }) {
	const [view, setView] = useState<"grid" | "list">("grid");
	const [album, setAlbum] = useState(true);
	const items: MenuItem[] = [
		{ label: "Grid", kind: "radio", group: "View", checked: view === "grid", onSelect: () => setView("grid") },
		{ label: "List", kind: "radio", group: "View", checked: view === "list", onSelect: () => setView("list") },
		{ label: "Album", kind: "checkbox", group: "Columns", checked: album, onSelect: () => setAlbum(!album) },
		{ label: "Reset", onSelect: onAction },
	];
	return <ChoiceMenu label="View options" items={items} />;
}

describe("<ChoiceMenu />", () => {
	it("reads radio and checkbox items with their state, in labelled groups", async () => {
		const user = userEvent.setup();
		render(<ViewOptions />);
		await user.click(screen.getByRole("button", { name: "View options" }));
		const menu = screen.getByRole("menu", { name: "View options" });
		const view = within(menu).getByRole("group", { name: "View" });
		expect(within(view).getByRole("menuitemradio", { name: "Grid" })).toHaveAttribute("aria-checked", "true");
		expect(within(view).getByRole("menuitemradio", { name: "List" })).toHaveAttribute("aria-checked", "false");
		const columns = within(menu).getByRole("group", { name: "Columns" });
		expect(within(columns).getByRole("menuitemcheckbox", { name: "Album" })).toHaveAttribute("aria-checked", "true");
		// A plain action stays a plain menu item, with no state, set apart from the groups.
		expect(within(menu).getByRole("menuitem", { name: "Reset" })).not.toHaveAttribute("aria-checked");
		expect(within(menu).getByRole("separator")).toBeInTheDocument();
	});

	it("moves through every kind of item with the arrow keys, and picks with Enter (closing, focus back on the button)", async () => {
		const user = userEvent.setup();
		render(<ViewOptions />);
		const button = screen.getByRole("button", { name: "View options" });
		await user.click(button);
		expect(screen.getByRole("menuitemradio", { name: "Grid" })).toHaveFocus();
		await user.keyboard("{ArrowDown}");
		expect(screen.getByRole("menuitemradio", { name: "List" })).toHaveFocus();
		await user.keyboard("{ArrowDown}");
		expect(screen.getByRole("menuitemcheckbox", { name: "Album" })).toHaveFocus();
		await user.keyboard("{End}");
		expect(screen.getByRole("menuitem", { name: "Reset" })).toHaveFocus();
		await user.keyboard("{Home}{ArrowDown}{Enter}");
		expect(screen.queryByRole("menu")).not.toBeInTheDocument();
		expect(button).toHaveFocus();
		await user.click(button);
		expect(screen.getByRole("menuitemradio", { name: "List" })).toHaveAttribute("aria-checked", "true");
		expect(screen.getByRole("menuitemradio", { name: "Grid" })).toHaveAttribute("aria-checked", "false");
		await user.click(screen.getByRole("menuitemcheckbox", { name: "Album" }));
		await user.click(button);
		expect(screen.getByRole("menuitemcheckbox", { name: "Album" })).toHaveAttribute("aria-checked", "false");
	});

	it("draws every item as an action in a plain Menu", async () => {
		const user = userEvent.setup();
		render(
			<Menu
				label="Actions"
				items={[{ label: "Grid", kind: "radio", checked: true, group: "View", onSelect: () => undefined }]}
			/>,
		);
		await user.click(screen.getByRole("button", { name: "Actions" }));
		expect(screen.getByRole("menuitem", { name: "Grid" })).not.toHaveAttribute("aria-checked");
		expect(screen.queryByRole("group")).not.toBeInTheDocument();
	});
});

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
});

describe("<Menu />", () => {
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
});
