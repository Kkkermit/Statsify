import { expect, it } from "vitest";
import { emptyDataset, type SourceInfo } from "../../history/dataset";
import { findPlaces, needsImport } from "./places";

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

it.each([
	["wrapped", "/insights?tab=export#wrapped"],
	[`wrapped ${new Date().getFullYear()}`, "/insights?tab=export#wrapped"],
	["sound capsule", "/insights?tab=export#sound-capsule"],
	["all time", "/top/tracks?range=all_time"],
	["forgotten favourites", "/insights#forgotten-favourites"],
	["favorites", "/insights#forgotten-favourites"],
	["podcasts", "/insights#podcasts"],
	["skipped", "/insights#most-skipped"],
	["dark mode", "/settings#theme"],
	["delete history", "/import"],
	["customize", "/settings#overview"],
	["customise", "/settings#overview"],
	["logout", "/settings#account"],
	["log out", "/settings#account"],
	["update", "/settings#data-about"],
])("takes %j to %s", (query, to) => {
	expect(found(query)[0]).toBe(to);
});

it("finds help, which opens in the browser", () => {
	expect(findPlaces("help")[0]).toMatchObject({ name: "Help", url: expect.stringMatching(/^https:/) });
});

it("leads to the most skipped only where the history says what was skipped", () => {
	const [skipped] = findPlaces("skipped");
	const from = (...kinds: SourceInfo["kind"][]) => ({
		...emptyDataset("me"),
		sources: kinds.map((kind) => ({ kind, plays: 1, importedAt: 0 }) as SourceInfo),
	});
	expect(needsImport(skipped, null)).toBe(true);
	expect(needsImport(skipped, from("account", "api"))).toBe(true);
	expect(needsImport(skipped, from("account", "extended"))).toBe(false);
	expect(needsImport(skipped, from("demo"))).toBe(false);
});
