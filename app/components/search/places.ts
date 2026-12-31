import { ArrowDownToLine, CircleQuestionMark, Heart, MicVocal, Settings, type LucideIcon } from "lucide-react";
import { hasImportedHistory, hasListening, type Dataset } from "../../history/dataset";
import { IS_DESKTOP } from "../../lib/platform";
import { foldText } from "../../lib/search";
import { NAV } from "../layout/nav";
import { settingHash, settingsIndex } from "../settings/settingsIndex";

export interface Place {
	to: string;
	/** Leads to the browser instead. */
	url?: string;
	name: string;
	/** What it's part of, where its name alone doesn't say. */
	in?: string;
	icon: LucideIcon;
	/** Other words people look for it by. */
	words?: string;
	/** What it shows, which only a listening history or a data export has. */
	needs?: "history" | "skips" | "podcasts" | "wrapped" | "capsule";
}

const HELP_URL = "https://kkkermit.github.io/Statsify/#troubleshooting";
/** People ask for it with a year: "wrapped 2025". */
const lastYears = () => Array.from({ length: 10 }, (_, i) => new Date().getFullYear() - i).join(" ");

const WORDS: Record<string, string> = {
	"/": "home widgets",
	"/streams": "plays minutes",
	"/recent": "history log",
	"/insights": "stats records streak heatmap calendar years habits",
	"/library": "playlists folders",
	"/import": "upload export zip data delete erase remove clear",
	"/now-playing": "queue player devices",
};
const page = (to: string) => NAV.find((n) => n.to === to)!;

function places(): Place[] {
	const top = page("/top");
	const insights = page("/insights");
	return [
		...NAV.map(({ to, label, icon }) => ({ to, name: label, icon, words: WORDS[to] })),
		{ to: "/top/tracks", name: "Top tracks", icon: top.icon, words: "songs" },
		{ to: "/top/artists", name: "Top artists", icon: top.icon },
		{ to: "/top/albums", name: "Top albums", icon: top.icon },
		{ to: "/top/genres", name: "Genres & eras", icon: top.icon, words: "top decades" },
		{ to: "/top/tracks?range=all_time", name: "All time", in: top.label, icon: top.icon, words: "alltime lifetime ever", needs: "history" },
		{ to: "/insights?tab=taste", name: "Taste profile", icon: insights.icon },
		{ to: "/insights#forgotten-favourites", name: "Forgotten favourites", in: insights.label, icon: insights.icon, words: "favorites", needs: "history" },
		{ to: "/insights#most-skipped", name: "Most skipped", in: insights.label, icon: insights.icon, words: "skips", needs: "skips" },
		{ to: "/insights#podcasts", name: "Podcasts & audiobooks", in: insights.label, icon: insights.icon, words: "shows", needs: "podcasts" },
		{ to: "/insights?tab=export#wrapped", name: "Wrapped", in: insights.label, icon: insights.icon, words: `recap year review ${lastYears()}`, needs: "wrapped" },
		{ to: "/insights?tab=export#sound-capsule", name: "Sound Capsule", in: insights.label, icon: insights.icon, words: "recap", needs: "capsule" },
		{ to: "/library?tab=liked", name: "Liked songs", icon: Heart, words: "library saved" },
		{ to: "/lyrics", name: "Lyrics", icon: MicVocal },
		...(IS_DESKTOP ? [{ to: "/updates", name: "Updates", icon: ArrowDownToLine, words: "new version upgrade" }] : []),
		{ to: HELP_URL, url: HELP_URL, name: "Help", in: "on the website", icon: CircleQuestionMark, words: "troubleshooting faq support guide" },
		...settingsIndex().map(({ name, words }) => ({ to: `/settings#${settingHash(name)}`, name, in: "Settings", icon: Settings, words })),
	];
}

const wordsOf = (text: string) => foldText(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** Shorter ones begin the names of half the app. */
const MIN_LENGTH = 3;

/** Pages and settings that every word typed begins a word of, those matched by name first. */
export function findPlaces(query: string, limit = 6): Place[] {
	const typed = wordsOf(query);
	if (query.trim().length < MIN_LENGTH || !typed.length) return [];
	const begins = (text: string) => (t: string) => wordsOf(text).some((w) => w.startsWith(t));
	const found = places();
	const named = found.filter((p) => typed.every(begins(p.name)));
	const others = found.filter((p) => {
		const own = `${p.name} ${p.words ?? ""}`;
		// "insights" is the page, not everything in it.
		return !named.includes(p) && typed.some(begins(own)) && typed.every(begins(`${own} ${p.in ?? ""}`));
	});
	return [...named, ...others].slice(0, limit);
}

const hasPodcasts = (ds: Dataset | null) => Boolean(ds?.podcasts?.plays.length || ds?.podcastPlays);
/** Whether a place has nothing to show until an export is imported. For an export's own parts, ExportPlaceChip knows. */
export function needsImport({ needs }: Place, ds: Dataset | null): boolean {
	if (needs === "history") return !hasListening(ds);
	// Neither the plays Statsify saves itself nor those of Account data say.
	if (needs === "skips") return !ds?.sources.some((s) => s.kind === "extended" || s.kind === "demo");
	return needs === "podcasts" && !hasPodcasts(ds);
}

/** A history that came without podcasts has no such section, and another import wouldn't bring one. */
export const isAway = (place: Place, ds: Dataset | null): boolean =>
	place.needs === "podcasts" && hasImportedHistory(ds) && !hasPodcasts(ds);
