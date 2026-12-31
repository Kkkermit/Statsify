import { describe, expect, it } from "vitest";
import { accountDataFiles, newerAccountDataFiles, PRIVATE_FILES } from "../../e2e/fake-export";
import { partFile, partFileByShape, privateKind, type PartFile } from "./files";

describe("what a file is, by its name", () => {
	it.each<[string, PartFile | null]>([
		["Spotify Account Data/YourLibrary.json", "library"],
		["YourLibrary1.json", "library"],
		["yourlibrary (1).JSON", "library"],
		["MyData\\Playlist2.json", "playlists"],
		["Playlist1 (2).json", "playlists"],
		["Playlist1 - Copy.json", "playlists"],
		["PlaylistInABottle.json", null],
		["SearchQueries.json", "searches"],
		["Follow.json", "follow"],
		["Userdata.json", "user"],
		["UserAttributes.json", "user"],
		["UserPrompts.json", "prompts"],
		["iDJAudio.json", null],
		["Inferences.json", "inferences"],
		["Marquee.json", "marquee"],
		["YourSoundCapsule.json", "capsule"],
		["Wrapped2024.json", "wrapped"],
		["Taste_Profile.json", "taste"],
		["Prompts.json", "prompts"],
		["VoiceInput.json", "voice"],
		["PodcastInteractivityRatedShow.json", "podcasts"],
		["YourLibrary.pdf", null],
		["Something.json", null],
		["__MACOSX/Spotify Account Data/._YourLibrary.json", null],
	])("%s: %s", (name, part) => {
		expect(partFile(name)).toBe(part);
	});

	it("knows a private file, in doubt too, and never takes it for a part", () => {
		for (const name of [
			...Object.keys(PRIVATE_FILES),
			"AgentGateway.json",
			"S4XProfile.json",
			"AdsIdentitySecondPartyIdentifiers.json",
			"payments (3).json",
			"Payments.pdf",
			"PreciseLocationHistory2.json",
			"SpotifyForArtists/Wrapped of my family.json",
			"Messages/2024-01.json",
			"Playlist messages.json",
			"Zahlungen.json",
			"Identité.json",
		]) {
			expect(privateKind(`Spotify Account Data/${name}`), name).not.toBeNull();
			expect(partFile(name), name).toBeNull();
		}
		for (const name of Object.keys(accountDataFiles()))
			if (!(name in PRIVATE_FILES)) expect(privateKind(`Spotify Account Data/${name}`), name).toBeNull();
		// A folder's name says nothing of the known files in it, nor of what isn't data.
		expect(privateKind("family backup/YourLibrary.json")).toBeNull();
		expect(privateKind("family backup/ReadMeFirst.pdf")).toBeNull();
	});
});

describe("what a file is, by its shape", () => {
	it("tells a renamed file's part, only where nothing else has its shape", () => {
		const files = { ...newerAccountDataFiles(), ...accountDataFiles() };
		for (const [name, part] of [
			["YourLibrary.json", "library"],
			["Playlist1.json", "playlists"],
			["SearchQueries.json", "searches"],
			["Follow.json", "follow"],
			["Inferences.json", "inferences"],
			["Marquee.json", "marquee"],
			["YourSoundCapsule.json", "capsule"],
			["Wrapped2024.json", "wrapped"],
			["Wrapped2026.json", "wrapped"],
		] as const)
			expect(partFileByShape(files[name]), name).toBe(part);
		for (const name of [
			"Userdata.json",
			"UserAttributes.json",
			"Prompts.json",
			"UserPrompts.json",
			"TasteProfile.json",
			...Object.keys(PRIVATE_FILES),
		])
			expect(partFileByShape(files[name]), name).toBeNull();
		for (const json of [null, 5, "x", [], {}, [[]], [null, 3]]) expect(partFileByShape(json)).toBeNull();
	});
});
