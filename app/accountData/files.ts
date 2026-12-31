/** What each file of an "Account data" export holds, by its name or its shape, and which are private. */
import { baseName } from "../history/parse";
import { isObj, letters } from "./fields";
import type { PrivateKind } from "./types";

export type PartFile =
	| "library"
	| "playlists"
	| "searches"
	| "follow"
	| "user"
	| "inferences"
	| "marquee"
	| "capsule"
	| "wrapped"
	| "taste"
	| "prompts"
	| "voice"
	| "podcasts";

/** macOS adds one beside each file it zips, under the file's own name. */
const isMacDouble = (path: string) => /(^|[\\/])(__MACOSX[\\/]|\._)/.test(path);

// Whole words of other languages too: a renamed or translated file is left alone when in doubt.
const PRIVATE: readonly [PrivateKind, RegExp][] = [
	// "S4XProfile": Spotify for Artists and its like.
	["creator", /forartists|creator|^sxprofile/],
	["support", /customer|support|helpcent|ticket|kundendienst|kundenservice/],
	["messages", /messag|chat|inbox|conversation|agentgateway|nachricht|mensaje|mensagen/],
	["location", /location|coordinates|standort|ubicacion|localisation|localizacao|posizione/],
	[
		"payments",
		/payment|purchase|invoice|receipt|billing|subscription|transaction|(credit|gift)card|zahlung|rechnung|paiement|facture|pago|pagament/,
	],
	["address", /address|adress|family|familie|famille|familia|household|^duo|direccion|indirizzo|endereco/],
	["identity", /identi[tf]|email|birth|passport|password|phonenumber|telephone|personal(data|info)|facebook/],
];

const FILES: readonly [PartFile, RegExp][] = [
	["library", /yourlibrary|^library/],
	["playlists", /^(copyof)?(my|your)?playlists?(copy)?$/],
	["searches", /search(quer|histor)|^search(es)?$/],
	["follow", /^follow/],
	["user", /^user(data|attribute)/],
	["inferences", /inference/],
	["marquee", /marquee/],
	["capsule", /soundcapsule/],
	["wrapped", /wrapped/],
	["taste", /taste/],
	["podcasts", /podcasts?(interact|comment|rat(ed|ing)|review|poll|question)/],
	["voice", /voice|utterance/],
	["prompts", /prompt|^(user)?inputs?$|aiplaylist/],
];

/** From its name alone: null when it says no part, or that the file is private. */
export function partFile(path: string): PartFile | null {
	const name = baseName(path);
	if (!/\.json$/i.test(name) || isMacDouble(path) || privateIn(name)) return null;
	const word = letters(name.slice(0, -5));
	return FILES.find(([, pattern]) => pattern.test(word))?.[0] ?? null;
}

const privateIn = (name: string): PrivateKind | null => {
	const word = letters(name);
	return PRIVATE.find(([, pattern]) => pattern.test(word))?.[0] ?? null;
};

/** By its name or, unless it has a part, its folder's. */
export function privateKind(path: string): PrivateKind | null {
	if (isMacDouble(path) || /[\\/]$/.test(path)) return null;
	const own = privateIn(baseName(path));
	if (own || partFile(path)) return own;
	const folders = /\.json$/i.test(path) ? path.split(/[\\/]/).slice(0, -1) : [];
	return folders.map(privateIn).find((kind) => kind !== null) ?? null;
}

export const LIBRARY_LISTS = ["tracks", "albums", "shows", "episodes", "bannedTracks", "artists", "bannedArtists"];

/** For a file whose name doesn't say: only shapes nothing else has. */
export function partFileByShape(json: unknown): PartFile | null {
	if (Array.isArray(json)) {
		const x: unknown = json.find((v) => isObj(v) && hasContent(v, 1));
		if (!isObj(x)) return null;
		if ("searchQuery" in x && "searchTime" in x) return "searches";
		return "artistName" in x && "segment" in x ? "marquee" : null;
	}
	if (!isObj(json)) return null;
	if (Array.isArray(json.playlists)) return "playlists";
	if (Array.isArray(json.inferences)) return "inferences";
	if (LIBRARY_LISTS.filter((k) => Array.isArray(json[k])).length >= 3) return "library";
	if ("dismissingUsersCount" in json || ("userIsFollowing" in json && "userIsFollowedBy" in json)) return "follow";
	if ("yearlyMetrics" in json && ("topTracks" in json || "topArtists" in json)) return "wrapped";
	const recap: unknown = Array.isArray(json.stats) ? json.stats.find((v) => isObj(v) && "date" in v) : null;
	return isObj(recap) && "topTracks" in recap ? "capsule" : null;
}

/** Whether there's anything in a file: exports have some that are only empty lists. */
export function hasContent(v: unknown, depth = 4): boolean {
	if (Array.isArray(v)) return v.length > 0;
	if (!isObj(v)) return v !== null && v !== undefined && v !== "";
	return depth > 0 && Object.values(v).some((x) => hasContent(x, depth - 1));
}
