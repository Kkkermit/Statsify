import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, describe, expect, it } from "vitest";
import { dialogs } from "../../routes";
import { Dialog } from "../ui/Dialog";
import { ContextMenuLayer } from "./ContextMenuLayer";

function setup() {
	render(
		<>
			<button type="button">Before</button>
			<ContextMenuLayer />
		</>,
	);
	const before = screen.getByRole("button", { name: "Before" });
	before.focus();
	fireEvent.contextMenu(document.body, { clientX: 40, clientY: 40 });
	return before;
}

describe("<ContextMenuLayer />", () => {
	beforeAll(() => dialogs.contextMenu());

	it("takes focus when it opens and gives it back on Escape", async () => {
		const user = userEvent.setup();
		const before = setup();
		const menu = screen.getByRole("menu", { name: "Menu" });
		expect(menu).toContainElement(document.activeElement as HTMLElement);

		await user.keyboard("{Escape}");
		expect(screen.queryByRole("menu")).toBeNull();
		expect(before).toHaveFocus();
	});

	it("gives focus back when Tab closes it", async () => {
		const user = userEvent.setup();
		const before = setup();
		await user.keyboard("{Tab}");
		expect(screen.queryByRole("menu")).toBeNull();
		expect(before).toHaveFocus();
	});

	it("opens inside a modal dialog, where it can be seen and used, not under it", () => {
		render(
			<>
				<Dialog open onClose={() => undefined} title="Keyboard shortcuts">
					<p>Play / pause</p>
				</Dialog>
				<ContextMenuLayer />
			</>,
		);
		const dialog = screen.getByRole("dialog", { name: "Keyboard shortcuts" });
		fireEvent.contextMenu(screen.getByText("Play / pause"), { clientX: 40, clientY: 40 });
		// The rest of the page is inert under a modal dialog.
		expect(dialog).toContainElement(screen.getByRole("menu", { name: "Menu" }));
		expect(screen.getByRole("menu", { name: "Menu" })).toContainElement(document.activeElement as HTMLElement);
	});

	it("stays open for a scroll that happened before it opened, and closes on a later one", async () => {
		setup();
		// Scroll events come with the next frame: this one is from before the right-click.
		fireEvent.scroll(document);
		expect(screen.getByRole("menu", { name: "Menu" })).toBeInTheDocument();
		await act(() => new Promise<void>((done) => requestAnimationFrame(() => done())));
		fireEvent.scroll(document);
		expect(screen.queryByRole("menu")).toBeNull();
	});

	it("leaves the browser's menu alone in text fields", () => {
		render(
			<>
				<input aria-label="Field" />
				<ContextMenuLayer />
			</>,
		);
		fireEvent.contextMenu(screen.getByRole("textbox", { name: "Field" }));
		expect(screen.queryByRole("menu")).toBeNull();
	});
});
