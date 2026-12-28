import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { toast, useToasts } from "../../lib/notify";
import { Dialog } from "../ui/Dialog";
import { useSettings } from "../../settings/store";
import { Toasts } from "./Overlays";
import { ShortcutsDialog } from "./ShortcutsDialog";

afterEach(() => {
	useToasts.getState().hold(false);
	useToasts.setState({ toasts: [] });
});

/** Every live region (explicit or implied by the role) that holds this element. */
function liveRegionsAround(el: Element): Element[] {
	const out: Element[] = [];
	for (let node: Element | null = el; node; node = node.parentElement) {
		if (node.hasAttribute("aria-live") || ["status", "alert", "log"].includes(node.getAttribute("role") ?? ""))
			out.push(node);
	}
	return out;
}

describe("Toasts", () => {
	it("sit in exactly one live region, so each is read out once", () => {
		render(<Toasts />);
		act(() => {
			toast("Saved");
			toast("Couldn't save", { tone: "error" });
		});
		expect(liveRegionsAround(screen.getByText("Saved"))).toHaveLength(1);
		const error = screen.getByText("Couldn't save");
		expect(liveRegionsAround(error)).toHaveLength(1);
		// Errors say so in words, not only with a red icon.
		expect(error.closest("p")).toHaveTextContent("Error: Couldn't save");
	});

	it("said again while showing, are read out again without showing a copy", () => {
		render(<Toasts />);
		act(() => {
			toast("You're offline", { tone: "error" });
		});
		const region = liveRegionsAround(screen.getByText("You're offline"))[0];
		const watch = new MutationObserver(() => undefined);
		watch.observe(region, { childList: true, subtree: true });
		act(() => {
			toast("You're offline", { tone: "error" });
		});
		const added = watch
			.takeRecords()
			.flatMap((r) => Array.from(r.addedNodes, (n) => n.textContent ?? ""))
			.join(" ");
		watch.disconnect();
		expect(screen.getAllByText("You're offline")).toHaveLength(1);
		// The live region reads out what is added to it ("additions"): the words have to be added again.
		expect(added).toContain("Error: You're offline");
	});

	it("show inside an open dialog, where they can be seen and heard, and leave it with the dialog", () => {
		function Page({ open }: { open: boolean }) {
			return (
				<>
					<Dialog open={open} onClose={() => undefined} title="Developer log">
						<button type="button">Copy</button>
					</Dialog>
					<Toasts />
				</>
			);
		}
		const { rerender } = render(<Page open />);
		act(() => {
			toast("Copied");
		});
		const comesIn = () => screen.getByText("Copied").closest("[data-toast]")!.className.includes("starting:");
		expect(comesIn()).toBe(true);
		const dialog = screen.getByRole("dialog", { name: "Developer log" });
		// A modal dialog covers the page and makes it inert: the toast has to be in the dialog.
		expect(dialog).toContainElement(screen.getByText("Copied"));
		expect(liveRegionsAround(screen.getByText("Copied"))).toHaveLength(1);
		// Esc closes the dialog there, so the toast doesn't offer it.
		expect(screen.getByRole("button", { name: "Dismiss notification" })).not.toHaveAttribute("aria-keyshortcuts");
		rerender(<Page open={false} />);
		expect(dialog).not.toContainElement(screen.getByText("Copied"));
		// Drawn anew under the page, the same toast doesn't come in a second time.
		expect(comesIn()).toBe(false);
		expect(screen.getByRole("button", { name: "Dismiss notification" })).toHaveAttribute("aria-keyshortcuts", "Escape");
	});

	it("hand keyboard focus to the next toast, or the page, when closed from inside", () => {
		render(
			<>
				<main id="main" tabIndex={-1} />
				<Toasts />
			</>,
		);
		act(() => {
			toast("First");
			toast("Second");
		});
		const [first, second] = screen.getAllByRole("button", { name: "Dismiss notification" });
		first.focus();
		act(() => fireEvent.click(first));
		expect(second).toHaveFocus();
		act(() => fireEvent.click(second));
		expect(document.getElementById("main")).toHaveFocus();
	});
});

describe("ShortcutsDialog", () => {
	afterEach(() => useSettings.getState().set("singleKeyShortcuts", true));

	const row = (what: string) => screen.getByText(what, { selector: "dt" }).closest("div") as HTMLElement;

	it("lists every key while single-key shortcuts are on", () => {
		render(<ShortcutsDialog open onClose={() => undefined} />);
		expect(row("Play / pause")).toHaveTextContent("Space");
		expect(row("Search")).toHaveTextContent("/ or CtrlK");
	});

	it("says which shortcuts are off while single-key ones are, and keeps those that still work", () => {
		useSettings.getState().set("singleKeyShortcuts", false);
		render(<ShortcutsDialog open onClose={() => undefined} />);
		expect(row("Play / pause")).toHaveTextContent(/Off$/);
		expect(row("Play / pause")).not.toHaveTextContent("Space");
		expect(row("Show this list")).toHaveTextContent(/Off$/);
		// Ctrl + K still searches; "/" doesn't.
		expect(row("Search")).toHaveTextContent(/CtrlK$/);
		expect(row("Search")).not.toHaveTextContent("/");
		expect(row("Next track")).toHaveTextContent("Shift→");
	});
});
