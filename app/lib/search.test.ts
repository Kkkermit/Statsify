import { describe, expect, it } from "vitest";
import type { Track } from "../spotify/types";
import { compareNames, matchesText, matchesTrack } from "./search";

const track = {
	name: "Déjà Vu",
	album: { name: "Dangerously in Love" },
	artists: [{ name: "Beyoncé" }, { name: "Jay-Z" }],
} as unknown as Track;

describe("filters", () => {
	it("find a song by its title, album or any artist, without their accents or capitals", () => {
		for (const typed of ["deja", "DÉJÀ v", "dangerously", "beyonce", "Beyoncé", " jay-z "])
			expect(matchesTrack(track, typed)).toBe(true);
		expect(matchesTrack(track, "rihanna")).toBe(false);
	});

	it("tell words apart by marks that are part of the spelling, not accents", () => {
		expect(matchesText("ดี", "ดีใจ")).toBe(true);
		for (const [typed, other] of [
			["ดี", "ดู"],
			["दिल", "दाल"],
			["が", "か"],
		])
			expect(matchesText(typed, other)).toBe(false);
		expect(matchesText("سلام", "سَلَام")).toBe(true);
	});

	it("show everything until something is typed", () => {
		expect(matchesTrack(track, "")).toBe(true);
		expect(matchesText("  ", "Anything")).toBe(true);
	});

	it("look for what was typed in each text on its own, not across two", () => {
		expect(matchesText("focus", "Morning", "Focus Flow")).toBe(true);
		expect(matchesText("morning focus", "Morning", "Focus Flow")).toBe(false);
	});
});

it("names sort with accents among their letters, and numbers by their size", () => {
	expect(["Zebra", "mix 10", "Örtlich", "Mix 2", "élan", "Opus", "Ärger", "eager"].sort(compareNames)).toEqual([
		"Ärger",
		"eager",
		"élan",
		"Mix 2",
		"mix 10",
		"Opus",
		"Örtlich",
		"Zebra",
	]);
});
