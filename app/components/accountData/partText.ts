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
	/** A later export adds to what is kept rather than replacing it. */
	grows?: boolean;
}

export const PART_TEXT: Record<PartId, PartText> = {
	library: { name: "Saved library", adds: "Songs you saved but never played, and what you've hidden." },
	playlists: { name: "Playlists", adds: "How your playlists overlap, and which you've left alone." },
	searches: {
		name: "Searches",
		adds: "What you look for most and when, and past searches on the Search page.",
		personal: true,
		grows: true,
	},
	recaps: { name: "Wrapped & Sound Capsule", adds: "Spotify's own yearly and monthly recaps.", grows: true },
	taste: { name: "Taste profile", adds: "How Spotify describes your taste, and whose listener it counts you as." },
	profile: { name: "Join date & followers", adds: "How long you've been on Spotify, and your followers." },
	requests: {
		name: "Prompts & voice requests",
		adds: "What you've asked Spotify for in words.",
		personal: true,
		grows: true,
	},
	podcasts: { name: "Podcast ratings & comments", adds: "What you rated and wrote.", grows: true },
	interests: {
		name: "Ad interests",
		adds: "What Spotify thinks you're into, used to choose your ads.",
		personal: true,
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
		// A calendar day, kept as midnight UTC.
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

/** The private files an import didn't open: "payments, messages and your address". */
export const leftAlone = (kinds: FoundData["leftAlone"]): string =>
	listed.format((Object.keys(PRIVATE) as PrivateKind[]).filter((k) => kinds.includes(k)).map((k) => PRIVATE[k]));
