/** What the parts of an export are called, and what each holds and adds, in words. */
import { partSize } from "../../accountData/parts";
import {
	PART_IDS,
	type AccountData,
	type FoundData,
	type PartId,
	type Parts,
	type PrivateKind,
} from "../../accountData/types";
import { formatDate, formatNumber, pluralize } from "../../lib/format";

/** Where the kept parts show. */
export const KEPT_INSIGHTS = "/insights?tab=export";

interface PartText {
	name: string;
	/** What it adds to Insights. */
	adds: string;
	/** Says more about the person than about their music: the offer says that it stays on this device. */
	personal?: boolean;
	/** What keeping it from another export does to what is kept (as `mergePart` does it). */
	again: "Adds to" | "Updates" | "Replaces";
}

export const PART_TEXT: Record<PartId, PartText> = {
	library: {
		name: "Saved library",
		adds: "Songs you saved but never played, and what you've hidden.",
		again: "Replaces",
	},
	playlists: {
		name: "Playlists",
		adds: "How your playlists overlap, and which you've left alone.",
		again: "Replaces",
	},
	searches: {
		name: "Searches",
		adds: "What you look for most and when, and past searches on the Search page.",
		personal: true,
		again: "Adds to",
	},
	recaps: {
		name: "Wrapped & Sound Capsule",
		adds: "Spotify's own yearly and monthly recaps.",
		again: "Adds to",
	},
	taste: {
		name: "Taste profile",
		adds: "How Spotify describes your taste, and whose listener it counts you as.",
		again: "Updates",
	},
	profile: {
		name: "Join date & followers",
		adds: "How long you've been on Spotify, and your followers.",
		again: "Updates",
	},
	requests: {
		name: "Prompts & voice requests",
		adds: "What you've asked Spotify for in words.",
		personal: true,
		again: "Adds to",
	},
	podcasts: { name: "Podcast ratings & comments", adds: "What you rated and wrote.", again: "Adds to" },
	interests: {
		name: "Ad interests",
		adds: "What Spotify thinks you're into, used to choose your ads.",
		personal: true,
		again: "Replaces",
	},
};

/** The counts above zero, in words: "1,204 songs", "2 searches". */
const counts = (all: [n: number, one: string, many?: string][]): string[] =>
	all.flatMap(([n, one, many]) => (!n ? [] : many && n !== 1 ? `${formatNumber(n)} ${many}` : pluralize(n, one)));

const FIGURES: { [K in PartId]: (part: Parts[K]) => string[] } = {
	library: (p) =>
		counts([
			[p.songs.length, "song"],
			[p.albums.length, "album"],
			[p.artists.length, "artist"],
			[p.shows.length, "podcast"],
			[p.episodes.length, "episode"],
			[p.hiddenSongs.length, "hidden song"],
			[p.hiddenArtists.length, "hidden artist"],
		]),
	playlists: (p) =>
		counts([
			[p.lists.length, "playlist"],
			[p.songs.length, "song"],
		]),
	searches: (p) => counts([[p.searches.length, "search", "searches"]]),
	recaps: (p) => [
		...(p.wrapped.length === 1 ? [`Wrapped ${p.wrapped[0].year}`] : []),
		...(p.wrapped.length > 1 ? [`${p.wrapped.length} years of Wrapped`] : []),
		...counts([[p.months.length, "monthly recap"]]),
	],
	taste: (p) => [
		...counts([[p.notes.length, "summary", "summaries"]]),
		...counts([[p.audiences.length, "artist"]]).map((artists) => `listener groups for ${artists}`),
	],
	profile: (p) => [
		// The day as Spotify gave it: in the user's own time zone it could be the one before or after.
		...(p.joinedAt ? [`joined ${formatDate(p.joinedAt, { dateStyle: "medium", timeZone: "UTC" })}`] : []),
		...(p.followers === null ? [] : [pluralize(p.followers, "follower")]),
		...(p.following === null ? [] : [`${formatNumber(p.following)} following`]),
		...(p.blocked ? [`${formatNumber(p.blocked)} blocked`] : []),
	],
	requests: (p) => {
		const voice = p.requests.filter((r) => r.kind === "voice").length;
		return counts([
			[p.requests.length - voice, "prompt"],
			[voice, "voice request"],
		]);
	},
	podcasts: (p) =>
		counts([
			[p.ratings.length, "rating"],
			[p.comments.length, "comment"],
		]),
	interests: (p) => counts([[p.interests.length, "interest"]]),
};

/** What a part holds, in figures: "1,204 songs, 86 albums, 12 hidden songs". */
export function partFigures<K extends PartId>(id: K, parts: Partial<Parts>): string {
	const part = parts[id];
	const said = part ? FIGURES[id](part as Parts[K]).join(", ") : "";
	return said.charAt(0).toUpperCase() + said.slice(1);
}

export const keptParts = (data: AccountData | null): PartId[] =>
	data ? PART_IDS.filter((id) => partSize(id, data.parts)) : [];

const PRIVATE: Record<PrivateKind, string> = {
	payments: "payments",
	messages: "messages",
	support: "customer service chats",
	address: "your address",
	identity: "your contact details",
	location: "your precise location",
	creator: "Spotify for Artists data",
};
const listed = new Intl.ListFormat("en-GB", { type: "conjunction" });
const either = new Intl.ListFormat("en-GB", { type: "disjunction" });

/** Up to three parts by name: "Saved library, Playlists and 7 more". */
export function someParts(ids: PartId[]): string {
	const names = ids.map((id) => PART_TEXT[id].name);
	return listed.format(names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} more`] : names);
}

/**
 * What keeping `ids` would replace, or null. An export doesn't say when it was made, so only the
 * user knows whether this one is newer than what they kept.
 */
export function replacing(ids: PartId[], kept: AccountData | null): string | null {
	const names = keptParts(kept)
		.filter((id) => ids.includes(id) && PART_TEXT[id].again === "Replaces")
		.map((id) => PART_TEXT[id].name);
	if (!names.length) return null;
	return `Keeping ${either.format(names)} replaces what you kept before. If this export is the older one, untick ${names.length > 1 ? "them" : "it"}.`;
}

/** The private files an import didn't open: "payments, messages and your address". */
export const leftAlone = (kinds: FoundData["leftAlone"]): string =>
	listed.format((Object.keys(PRIVATE) as PrivateKind[]).filter((k) => kinds.includes(k)).map((k) => PRIVATE[k]));
