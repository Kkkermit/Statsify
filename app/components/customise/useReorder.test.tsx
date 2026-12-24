import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useRef, useState } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { useAnnouncer } from "../../lib/notify";
import { moveItem, reorderActive, targetIndex } from "./reorder";
import { loadReorder, useReorder } from "./useReorder";

const ROW = 40;

/** A column of links, each with a menu button, and one item holding a list of its own. */
function List({
	initial = ["a", "b", "c"],
	drag = true,
	grid = false,
}: {
	initial?: string[];
	drag?: boolean;
	grid?: boolean;
}) {
	const [keys, setKeys] = useState(initial);
	const listRef = useRef<HTMLUListElement>(null);
	const reorder = useReorder({
		listRef,
		keys,
		move: (key, index) => setKeys((now) => moveItem(now, now.indexOf(key), index)),
		nameOf: (key) => key.toUpperCase(),
		axis: grid ? "grid" : "y",
	});
	return (
		<>
			<ul ref={listRef} aria-label="Items" {...reorder.listProps}>
				{keys.map((key) => (
					<li key={key} {...reorder.itemProps(key, drag)} data-dragging={reorder.dragging === key || undefined}>
						<a href={`#${key}`}>{key}</a>
						<button type="button" aria-haspopup="menu">
							Options for {key}
						</button>
						{key === "b" ? (
							<ul>
								<li>
									<a href="#inner">inner</a>
								</li>
							</ul>
						) : null}
					</li>
				))}
			</ul>
			<output>{reorder.dragging ?? ""}</output>
		</>
	);
}

const order = () =>
	Array.from(screen.getByRole("list", { name: "Items" }).children).map((li) => (li as HTMLElement).dataset.reorderKey);
const said = () => useAnnouncer.getState().message;

/** Lay the items out in a column of 40 px rows (jsdom draws nothing). */
function layOut() {
	vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
		const key = this.dataset.reorderKey;
		const i = key ? order().indexOf(key) : 0;
		return {
			top: i * ROW,
			bottom: i * ROW + ROW,
			left: 0,
			right: 200,
			width: 200,
			height: ROW,
			x: 0,
			y: i * ROW,
			toJSON: () => ({}),
		} as DOMRect;
	});
}

/** A press on an item, then the moment the drag code takes it up. */
async function press(target: Element, y: number, pointerType = "mouse") {
	fireEvent.pointerDown(target, { pointerType, button: 0, clientX: 10, clientY: y });
	await act(async () => {
		await loadReorder();
	});
}
const moveTo = (y: number, buttons = 1) =>
	act(() => void window.dispatchEvent(new MouseEvent("pointermove", { clientX: 10, clientY: y, buttons })));
const release = () => act(() => void window.dispatchEvent(new MouseEvent("pointerup", { clientX: 10 })));

beforeAll(async () => {
	await loadReorder();
});
afterEach(() => vi.restoreAllMocks());

describe("useReorder: the keyboard", () => {
	it("moves the focused item one place with Alt + ↑ / ↓, keeps focus on it, and says where it went", async () => {
		render(<List />);
		const link = screen.getByRole("link", { name: "a" });
		link.focus();
		expect(fireEvent.keyDown(link, { key: "ArrowDown", altKey: true })).toBe(false);
		await waitFor(() => expect(order()).toEqual(["b", "a", "c"]));
		await waitFor(() => expect(link).toHaveFocus());
		await waitFor(() => expect(said()).toBe("Moved A to position 2 of 3"));
		// Two presses before the page has drawn the first: both count.
		fireEvent.keyDown(link, { key: "ArrowDown", altKey: true });
		fireEvent.keyDown(link, { key: "ArrowDown", altKey: true });
		await waitFor(() => expect(order()).toEqual(["b", "c", "a"]));
		// Nothing past either end, and only Alt alone.
		fireEvent.keyDown(link, { key: "ArrowUp", altKey: true, ctrlKey: true });
		fireEvent.keyDown(link, { key: "ArrowUp" });
		await act(async () => {
			await loadReorder();
		});
		expect(order()).toEqual(["b", "c", "a"]);
	});

	it("leaves an item that only sits inside another where it is", async () => {
		render(<List />);
		expect(fireEvent.keyDown(screen.getByRole("link", { name: "inner" }), { key: "ArrowDown", altKey: true })).toBe(
			true,
		);
		fireEvent.keyDown(screen.getByRole("link", { name: "b" }), { key: "ArrowDown", altKey: true });
		await waitFor(() => expect(order()).toEqual(["a", "c", "b"]));
	});
});

