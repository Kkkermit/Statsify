import { describe, expect, it } from "vitest";
import { adInterest, adInterests } from "./adInterests";

describe("what an ad interest's name says", () => {
	it.each([
		["Interest | Food & Drink | Cooking | Cooking(1P)", "interests", "Cooking"],
		["Interest | Music | Rock | Dream Pop(1P)", "music", "Dream Pop"],
		["Purchase Intent* | Home | Home and Garden (90 days)", "buying", "Home and Garden"],
		["1P_Event_Affinity_Harbour Lights Festival", "events", "Harbour Lights Festival"],
		["Custom Audience Example Coffee Company Business", "advertisers", "Example Coffee Company"],
		["2P_Spotify_Example Tea_Lookalike", "advertisers", "Example Tea"],
		["1P_Custom_Shoegaze_SubGenre_Targeting", "music", "Shoegaze"],
		["Algorithmic_[UK]_Morning Coffee_Sponsored Playlist_Q3 2024", "habits", "Listens to Morning Coffee"],
		["1P_Custom_Coffee_Drinkers_UK", "habits", "Coffee Drinkers UK"],
		["3P_Commuters_US_21Aug2023", "habits", "Commuters US"],
		["1P_Custom_Coffee Drinkers_UK_24June2020", "habits", "Coffee Drinkers UK"],
		["3P_Family/Kids Listeners [GB] ", "habits", "Family/Kids Listeners [GB]"],
		["1P Custom Night Owls 2021-06-24", "habits", "Night Owls"],
		["1P_Decade_Fans_d20187", "habits", "Decade Fans"],
		["Tea_Drinkers", "interests", "Tea Drinkers"],
		["Garden Lovers_BR", "interests", "Garden Lovers BR"],
		["Country Music Fans", "interests", "Country Music Fans"],
		["Custom car owners", "interests", "Custom car owners"],
		["Festival goers 2024", "interests", "Festival goers 2024"],
	])("%s", (raw, group, name) => {
		expect(adInterest(raw)).toEqual({ group, name });
	});

	it.each([
		"8f14e45fceea167a5a36dedd4bea2543",
		"a1b2c3d4-e5f6-7890-abcd-ef1234567890",
		"1234567",
		"1P_12345",
		"1P_Custom_",
		"targeting:artist:123",
		"1P_Artist_Affinity_x81",
		"1P_Event_Affinity_test_one",
		"Interest | Music | (1P)",
		"",
	])("is nothing to read in %j", (raw) => {
		expect(adInterest(raw)).toBeNull();
	});
});

it("reads a long run of separators at once", () => {
	const run = `a${"_ ".repeat(100_000)}business`;
	const start = performance.now();
	expect(adInterest(run)?.name).toBe("a business");
	expect(adInterest(`Custom_Audience_${run}`)?.name).toBe("a business");
	expect(performance.now() - start).toBeLessThan(500);
});

it("puts each once in its group, by name, and counts the codes", () => {
	const interests = [
		"Tea_Drinkers",
		"Interest | Music | Rock | Rock(1P)",
		"Commuters",
		"tea drinkers",
		"Interest | Music | Indie | Indie(1P)",
		"8f14e45fceea167a5a36dedd4bea2543",
	];
	expect(adInterests({ interests, codes: 3 })).toEqual({
		groups: [
			{ id: "interests", names: ["Commuters", "Tea Drinkers"] },
			{ id: "music", names: ["Indie", "Rock"] },
		],
		codes: 4,
	});
	// Kept by a version that didn't count them.
	expect(adInterests({ interests: [], codes: null })).toEqual({ groups: [], codes: 0 });
	expect(adInterests(undefined)).toEqual({ groups: [], codes: 0 });
});
