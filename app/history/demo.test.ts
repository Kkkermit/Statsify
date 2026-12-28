import { expect, it } from "vitest";
import { rangeIndices } from "./dataset";
import { generateDemoDataset } from "./demo";

it("demo history always has plays in the last 24 hours and none in the future", { timeout: 20_000 }, () => {
	// Ten days, just after midnight and just before it: the newest days are never left empty,
	// wherever the generator's random gaps land.
	for (let day = 0; day < 10; day++) {
		for (const minutes of [10, 23 * 60 + 50]) {
			const now = new Date(2026, 10, 1 + day, 0, minutes).getTime();
			const ds = generateDemoDataset(now);
			expect(ds.ts[ds.ts.length - 1]).toBeLessThanOrEqual(now);
			const [from, to] = rangeIndices(ds, now - 86_400_000, now);
			expect(to - from, new Date(now).toString()).toBeGreaterThan(0);
		}
	}
});
