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
		// Esc: the browser sends cancel, then closes the dialog and reports the close later.
		const cancel = new Event("cancel", { cancelable: true });
		fireEvent(dialog, cancel);
		expect(onClose).toHaveBeenCalledTimes(1);
		// The app closes it (its open state follows at once): the browser's own close doesn't run.
		expect(cancel.defaultPrevented).toBe(true);
	});

	it("stays open when a press that began inside ends on the backdrop (selecting text by dragging)", () => {
		const onClose = vi.fn();
		render(<Example onClose={onClose} />);
		const dialog = screen.getByRole("dialog", { name: "New folder" });
		// The browser sends the click to the nearest element both ends share: the dialog itself.
		fireEvent.pointerDown(screen.getByRole("textbox", { name: "Name" }));
		fireEvent.click(dialog);
		expect(onClose).not.toHaveBeenCalled();
		// The next genuine backdrop click still closes it.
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
			// A press of its own works, and so do quick ones after it.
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
		expect(screen.getByRole("button", { name: "Close" })).toHaveClass("shrink-0");
		expect(screen.getByRole("heading").parentElement).toHaveClass("min-w-0");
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
		// A modal dialog is in the top layer: a tip anywhere else would be hidden beneath it.
		expect(dialog).toContainElement(screen.getByRole("tooltip", { hidden: true }));

		// A control on the page itself keeps its tip on the page.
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
