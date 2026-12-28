import { MicVocal, Heart, Settings, type LucideIcon } from "lucide-react";
import { foldText } from "../../lib/search";
import { NAV } from "../layout/nav";
import { settingHash, settingsIndex } from "../settings/settingsIndex";

interface Place {
	to: string;
	name: string;
	/** What it's part of, where its name alone doesn't say. */
	in?: string;
	icon: LucideIcon;
	/** Other words people look for it by. */
	words?: string;
}

const WORDS: Record<string, string> = {
	"/": "home widgets",
	"/streams": "plays minutes",
	"/recent": "history log",
	"/insights": "stats records streak heatmap calendar years habits",
	"/library": "playlists folders",
	"/import": "upload export zip data",
	"/now-playing": "queue player devices",
};
const page = (to: string) => NAV.find((n) => n.to === to)!;

/** The pages, the lists inside them with an address of their own, then every setting. */
function places(): Place[] {
	const top = page("/top");
	const insights = page("/insights");
	return [
		...NAV.map(({ to, label, icon }) => ({ to, name: label, icon, words: WORDS[to] })),
		{ to: "/top/tracks", name: "Top tracks", icon: top.icon, words: "songs" },
		{ to: "/top/artists", name: "Top artists", icon: top.icon },
		{ to: "/top/albums", name: "Top albums", icon: top.icon },
		{ to: "/top/genres", name: "Genres & eras", icon: top.icon, words: "top decades" },
		{ to: "/insights?view=taste", name: "Taste profile", icon: insights.icon },
		{ to: "/library?tab=liked", name: "Liked songs", icon: Heart, words: "library saved" },
		{ to: "/lyrics", name: "Lyrics", icon: MicVocal },
		...settingsIndex().map(({ name, words }) => ({ to: `/settings#${settingHash(name)}`, name, in: "Settings", icon: Settings, words })),
	];
}

const wordsOf = (text: string) => foldText(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** Shorter ones begin the names of half the app. */
const MIN_LENGTH = 3;

/** The app's own pages and settings for what was typed: every word begins one of theirs, those in the name itself first. */
export function findPlaces(query: string, limit = 6): Place[] {
	const typed = wordsOf(query);
	if (query.trim().length < MIN_LENGTH || !typed.length) return [];
	const begins = (words: string[]) => typed.every((t) => words.some((w) => w.startsWith(t)));
	const found = places();
	const named = found.filter((p) => begins(wordsOf(p.name)));
	return [...named, ...found.filter((p) => !named.includes(p) && begins(wordsOf(`${p.name} ${p.words ?? ""} ${p.in ?? ""}`)))].slice(0, limit);
}
