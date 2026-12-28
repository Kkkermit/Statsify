import { expect, it } from "vitest";
import { findPlaces } from "./places";

const found = (query: string) => findPlaces(query).map((p) => p.to);

it("finds pages and settings by their names, then by other words for them", () => {
	expect(found("insights")).toEqual(["/insights"]);
	expect(found("top art")).toEqual(["/top/artists"]);
	expect(found("Lyr")).toEqual(["/lyrics", "/settings#show-lyrics", "/settings#default-timing"]);
	expect(found("dark")).toEqual(["/settings#theme"]);
	expect(found("interface SIZE")).toEqual(["/settings#interface-size"]);
	// Its own word and the name of where it is.
	expect(found("zoom settings")).toEqual(["/settings#interface-size"]);
});

it("leaves music searches alone: no parts of words, nor the first two letters", () => {
	expect(found("sight")).toEqual([]);
	expect(found("to")).toEqual([]);
	expect(found("dark side of the moon")).toEqual([]);
	expect(found("  ?! ")).toEqual([]);
});
