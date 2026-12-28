import { describe, expect, it } from "vitest";
import { moveItem, targetIndex } from "./reorder";

describe("targetIndex", () => {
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
