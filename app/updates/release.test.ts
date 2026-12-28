import { describe, expect, it } from "vitest";
import { parseRelease, releaseUrl } from "./release";

const answer = { version: "1.7.0", newer: true, notes: "", published: 1_800_000_000_000, method: "install" };

describe("parseRelease", () => {
	it("splits the notes into sections, and leaves out those with no changes", () => {
		expect(
			parseRelease({ ...answer, notes: "New features\n- One\n- Two\n\nPerformance\n\nBug fixes\n- Three" }).notes,
		).toEqual([
			{ title: "New features", items: ["One", "Two"] },
			{ title: "Bug fixes", items: ["Three"] },
		]);
		expect(parseRelease({ ...answer, notes: "- No title" }).notes).toEqual([{ title: null, items: ["No title"] }]);
	});

	it("limits how much of the notes it shows", () => {
		const items = (notes: string) => parseRelease({ ...answer, notes }).notes.flatMap((section) => section.items);
		expect(items("- x\n".repeat(5_000))).toHaveLength(100);
		expect(items(`- ${"x".repeat(1_000_000)}`).join("").length).toBeLessThan(20_001);
	});

	it.each([
		null,
		"1.7.0",
		[],
		{},
		{ version: 17 },
		{ version: "1.7" },
		{ version: "1.7.0/../../x" },
		{ version: "1.7.0\n" },
	])("refuses an answer without a version: %j", (raw) => {
		expect(() => parseRelease(raw)).toThrow("GitHub didn't say what the latest version is.");
	});

	it("takes what doesn't fit as missing, and never installs by a method it doesn't know", () => {
		expect(parseRelease({ version: "1.7.0", newer: "yes", notes: 5, published: "soon", method: "run" })).toEqual({
			version: "1.7.0",
			newer: false,
			notes: [],
			published: null,
			method: "download",
		});
	});

	it("leads to the release's own page", () => {
		expect(releaseUrl("1.7.0")).toBe("https://github.com/Kkkermit/Statsify/releases/tag/v1.7.0");
	});
});
