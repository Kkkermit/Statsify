import { describe, expect, it } from "vitest";
import { demoAccountData } from "./demo";
import { partSize } from "./parts";
import { PART_IDS } from "./types";

describe("the demo's export", () => {
	it("holds something for every part, all of it valid", () => {
		const { parts, importedAt } = demoAccountData();
		for (const id of PART_IDS) {
			expect(partSize(id, parts), id).toBeGreaterThan(0);
			expect(importedAt[id]).toBeGreaterThan(0);
		}
		expect(parts.playlists!.lists.every((p) => p.songs.length > 0)).toBe(true);
		expect(parts.recaps!.months).toHaveLength(12);
	});
});
