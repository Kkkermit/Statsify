import { describe, expect, it } from "vitest";
import { parseTime } from "./fields";

describe("parseTime", () => {
	const at = Date.UTC(2023, 6, 12, 10, 17, 51, 274);
	it.each<[unknown, number | null]>([
		["2023-07-12T10:17:51.274Z[UTC]", at],
		["2023-07-12T10:17:51.274Z", at],
		["2023-07-12T10:17:51.274839Z", at],
		["2023-07-12T12:17:51.274+02:00[Europe/Paris]", at],
		["2023-07-12T06:47:51.274-0330", at],
		["2023-07-12T10:17:51", at - 274],
		["2023-07-12 10:17", Date.UTC(2023, 6, 12, 10, 17)],
		// A day is that day wherever it is shown.
		["2023-07-12", Date.UTC(2023, 6, 12, 12)],
		[at, at],
		[String(at), at],
		[1_689_157_071, 1_689_157_071_000],
		["2023-02-31", null],
		["2023-13-01", null],
		["yesterday", null],
		["1970-01-01T00:00:00Z", null],
		[12, null],
		[Number.NaN, null],
		[null, null],
		[{}, null],
	])("%j", (written, expected) => {
		expect(parseTime(written)).toBe(expected);
	});
});
