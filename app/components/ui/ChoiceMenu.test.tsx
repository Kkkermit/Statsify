import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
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
