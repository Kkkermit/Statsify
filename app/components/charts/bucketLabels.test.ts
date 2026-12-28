import { expect, it } from "vitest";
import { BUCKET_TICK, monthTick } from "./bucketLabels";

it("marks the year on a month axis, so a month never reads like a day of the month", () => {
	const oct2023 = new Date(2023, 9, 15).getTime();
	// "Oct 23" is how a day axis labels the 23rd of October.
	expect(BUCKET_TICK.month(oct2023)).toBe("Oct ’23");
	expect(monthTick(oct2023)).toBe("Oct ’23");
});
