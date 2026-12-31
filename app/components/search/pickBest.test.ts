import { expect, it } from "vitest";
import type { SearchResults } from "../../spotify/types";
import { bestMatch, type Found } from "./pickBest";

const named = (names: string[]) =>
	names.map((name) => ({ id: name, name, uri: "", images: [], artists: [] })) as never[];
const found = (lists: Partial<Record<keyof SearchResults, string[]>>): Found => ({
	artists: named(lists.artists ?? []),
	albums: named(lists.albums ?? []),
	playlists: named(lists.playlists ?? []),
	tracks: named(lists.tracks ?? []),
});
const nothing = found({});
const best = (typed: string, own: Found, spotify?: Found) => {
	const match = bestMatch(typed, own, spotify);
	return match && `${match.kind} ${match.item.name}`;
};

it("takes the name that was typed before those that start with it, and an artist before the rest", () => {
	const spotify = found({
		artists: ["Queens of the Stone Age", "Queen"],
		albums: ["Queen"],
		playlists: ["queen"],
		tracks: ["Killer Queen", "Queen"],
	});
	expect(best("queen", nothing, spotify)).toBe("artist Queen");
	expect(best("queens", nothing, spotify)).toBe("artist Queens of the Stone Age");
	expect(best("roadt", found({ playlists: ["Roadtrip"] }), spotify)).toBe("playlist Roadtrip");
});

it("reads names as people type them", () => {
	expect(best("beatles", nothing, found({ artists: ["The Beatles"] }))).toBe("artist The Beatles");
	expect(best("the beat", nothing, found({ artists: ["The Beatles"] }))).toBe("artist The Beatles");
	expect(best("guns n roses", nothing, found({ artists: ["Guns N' Roses"] }))).toBe("artist Guns N' Roses");
	expect(best("acdc", nothing, found({ artists: ["AC/DC"] }))).toBe("artist AC/DC");
	expect(best("BEYONCE", nothing, found({ artists: ["Beyoncé"] }))).toBe("artist Beyoncé");
	expect(best("!!!", nothing, found({ artists: ["Chk Chk", "!!!"] }))).toBe("artist !!!");
});

it("finds a song where nothing else has the name", () => {
	const spotify = found({ artists: ["Hey Ocean!"], albums: ["Hey Jude (Live)"], tracks: ["Hey Jude"] });
	expect(best("hey jude", nothing, spotify)).toBe("song Hey Jude");
	expect(best("na na na", nothing, spotify)).toBe("song Hey Jude");
	expect(best("na na na", nothing, nothing)).toBeNull();
});

it("before Spotify answers is only sure of your own called exactly that", () => {
	const own = found({ artists: ["Queen"], playlists: ["Queen of hearts"], tracks: ["Queen B"] });
	expect(best("queen", own)).toBe("artist Queen");
	expect(best("queen o", own)).toBeNull();
	expect(best("queen b", own)).toBeNull();
	expect(best("queen", own, found({ artists: ["Queen"] }))).toBe("artist Queen");
});
