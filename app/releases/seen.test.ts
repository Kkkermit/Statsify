import { beforeEach, describe, expect, it } from "vitest";
import { markSeen, seenAt } from "./seen";

const stored = () => JSON.parse(localStorage.getItem("ss.releases-seen") ?? "null") as Record<string, unknown> | null;

beforeEach(() => localStorage.clear());

describe("when New releases was last looked at", () => {
	it("is kept per account, the most recent twenty", () => {
		for (let i = 0; i < 25; i++) markSeen(`user:u${i}`, 1_000 + i);
		markSeen("demo", 5_000);
		expect(seenAt("demo")).toBe(5_000);
		expect(seenAt("user:u24")).toBe(1_024);
		expect(seenAt("user:u5")).toBeUndefined();
		expect(Object.keys(stored() ?? {})).toHaveLength(20);
		// One that looks again is the most recent, and isn't dropped next.
		markSeen("user:u6", 6_000);
		markSeen("user:new", 7_000);
		expect(seenAt("user:u6")).toBe(6_000);
		expect(seenAt("user:u7")).toBeUndefined();
	});

	it("reads only well-formed accounts and times from storage, and writes back only those", () => {
		localStorage.setItem(
			"ss.releases-seen",
			`{"__proto__":{"polluted":1},"constructor":7,"<img src=x onerror=alert(1)>":1,"user:":3,"user:${"x".repeat(80)}":4,` +
				`"user:me":"yesterday","demo":-1,"user:other":1e400,"user:kept":1234}`,
		);
		expect(seenAt("user:kept")).toBe(1234);
		for (const account of ["__proto__", "constructor", "user:me", "demo", "user:other"])
			expect(seenAt(account), account).toBeUndefined();
		markSeen("user:me", 9_000);
		expect(stored()).toEqual({ "user:kept": 1234, "user:me": 9_000 });
		expect(localStorage.getItem("ss.releases-seen")).not.toMatch(/__proto__|constructor|img/);
		expect(({} as Record<string, unknown>).polluted).toBeUndefined();
	});

	it("starts from nothing when storage holds something that isn't a table", () => {
		for (const value of ["[1,2]", '"x"', "null", "{broken", "42"]) {
			localStorage.setItem("ss.releases-seen", value);
			expect(seenAt("demo"), value).toBeUndefined();
			markSeen("demo", 1);
			expect(stored(), value).toEqual({ demo: 1 });
		}
	});
});
