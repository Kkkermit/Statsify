/**
 * The parts of the layout (`ss.layout`, layout.ts) that pages other than the Overview read: the
 * order and hidden sections of Insights, Now Playing and Artist, how song lists and card pages look,
 * New releases' preferences, and the sidebar and phone tabs as Settings › Layout edits them. They're
 * checked as they're read, here, so this code loads with those pages and not at start-up.
 */
import { useMemo } from "react";
import { MOBILE_TABS, NAV } from "../components/layout/nav";
import {
	record,
	sanitizeOverview,
	setLayout,
	useLayout,
	type CardOptions,
	type CardsPage,
	type Layout,
	type NavPrefs,
	type ReleasesPrefs,
	type SectionPrefs,
	type SectionsPage,
	type SongListOptions,
} from "./layout";
import { sanitizeStart } from "./start";

export const DEFAULT_SONGS: SongListOptions = { density: "comfortable", album: true, added: true, duration: true };
export const DEFAULT_CARDS: CardOptions = { view: "grid", size: "large" };
export const DEFAULT_RELEASES: ReleasesPrefs = { days: 30, kinds: "all", background: true };
const SECTION_PAGES: readonly SectionsPage[] = ["insights", "now-playing", "artist"];
const CARD_PAGES: readonly CardsPage[] = ["library", "top", "releases"];

const NAV_PATHS = NAV.map((n) => n.to);
const ID = /^[a-z0-9-]{1,24}$/;

const pick = <T>(v: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(v as T) ? (v as T) : fallback);
const bool = (v: unknown, fallback: boolean): boolean => (typeof v === "boolean" ? v : fallback);
/** Distinct strings from `v` that pass `ok`, at most `max` of them (and only so many looked at). */
const strings = (v: unknown, ok: (s: string) => boolean, max = 32): string[] =>
	[
		...new Set((Array.isArray(v) ? v.slice(0, 64) : []).filter((s): s is string => typeof s === "string" && ok(s))),
	].slice(0, max);

/**
 * `saved` kept to the ids in `defaults`, with any id it lacks (one added in a later version)
 * placed where it is by default: after the id that comes before it there.
 */
export function mergeOrder(saved: readonly string[], defaults: readonly string[]): string[] {
	const out = [...new Set(saved.filter((id) => defaults.includes(id)))];
	defaults.forEach((id, i) => {
		if (!out.includes(id)) out.splice(i ? out.indexOf(defaults[i - 1]) + 1 : 0, 0, id);
	});
	return out;
}

export const defaultNav = (): NavPrefs => ({ order: [...NAV_PATHS], hidden: [], tabs: [...MOBILE_TABS] });

/** The sidebar's order (pages added since take their default place), hidden pages (never Settings) and four distinct tabs. */
export function sanitizeNav(raw: unknown): NavPrefs {
	const r = record(raw) ?? {};
	const tabs = strings(r.tabs, (p) => NAV_PATHS.includes(p), 4);
	return {
		order: mergeOrder(
			strings(r.order, (p) => NAV_PATHS.includes(p)),
			NAV_PATHS,
		),
		// Settings stays: it's where a hidden page is shown again.
		hidden: strings(r.hidden, (p) => p !== "/settings" && NAV_PATHS.includes(p)),
		tabs: Array.isArray(r.tabs) && r.tabs.length === 4 && tabs.length === 4 ? tabs : [...MOBILE_TABS],
	};
}

/** Each page's saved order and hidden sections (ids the page doesn't know yet are kept: `useSections` leaves them out). */
export function sanitizeSections(raw: unknown): Layout["sections"] {
	const out: Layout["sections"] = {};
	for (const page of SECTION_PAGES) {
		const s = record(record(raw)?.[page]);
		if (s) out[page] = { order: strings(s.order, (id) => ID.test(id)), hidden: strings(s.hidden, (id) => ID.test(id)) };
	}
	return out;
}

export function sanitizeSongs(raw: unknown): SongListOptions {
	const r = record(raw) ?? {};
	const d = DEFAULT_SONGS;
	return {
		density: pick(r.density, ["comfortable", "compact"], d.density),
		album: bool(r.album, d.album),
		added: bool(r.added, d.added),
		duration: bool(r.duration, d.duration),
	};
}

