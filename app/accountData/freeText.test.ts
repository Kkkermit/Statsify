import { describe, expect, it } from "vitest";
import { interestName } from "./freeText";

describe("interestName", () => {
	it.each([
		["1P_Custom_Coffee_Drinkers_UK", "Coffee Drinkers UK"],
		["3P_Commuters_US_21Aug2023", "Commuters US"],
		["1P_Custom_Coffee Drinkers_UK_24June2020", "Coffee Drinkers UK"],
		["3P_Family/Kids Listeners [GB] ", "Family/Kids Listeners [GB]"],
		["1P Custom Night Owls 2021-06-24", "Night Owls"],
		["Tea_Drinkers", "Tea Drinkers"],
		["Garden Lovers_BR", "Garden Lovers BR"],
		["Country Music Fans", "Country Music Fans"],
		["Custom car owners", "Custom car owners"],
		["Festival goers 2024", "Festival goers 2024"],
		["8f14e45fceea167a5a36dedd4bea2543", null],
		["a1b2c3d4-e5f6-7890-abcd-ef1234567890", null],
		["1234567", null],
		["1P_12345", null],
		["1P_Custom_", null],
		["", null],
	])("%s: %s", (raw, name) => {
		expect(interestName(raw)).toBe(name);
	});
});