describe("useReorder: dragging", () => {
	it("moves the item live as the pointer passes a neighbour's middle, then swallows the click that ends the drag", async () => {
		render(<List />);
		layOut();
		const link = screen.getByRole("link", { name: "a" });
		await press(link, 20);
		// Less than 6 px: still a click.
		await moveTo(24);
		expect(screen.getByRole("status")).toHaveTextContent("");
		await moveTo(65);
		expect(order()).toEqual(["b", "a", "c"]);
		expect(screen.getByRole("status")).toHaveTextContent("a");
		expect(reorderActive()).toBe(true);
		await moveTo(105);
		expect(order()).toEqual(["b", "c", "a"]);
		// The click that follows the release (at once, in a browser) opens nothing; only that one.
		const clicks: boolean[] = [];
		act(() => {
			window.dispatchEvent(new MouseEvent("pointerup", { clientX: 10 }));
			clicks.push(fireEvent.click(link), fireEvent.click(link));
		});
		expect(clicks).toEqual([false, true]);
		expect(reorderActive()).toBe(false);
		expect(screen.getByRole("status")).toHaveTextContent("");
		await waitFor(() => expect(said()).toBe("Moved A to position 3 of 3"));
	});

	it("stays put where the rows made by a move ask for the move back, until the pointer comes back", async () => {
		render(<List grid />);
		// B's middle is above the pointer while A is before it, and below it once A has moved after it
		// (its row has grown with A gone from it).
		vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
			const moved = order()[0] === "b";
			const [top, height] = { a: moved ? [140, 40] : [0, 40], b: moved ? [0, 140] : [40, 40], c: [180, 40] }[
				this.dataset.reorderKey ?? "c"
			] ?? [0, 0];
			return { top, bottom: top + height, left: 0, right: 200, width: 200, height } as DOMRect;
		});
		await press(screen.getByRole("link", { name: "a" }), 20);
		await moveTo(65);
		expect(order()).toEqual(["b", "a", "c"]);
		for (const y of [66, 65, 64, 65, 66]) {
			await moveTo(y);
			expect(order()).toEqual(["b", "a", "c"]);
		}
		await moveTo(50);
		expect(order()).toEqual(["a", "b", "c"]);
		await release();
	});

	it("puts the item back where it started on Esc, and keeps Esc from anything else", async () => {
		render(<List />);
		layOut();
		await press(screen.getByRole("link", { name: "a" }), 20);
		await moveTo(105);
		expect(order()).toEqual(["b", "c", "a"]);
		const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
		act(() => void window.dispatchEvent(esc));
		expect(esc.defaultPrevented).toBe(true);
		expect(order()).toEqual(["a", "b", "c"]);
		await waitFor(() => expect(said()).toBe("Move cancelled. A is back at position 1"));
		expect(reorderActive()).toBe(false);
		// Moving the pointer afterwards drags nothing.
		await moveTo(105);
		expect(order()).toEqual(["a", "b", "c"]);
	});

	it("leaves touch to scrolling, buttons to their own clicks, and items with no menu alternative alone", async () => {
		const { unmount } = render(<List />);
		layOut();
		await press(screen.getByRole("link", { name: "a" }), 20, "touch");
		await moveTo(105);
		await press(screen.getByRole("button", { name: "Options for a" }), 20);
		await moveTo(105);
		expect(order()).toEqual(["a", "b", "c"]);
		await release();
		unmount();
		render(<List drag={false} />);
		await press(screen.getByRole("link", { name: "a" }), 20);
		await moveTo(105);
		expect(order()).toEqual(["a", "b", "c"]);
		await release();
	});

	it("takes a press let go before the drag code arrived as a click", async () => {
		render(<List />);
		layOut();
		fireEvent.pointerDown(screen.getByRole("link", { name: "a" }), {
			pointerType: "mouse",
			button: 0,
			clientX: 10,
			clientY: 20,
		});
		window.dispatchEvent(new MouseEvent("pointerup"));
		await act(async () => {
			await loadReorder();
		});
		// The pointer moves on with no button held: nothing is dragged, then or later.
		await moveTo(105, 0);
		await moveTo(105);
		expect(order()).toEqual(["a", "b", "c"]);
		expect(reorderActive()).toBe(false);
	});
});

describe("where a dragged item lands", () => {
	const box = (top: number, left: number, width = 100, height = 50) => ({
		top,
		bottom: top + height,
		left,
		width,
		height,
	});
	it("in a column: after every item whose middle is above the pointer", () => {
		const column = [box(0, 0), box(50, 0), box(100, 0)];
		expect(targetIndex(column, 0, 10, 80, false)).toBe(1);
		expect(targetIndex(column, 0, 10, 130, false)).toBe(2);
		expect(targetIndex(column, 2, 10, 10, false)).toBe(0);
	});

	it("in a grid: in reading order, left to right in a row of two, then down", () => {
		// Row 1: one full-width item. Row 2: two halves. Row 3: one full-width item.
		const grid = [box(0, 0, 200), box(50, 0), box(50, 100), box(100, 0, 200)];
		// Dragging the last item to the right half of row 2: after the left half.
		expect(targetIndex(grid, 3, 150, 70, true)).toBe(2);
		// To the left half: before it.
		expect(targetIndex(grid, 3, 50, 70, true)).toBe(1);
		// Below everything: last.
		expect(targetIndex(grid, 0, 50, 140, true)).toBe(3);
		// Over the first row (alone in it): by its middle, as in a column.
		expect(targetIndex(grid, 3, 150, 10, true)).toBe(0);
	});
});

describe("moveItem", () => {
	it("moves one item, clamped to the list, and leaves the list it was given alone", () => {
		const list = ["a", "b", "c"];
		expect(moveItem(list, 0, 2)).toEqual(["b", "c", "a"]);
		expect(moveItem(list, 2, -4)).toEqual(["c", "a", "b"]);
		expect(moveItem(list, 5, 0)).toEqual(["a", "b", "c"]);
		expect(list).toEqual(["a", "b", "c"]);
	});
});
