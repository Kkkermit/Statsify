import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Dialog } from "./Dialog";
import { TooltipLayer } from "./Tooltips";

function Example({ onClose }: { onClose: () => void }) {
	return (
		<Dialog open onClose={onClose} title="New folder" description="Group playlists your way.">
			<label>
				Name
				<input defaultValue="Road trip" />
			</label>
		</Dialog>
	);
}

describe("<Dialog />", () => {
	it("is announced with its title and what it says under it", () => {
		render(<Dialog open onClose={() => undefined} title="Delete it?" description="It can't be brought back.">Really</Dialog>);
		const dialog = screen.getByRole("dialog", { name: "Delete it?" });
		expect(dialog).toHaveAccessibleDescription("It can't be brought back.");
	});

	it("closes on a click on the backdrop", () => {
		const onClose = vi.fn();
		render(<Example onClose={onClose} />);
		const dialog = screen.getByRole("dialog", { name: "New folder" });
		fireEvent.pointerDown(dialog);
		fireEvent.click(dialog);
		expect(onClose).toHaveBeenCalledTimes(1);
	});

	it("says it's closing as Esc is pressed, not a moment later when the browser reports it", () => {
		const onClose = vi.fn();
		render(<Example onClose={onClose} />);
		const dialog = screen.getByRole("dialog", { name: "New folder" });
		// The browser sends cancel, then closes the dialog and reports the close later.
		const cancel = new Event("cancel", { cancelable: true });
		fireEvent(dialog, cancel);
		expect(onClose).toHaveBeenCalledTimes(1);
		// The app closes it, so the browser's own close mustn't run.
		expect(cancel.defaultPrevented).toBe(true);
	});

	it("stays open when a press that began inside ends on the backdrop (selecting text by dragging)", () => {
		const onClose = vi.fn();
		render(<Example onClose={onClose} />);
		const dialog = screen.getByRole("dialog", { name: "New folder" });
		// The browser sends the click to the nearest element both ends share, the dialog itself.
		fireEvent.pointerDown(screen.getByRole("textbox", { name: "Name" }));
		fireEvent.click(dialog);
		expect(onClose).not.toHaveBeenCalled();
		fireEvent.pointerDown(dialog);
		fireEvent.click(dialog);
		expect(onClose).toHaveBeenCalledTimes(1);
	});

	it("ignores the second click of the double-click that opened it, on its backdrop or on a control under the pointer", () => {
		for (const target of ["backdrop", "Close"]) {
			const onClose = vi.fn();
			const { unmount } = render(<Example onClose={onClose} />);
			const el = target === "Close" ? screen.getByRole("button", { name: "Close" }) : screen.getByRole("dialog", { name: "New folder" });
			fireEvent.pointerDown(el);
			fireEvent.click(el, { detail: 2 });
			expect(onClose).not.toHaveBeenCalled();
			fireEvent.pointerDown(el);
			fireEvent.click(el, { detail: 1 });
			expect(onClose).toHaveBeenCalledTimes(1);
			fireEvent.pointerDown(el);
			fireEvent.click(el, { detail: 2 });
			expect(onClose).toHaveBeenCalledTimes(2);
			unmount();
		}
	});

	it("keeps the close button whole beside a long, unbroken title", () => {
		render(
			<Dialog open onClose={() => undefined} title={"Delete " + "x".repeat(300) + "?"}>
				<p>Sure?</p>
			</Dialog>,
		);
		// Close has a corner of its own, which the title's box leaves free.
		expect(screen.getByRole("heading").parentElement).toHaveClass("pr-12");
		expect(screen.getByRole("button", { name: "Close" }).parentElement).toHaveClass("absolute", "inset-0");
	});
});

describe("tooltips in a dialog", () => {
	beforeEach(() => vi.useFakeTimers());
	afterEach(() => vi.useRealTimers());

	it("are drawn inside the open dialog, not under it", () => {
		render(
			<>
				<TooltipLayer />
				<button type="button" aria-label="Next" data-tip="Next">
					x
				</button>
				<Example onClose={() => undefined} />
			</>,
		);
		const dialog = screen.getByRole("dialog", { name: "New folder" });
		fireEvent.pointerOver(screen.getByRole("button", { name: "Close" }), { pointerType: "mouse" });
		act(() => {
			vi.advanceTimersByTime(500);
		});
		expect(dialog).toContainElement(screen.getByRole("tooltip", { hidden: true }));

		fireEvent.pointerOver(screen.getByRole("button", { name: "Next", hidden: true }), { pointerType: "mouse" });
		act(() => {
			vi.advanceTimersByTime(500);
		});
		const tip = screen.getByRole("tooltip", { hidden: true });
		expect(tip).toHaveTextContent("Next");
		expect(dialog).not.toContainElement(tip);
	});
});

describe("data-autofocus", () => {
	it("puts focus on the marked field as the dialog opens, not on Close", () => {
		function Page({ open }: { open: boolean }) {
			return (
				<Dialog open={open} onClose={() => undefined} title="New folder">
					<input aria-label="Folder name" data-autofocus />
				</Dialog>
			);
		}
		const { rerender } = render(<Page open={false} />);
		rerender(<Page open />);
		expect(screen.getByRole("textbox", { name: "Folder name" })).toHaveFocus();
	});
});