export function sanitizeCards(raw: unknown): Layout["cards"] {
	const out: Layout["cards"] = {};
	for (const page of CARD_PAGES) {
		const c = record(record(raw)?.[page]);
		if (c)
			out[page] = {
				view: pick(c.view, ["grid", "list"], DEFAULT_CARDS.view),
				size: pick(c.size, ["small", "large"], DEFAULT_CARDS.size),
			};
	}
	return out;
}

export function sanitizeReleases(raw: unknown): ReleasesPrefs {
	const r = record(raw) ?? {};
	const d = DEFAULT_RELEASES;
	return {
		days: pick(r.days, [7, 14, 30, 90] as const, d.days),
		kinds: pick(r.kinds, ["all", "albums", "singles"] as const, d.kinds),
		background: bool(r.background, d.background),
	};
}

/** The whole layout from whatever storage holds (another version, a hand edit, damage): only what fits is kept. */
export function sanitizeLayout(raw: unknown): Layout {
	const r = record(raw) ?? {};
	return {
		overview: sanitizeOverview(r.overview),
		sections: sanitizeSections(r.sections),
		songs: sanitizeSongs(r.songs),
		cards: sanitizeCards(r.cards),
		nav: sanitizeNav(r.nav),
		releases: sanitizeReleases(r.releases),
		start: sanitizeStart(r.start),
	};
}

/** The sidebar and phone tabs, checked (Settings › Layout; the shell reads them with `useNavPrefs`). */
export function useCheckedNav(): NavPrefs {
	const raw = useLayout((s) => s.nav);
	return useMemo(() => sanitizeNav(raw), [raw]);
}
/** Change the sidebar's order or hidden pages, or the phone's tabs. */
export const setNavPrefs = (patch: Partial<NavPrefs>): void =>
	setLayout({ nav: sanitizeNav({ ...sanitizeNav(useLayout.getState().nav), ...patch }) });

/**
 * A page's sections in the order to show them, and those hidden. `defaults` is every section the
 * page knows, in its default order: saved ids it doesn't know are left out, and known ones missing
 * from what was saved (sections added since) take their default place.
 */
export function useSections(page: SectionsPage, defaults: readonly string[]): SectionPrefs {
	const raw = useLayout((s) => s.sections);
	const key = defaults.join();
	return useMemo(() => {
		const saved = sanitizeSections(raw)[page];
		return {
			order: mergeOrder(saved?.order ?? [], defaults),
			hidden: (saved?.hidden ?? []).filter((id) => defaults.includes(id)),
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for `defaults`, which a page may write inline (a new array every render).
	}, [raw, page, key]);
}
/** Save a page's sections; null puts them back as they are by default. */
export function setSections(page: SectionsPage, prefs: SectionPrefs | null): void {
	const sections = sanitizeSections(useLayout.getState().sections);
	if (prefs) sections[page] = { order: [...prefs.order], hidden: [...prefs.hidden] };
	else delete sections[page];
	setLayout({ sections: sanitizeSections(sections) });
}

/** Rows and columns of every song list (Playlist, Album, Liked Songs, Top tracks, Recently played). */
export function useSongListOptions(): SongListOptions {
	const raw = useLayout((s) => s.songs);
	return useMemo(() => sanitizeSongs(raw), [raw]);
}
export const setSongListOptions = (patch: Partial<SongListOptions>): void =>
	setLayout({ songs: sanitizeSongs({ ...sanitizeSongs(useLayout.getState().songs), ...patch }) });

/** Grid or list, small or large, on a page of cards. */
export function useCardOptions(page: CardsPage): CardOptions {
	const raw = useLayout((s) => s.cards);
	return useMemo(() => sanitizeCards(raw)[page] ?? DEFAULT_CARDS, [raw, page]);
}
export function setCardOptions(page: CardsPage, patch: Partial<CardOptions>): void {
	const cards = sanitizeCards(useLayout.getState().cards);
	setLayout({ cards: sanitizeCards({ ...cards, [page]: { ...DEFAULT_CARDS, ...cards[page], ...patch } }) });
}

/** New releases: the period, the kinds of release, and checking in the background. */
export function useReleasesPrefs(): ReleasesPrefs {
	const raw = useLayout((s) => s.releases);
	return useMemo(() => sanitizeReleases(raw), [raw]);
}
export const getReleasesPrefs = (): ReleasesPrefs => sanitizeReleases(useLayout.getState().releases);
export const setReleasesPrefs = (patch: Partial<ReleasesPrefs>): void =>
	setLayout({ releases: sanitizeReleases({ ...getReleasesPrefs(), ...patch }) });
