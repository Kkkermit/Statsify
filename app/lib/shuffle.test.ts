import { describe, expect, it } from "vitest";
import { shuffled } from "./shuffle";

describe("shuffled", () => {
	it("keeps every item and leaves the original alone", () => {
		const items = [1, 2, 3, 4, 5];
		const out = shuffled(items);
		expect([...out].sort()).toEqual(items);
		expect(items).toEqual([1, 2, 3, 4, 5]);
	});

	it("puts each item first about equally often", () => {
		const firsts = new Map<string, number>();
		const runs = 30_000;
		for (let i = 0; i < runs; i++) {
			const first = shuffled(["a", "b", "c", "d"])[0];
			firsts.set(first, (firsts.get(first) ?? 0) + 1);
		}
		// Sorting with a random comparator puts the first item first far more often than 1 in 4.
		for (const n of firsts.values()) expect(Math.abs(n / runs - 0.25)).toBeLessThan(0.02);
	});
});
