import { describe, expect, it } from "vitest";
import { HOME, sanitizeStart } from "./start";

describe("the start page", () => {
	it("is a page from the allowed list", () => {
		for (const path of [
			"/",
			"/top/tracks",
			"/streams",
			"/recent",
			"/insights",
			"/library",
			"/search",
			"/now-playing",
			"/releases",
		])
			expect(sanitizeStart({ kind: "page", path })).toEqual({ kind: "page", path });
		for (const path of ["/settings", "/top", "https://evil.example", "/library?folder=x", ""])
			expect(sanitizeStart({ kind: "page", path })).toEqual(HOME);
	});

	it("or a playlist, album, artist or folder of one account, with a well-formed id", () => {
		const item = { kind: "playlist", id: "37i9dQZF1DXcBWIGoYBM5M", name: "Road trip", account: "user:alice" };
		expect(sanitizeStart(item)).toEqual(item);
		expect(sanitizeStart({ ...item, kind: "folder", id: "abc123", extra: 1 })).toEqual({
			...item,
			kind: "folder",
			id: "abc123",
		});
		for (const bad of [
			{ ...item, kind: "track" },
			{ ...item, id: "a/b" },
			{ ...item, id: "x".repeat(65) },
			{ ...item, name: "" },
			{ ...item, name: "x".repeat(301) },
			{ ...item, account: "" },
			{ ...item, account: "x".repeat(81) },
			{ ...item, account: 5 },
		])
			expect(sanitizeStart(bad)).toEqual(HOME);
	});
});
